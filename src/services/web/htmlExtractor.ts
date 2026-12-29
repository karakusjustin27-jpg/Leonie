/**
 * LEONIE – Phase 4.6-D (Schritt C): HTML- & Metadaten-Extraktor
 *
 * Verwendet `cheerio` (HTML5-/htmlparser2-basiert) für robustes DOM-Parsing.
 * Extrahiert strukturierten Haupttext (bevorzugt <main>/<article>), Metadaten
 * (inkl. OpenGraph, Citation-Meta und JSON-LD) und erkennt unvollständige Seiten
 * (JS-SPAs, Captcha, Paywall, < 250 Zeichen). Entfernt versteckte DOM-Elemente,
 * Script/Style/Kommentare, Cookie-/Werbebanner und unsichtbare Steuerzeichen.
 *
 * Keine Integration in Chat, Learning Engine, KnowledgeStore oder PSE in Schritt C.
 */

import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import { normalizeHttpUrl } from '../brain/researchSourceUtils';
import { toSafeIsoDate } from './searchTypes';
import type { WebFetchResult } from './webFetcher';

export const MIN_COMPLETE_TEXT_LENGTH = 250;
export const DEFAULT_MAX_EXTRACTED_TEXT_LENGTH = 6000;
export const MIN_CONFIGURABLE_TEXT_LENGTH = 4000;
export const MAX_CONFIGURABLE_TEXT_LENGTH = 8000;

export type HtmlExtractionStatus =
  | 'complete'
  | 'partial'
  | 'js-rendered-incomplete'
  | 'paywall'
  | 'captcha'
  | 'insufficient-content'
  | 'unsupported-content';

export interface HtmlExtractedMetadata {
  title?: string;
  description?: string;
  author?: string;
  publishedAt?: string;
  modifiedAt?: string;
  canonicalUrl?: string;
  ogTitle?: string;
  ogDescription?: string;
  citationAuthor?: string;
  citationPublicationDate?: string;
  declaredCharset?: string;
  jsonLdTypes: string[];
}

export interface HtmlExtractionResult {
  status: HtmlExtractionStatus;
  metadata: HtmlExtractedMetadata;
  extractedText: string;
  headings: string[];
  author?: string;
  publishedAt?: string;
  canonicalUrl?: string;
  originalTextLength: number;
  truncated: boolean;
  extractionWarnings: string[];
}

export interface HtmlExtractorOptions {
  /** Konfigurierbare Begrenzung des Haupttexts (4.000 bis 8.000 Zeichen, Standard: 6.000). */
  maxTextLength?: number;
  /** Optionale Rohbytes für strikte Charset-Fehlerprüfung vor Fallback-Dekodierung. */
  rawBytes?: Uint8Array;
  /** Optionaler vom HTTP-Header übergebener Charset-Hinweis. */
  charsetHint?: string;
}

const SUPPORTED_JSON_LD_ARTICLE_TYPES = new Set([
  'article',
  'newsarticle',
  'scholarlyarticle',
  'techarticle',
]);

// Steuerzeichen (außer \n, \r, \t) sowie Zero-Width- & Bidi-Override-Sequenzen entfernen
const CONTROL_AND_INVISIBLE_CHARS_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const HIDDEN_STYLE_RE =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*;|$)|font-size\s*:\s*0(?:px|em|rem|%)?(?:\s*;|$))/i;

const CAPTCHA_RE =
  /(g-recaptcha|h-captcha|cf-turnstile|cf-challenge|challenge-platform|captcha-container|verify you are human|are you a robot|bitte bestätigen sie, dass sie kein roboter|sicherheitsprüfung|ich bin kein roboter)/i;

const PAYWALL_HTML_MARKER_RE =
  /(class=["'][^"']*(?:paywall|paid-content|subscriber-only|piano-offer|tp-modal)[^"']*["']|id=["'][^"']*paywall[^"']*["'])/i;

const PAYWALL_TEXT_RE =
  /(exklusiv für abonnenten|jetzt abonnieren, um weiterzulesen|mit einem plus-abo weiterlesen|subscribe to continue reading|already a subscriber\?\s*sign in|this article is for subscribers only)/i;

const SPA_NOSCRIPT_RE =
  /(enable javascript|javascript is required|javascript must be enabled|bitte aktivieren sie javascript|you need to enable javascript to run this app)/i;

const MOJIBAKE_CUE_RE = /(Ã¤|Ã¶|Ã¼|ÃŸ|Ã„|Ã–|Ãœ|â‚¬|â€“|â€”)/;

function cleanTextPreserveSingleSpaces(raw: unknown, maxLen?: number): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(CONTROL_AND_INVISIBLE_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return typeof maxLen === 'number' ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeCharsetLabel(raw: string | undefined): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const norm = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!norm) return undefined;
  if (norm === 'utf8' || norm === 'utf-8') return 'utf-8';
  if (norm === 'iso-8859-1' || norm === 'iso8859-1' || norm === 'latin1' || norm === 'latin-1') {
    return 'iso-8859-1';
  }
  if (norm === 'windows-1252' || norm === 'cp1252' || norm === 'win-1252') {
    return 'windows-1252';
  }
  return norm;
}

export function decodeHtmlBuffer(
  rawBytes: Uint8Array,
  declaredCharset?: string
): { text: string; usedCharset: string; warnings: string[] } {
  const warnings: string[] = [];
  const normalized = normalizeCharsetLabel(declaredCharset) ?? 'utf-8';

  try {
    const strictDecoder = new TextDecoder(normalized, { fatal: true });
    const text = strictDecoder.decode(rawBytes);
    return { text, usedCharset: normalized, warnings };
  } catch {
    warnings.push(
      `Zeichenkodierung "${normalized}" fehlerhaft oder nicht verlustfrei dekodierbar; Fallback auf UTF-8 verwendet.`
    );
    const lenientDecoder = new TextDecoder('utf-8', { fatal: false });
    return { text: lenientDecoder.decode(rawBytes), usedCharset: 'utf-8', warnings };
  }
}

function extractDeclaredHtmlCharset($: cheerio.CheerioAPI): string | undefined {
  const direct = $('meta[charset]').first().attr('charset');
  if (direct) return normalizeCharsetLabel(direct);

  let found: string | undefined;
  $('meta[http-equiv]').each((_idx, el) => {
    if (found) return;
    const eq = ($(el).attr('http-equiv') ?? '').trim().toLowerCase();
    if (eq === 'content-type') {
      const content = $(el).attr('content') ?? '';
      const match = content.match(/charset\s*=\s*["']?([^"'\s;]+)/i);
      if (match?.[1]) {
        found = normalizeCharsetLabel(match[1]);
      }
    }
  });
  return found;
}

interface ParsedJsonLdArticle {
  types: string[];
  headline?: string;
  description?: string;
  author?: string;
  publishedAt?: string;
  modifiedAt?: string;
  canonicalUrl?: string;
  isAccessibleForFree?: boolean;
}

function extractJsonLdAuthor(authorNode: unknown): string | undefined {
  if (!authorNode) return undefined;
  if (typeof authorNode === 'string') {
    const clean = cleanTextPreserveSingleSpaces(authorNode, 140);
    return clean || undefined;
  }
  if (Array.isArray(authorNode)) {
    const names = authorNode
      .map((item) => extractJsonLdAuthor(item))
      .filter((n): n is string => Boolean(n));
    return names.length > 0 ? names.slice(0, 4).join(', ').slice(0, 180) : undefined;
  }
  if (typeof authorNode === 'object') {
    const obj = authorNode as { name?: unknown; '@value'?: unknown };
    const name =
      typeof obj.name === 'string'
        ? obj.name
        : typeof obj['@value'] === 'string'
          ? obj['@value']
          : '';
    const clean = cleanTextPreserveSingleSpaces(name, 140);
    return clean || undefined;
  }
  return undefined;
}

function collectJsonLdNodes(node: unknown, out: Array<Record<string, unknown>>): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdNodes(item, out);
    return;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      collectJsonLdNodes(obj['@graph'], out);
    }
    out.push(obj);
  }
}

function extractJsonLdArticles(
  $: cheerio.CheerioAPI,
  warnings: string[]
): ParsedJsonLdArticle {
  const result: ParsedJsonLdArticle = { types: [] };
  const seenTypes = new Set<string>();

  $('script[type="application/ld+json"]').each((_idx, el) => {
    const rawJson = $(el).text().trim();
    if (!rawJson) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      warnings.push('Fehlerhaftes JSON-LD-Block im Dokument wurde ignoriert.');
      return;
    }

    const nodes: Array<Record<string, unknown>> = [];
    collectJsonLdNodes(parsed, nodes);

    for (const node of nodes) {
      const rawType = node['@type'];
      const typeList = Array.isArray(rawType)
        ? rawType.filter((t): t is string => typeof t === 'string')
        : typeof rawType === 'string'
          ? [rawType]
          : [];

      const matchedArticleTypes = typeList.filter((t) =>
        SUPPORTED_JSON_LD_ARTICLE_TYPES.has(t.trim().toLowerCase())
      );

      for (const t of matchedArticleTypes) {
        if (!seenTypes.has(t)) {
          seenTypes.add(t);
          result.types.push(t);
        }
      }

      if (matchedArticleTypes.length === 0) continue;

      if (!result.headline) {
        const hl =
          typeof node.headline === 'string'
            ? node.headline
            : typeof node.name === 'string'
              ? node.name
              : '';
        const cleanHl = cleanTextPreserveSingleSpaces(hl, 200);
        if (cleanHl) result.headline = cleanHl;
      }

      if (!result.description && typeof node.description === 'string') {
        const cleanDesc = cleanTextPreserveSingleSpaces(node.description, 400);
        if (cleanDesc) result.description = cleanDesc;
      }

      if (!result.author) {
        result.author = extractJsonLdAuthor(node.author);
      }

      if (!result.publishedAt && typeof node.datePublished === 'string') {
        result.publishedAt = toSafeIsoDate(node.datePublished);
      }

      if (!result.modifiedAt && typeof node.dateModified === 'string') {
        result.modifiedAt = toSafeIsoDate(node.dateModified);
      }

      if (!result.canonicalUrl) {
        const mainEntity = node.mainEntityOfPage;
        const candidateUrl =
          typeof mainEntity === 'string'
            ? mainEntity
            : mainEntity && typeof mainEntity === 'object'
              ? (mainEntity as { '@id'?: unknown; url?: unknown })['@id'] ??
                (mainEntity as { url?: unknown }).url
              : node.url;
        const norm = normalizeHttpUrl(candidateUrl);
        if (norm) result.canonicalUrl = norm;
      }

      if (node.isAccessibleForFree === false || node.isAccessibleForFree === 'False') {
        result.isAccessibleForFree = false;
      }
    }
  });

  return result;
}

function getMetaContent($: cheerio.CheerioAPI, selectors: string[]): string | undefined {
  for (const sel of selectors) {
    const val = $(sel).first().attr('content');
    if (typeof val === 'string') {
      const clean = cleanTextPreserveSingleSpaces(val, 400);
      if (clean) return clean;
    }
  }
  return undefined;
}

function sameCalendarDay(isoA?: string, isoB?: string): boolean {
  if (!isoA || !isoB) return true;
  return isoA.slice(0, 10) === isoB.slice(0, 10);
}

function removeHiddenAndNoiseElements(
  $: cheerio.CheerioAPI,
  warnings: string[]
): void {
  // 1. HTML-Kommentare vollständig entfernen
  $('*')
    .contents()
    .each((_idx, node) => {
      if (node.type === 'comment') {
        $(node).remove();
      }
    });

  // 2. Versteckte Elemente erkennen & entfernen (Prompt-Injection-Schutz)
  let removedHiddenCount = 0;
  $('[hidden], [aria-hidden="true"], [style]').each((_idx, el) => {
    const $el = $(el);
    const isHiddenAttr = $el.attr('hidden') !== undefined;
    const isAriaHidden = ($el.attr('aria-hidden') ?? '').trim().toLowerCase() === 'true';
    const style = $el.attr('style') ?? '';
    const isHiddenStyle = HIDDEN_STYLE_RE.test(style);
    if (isHiddenAttr || isAriaHidden || isHiddenStyle) {
      if ($el.text().trim().length > 0) {
        removedHiddenCount += 1;
      }
      $el.remove();
    }
  });
  if (removedHiddenCount > 0) {
    warnings.push(
      `${removedHiddenCount} versteckte DOM-Elemente (hidden/aria-hidden/display:none) wurden ignoriert.`
    );
  }

  // 3. Script, Style, Noscript, SVG, Embeds, Navigation, Footer, Cookie- & Werbebanner entfernen
  $(
    [
      'script',
      'style',
      'noscript',
      'svg',
      'template',
      'iframe',
      'canvas',
      'audio',
      'video',
      'nav',
      'footer',
      'aside',
      '[role="navigation"]',
      '[role="banner"]',
      '[role="contentinfo"]',
      '[id*="cookie" i]',
      '[class*="cookie-banner" i]',
      '[class*="cookie-consent" i]',
      '[class*="cookie-notice" i]',
      '[class*="consent-banner" i]',
      '[id*="gdpr" i]',
      '[class*="gdpr" i]',
      '[class*="ad-banner" i]',
      '[class*="advertisement" i]',
      '[id*="advertisement" i]',
      '.mw-editsection',
      '.mw-jump-link',
      '#mw-navigation',
      '.navbox',
      '.catlinks',
      '.printfooter',
      '.vector-header-container',
      '.vector-page-toolbar',
    ].join(', ')
  ).remove();
}

function selectPrimaryContentRoot($: cheerio.CheerioAPI): cheerio.Cheerio<Element> {
  // Wikipedia-spezifischer Hauptinhaltsbereich zuerst prüfen
  const wikiContent = $('#mw-content-text .mw-parser-output').first();
  if (wikiContent.length > 0 && cleanTextPreserveSingleSpaces(wikiContent.text()).length >= 80) {
    return wikiContent;
  }

  const articleInMain = $('main article').first();
  if (
    articleInMain.length > 0 &&
    cleanTextPreserveSingleSpaces(articleInMain.text()).length >= 80
  ) {
    return articleInMain;
  }

  const mainEl = $('main, [role="main"]').first();
  if (mainEl.length > 0 && cleanTextPreserveSingleSpaces(mainEl.text()).length >= 80) {
    return mainEl;
  }

  // Längsten <article> wählen, falls mehrere existieren
  let bestArticle: cheerio.Cheerio<Element> | null = null;
  let bestLen = 0;
  $('article').each((_idx, el) => {
    const candidate = $(el);
    const len = cleanTextPreserveSingleSpaces(candidate.text()).length;
    if (len > bestLen) {
      bestLen = len;
      bestArticle = candidate;
    }
  });
  if (bestArticle && bestLen >= 80) {
    return bestArticle;
  }

  const bodyEl = $('body').first();
  if (bodyEl.length > 0) return bodyEl;
  return $.root() as unknown as cheerio.Cheerio<Element>;
}

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const BLOCK_LEAF_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'li',
  'blockquote',
  'pre',
  'figcaption',
  'dt',
  'dd',
]);

function extractStructuredBlocks(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<Element>
): { blocks: string[]; headings: string[] } {
  const blocks: string[] = [];
  const headings: string[] = [];
  const seenBlocks = new Set<string>();
  const seenHeadings = new Set<string>();

  const pushBlock = (text: string, isHeading = false, isListItem = false) => {
    const clean = cleanTextPreserveSingleSpaces(text);
    if (!clean) return;
    if (isHeading) {
      if (!seenHeadings.has(clean)) {
        seenHeadings.add(clean);
        headings.push(clean.slice(0, 180));
      }
      if (!seenBlocks.has(clean)) {
        seenBlocks.add(clean);
        blocks.push(clean);
      }
      return;
    }
    const formatted = isListItem ? `- ${clean}` : clean;
    if (!seenBlocks.has(formatted)) {
      seenBlocks.add(formatted);
      blocks.push(formatted);
    }
  };

  root.find('h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, figcaption, dt, dd').each(
    (_idx, el) => {
      const tag = (el.tagName || '').toLowerCase();
      const $el = $(el);

      // Verschachtelte Listen/Blöcke nicht doppelt erfassen:
      // Falls ein <p> innerhalb eines <li> liegt, überspringe das <p>, wenn das <li> bereits Unterblöcke hat,
      // ODER extrahiere nur Blöcke ohne innere Block-Kinder!
      const hasNestedBlocks = $el.find('p, li, blockquote, h1, h2, h3, h4, h5, h6').length > 0;
      if (hasNestedBlocks && tag === 'li') {
        // Nimm nur direkten Text vor verschachtelten Listen
        const clone = $el.clone();
        clone.find('ul, ol, p, blockquote, h1, h2, h3, h4, h5, h6').remove();
        pushBlock(clone.text(), false, true);
        return;
      }
      if (hasNestedBlocks && tag !== 'pre') {
        return;
      }

      if (HEADING_TAGS.has(tag)) {
        pushBlock($el.text(), true, false);
      } else if (tag === 'li') {
        pushBlock($el.text(), false, true);
      } else if (BLOCK_LEAF_TAGS.has(tag)) {
        pushBlock($el.text(), false, false);
      }
    }
  );

  // Fallback nur, wenn Seite überhaupt keine semantischen Block-Tags hat
  if (blocks.length === 0) {
    const rawFallback = cleanTextPreserveSingleSpaces(root.text());
    if (rawFallback) {
      blocks.push(rawFallback);
    }
  }

  return { blocks, headings };
}

function truncateCleanly(text: string, maxLen: number): { text: string; truncated: boolean } {
  if (text.length <= maxLen) {
    return { text, truncated: false };
  }
  const slice = text.slice(0, maxLen);
  const lastDoubleNewline = slice.lastIndexOf('\n\n');
  if (lastDoubleNewline >= Math.floor(maxLen * 0.6)) {
    return { text: slice.slice(0, lastDoubleNewline).trim(), truncated: true };
  }
  const lastSpace = slice.lastIndexOf(' ');
  const cutoff = lastSpace >= Math.floor(maxLen * 0.75) ? lastSpace : maxLen;
  return { text: slice.slice(0, cutoff).trim(), truncated: true };
}

export function extractFromWebFetch(
  fetchResult: WebFetchResult,
  options: HtmlExtractorOptions = {}
): HtmlExtractionResult {
  const warnings: string[] = [];
  const requestedCap = options.maxTextLength ?? DEFAULT_MAX_EXTRACTED_TEXT_LENGTH;
  const maxTextLength = Math.max(
    MIN_CONFIGURABLE_TEXT_LENGTH,
    Math.min(MAX_CONFIGURABLE_TEXT_LENGTH, Math.round(requestedCap))
  );

  const baseEmpty = (
    status: HtmlExtractionStatus,
    extraWarnings: string[] = []
  ): HtmlExtractionResult => ({
    status,
    metadata: { jsonLdTypes: [] },
    extractedText: '',
    headings: [],
    originalTextLength: 0,
    truncated: false,
    extractionWarnings: [...warnings, ...extraWarnings],
  });

  if (
    fetchResult.fetchStatus === 'unsupported-pdf' ||
    fetchResult.fetchStatus === 'unsupported-content-type'
  ) {
    return baseEmpty('unsupported-content', [
      fetchResult.errorMessage ||
        `Inhaltstyp "${fetchResult.contentType ?? 'unbekannt'}" wird nicht für HTML-Extraktion unterstützt.`,
    ]);
  }

  if (fetchResult.fetchStatus !== 'success') {
    return baseEmpty('insufficient-content', [
      fetchResult.errorMessage ||
        `Webabruf fehlgeschlagen (${fetchResult.fetchStatus}); keine Inhalte extrahierbar.`,
    ]);
  }

  let workingBody = fetchResult.body ?? '';
  if (options.rawBytes) {
    const decoded = decodeHtmlBuffer(options.rawBytes, options.charsetHint);
    workingBody = decoded.text;
    warnings.push(...decoded.warnings);
  }

  // Reiner Text (text/plain) ohne HTML-DOM verarbeiten
  if (fetchResult.contentType === 'text/plain') {
    const cleanPlain = workingBody
      .replace(CONTROL_AND_INVISIBLE_CHARS_RE, '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (cleanPlain.includes('\uFFFD')) {
      warnings.push('Ersetzungszeichen (U+FFFD) erkannt — Zeichenkodierung möglicherweise fehlerhaft.');
    }

    const { text: bounded, truncated } = truncateCleanly(cleanPlain, maxTextLength);
    if (truncated) {
      warnings.push(
        `Text auf ${maxTextLength} Zeichen gekürzt (Original: ${cleanPlain.length} Zeichen).`
      );
    }

    const status: HtmlExtractionStatus =
      cleanPlain.length < MIN_COMPLETE_TEXT_LENGTH
        ? 'insufficient-content'
        : truncated
          ? 'partial'
          : 'complete';

    return {
      status,
      metadata: { jsonLdTypes: [] },
      extractedText: bounded,
      headings: [],
      originalTextLength: cleanPlain.length,
      truncated,
      extractionWarnings: warnings,
    };
  }

  // HTML / XHTML mit Cheerio parsen
  const $ = cheerio.load(workingBody);

  // 1. Charset- & Encoding-Prüfung (vor DOM-Veränderung)
  const htmlDeclaredCharset = extractDeclaredHtmlCharset($);
  const httpCharset = normalizeCharsetLabel(options.charsetHint);
  if (httpCharset && htmlDeclaredCharset && httpCharset !== htmlDeclaredCharset) {
    warnings.push(
      `Widersprüchliche Charset-Angaben: HTTP="${httpCharset}" vs. HTML="<meta charset=${htmlDeclaredCharset}>".`
    );
  }
  if (
    workingBody.includes('\uFFFD') ||
    MOJIBAKE_CUE_RE.test(workingBody) ||
    /[\u0080-\u009F]/.test(workingBody)
  ) {
    warnings.push(
      'Zeichenkodierung möglicherweise fehlerhaft (Ersetzungszeichen U+FFFD, C1-Steuerzeichen oder Mojibake erkannt).'
    );
  }

  // 2. Signale für JS-SPAs / Captcha / Paywall vor Entfernung von <script>/<noscript> prüfen
  const noscriptText = cleanTextPreserveSingleSpaces($('noscript').text());
  const rawRootShellHtml = cleanTextPreserveSingleSpaces(
    $('#root, #app, #__next').first().html() ?? ''
  );
  const hasEmptySpaMount =
    ($('#root').length > 0 || $('#app').length > 0 || $('#__next').length > 0) &&
    rawRootShellHtml.length < 40;
  const hasSpaNoscript = SPA_NOSCRIPT_RE.test(noscriptText);
  const hasCaptchaHtml = CAPTCHA_RE.test(workingBody);
  const hasPaywallHtmlMarker = PAYWALL_HTML_MARKER_RE.test(workingBody);

  // 3. Metadaten & JSON-LD (bevor <script> entfernt wird)
  const jsonLd = extractJsonLdArticles($, warnings);
  const htmlTitle = cleanTextPreserveSingleSpaces($('title').first().text(), 220) || undefined;
  const ogTitle = getMetaContent($, ['meta[property="og:title"]', 'meta[name="og:title"]']);
  const metaDescription = getMetaContent($, [
    'meta[name="description"]',
    'meta[property="description"]',
  ]);
  const ogDescription = getMetaContent($, [
    'meta[property="og:description"]',
    'meta[name="og:description"]',
  ]);
  const metaAuthor = getMetaContent($, ['meta[name="author"]', 'meta[property="article:author"]']);
  const citationAuthor = getMetaContent($, ['meta[name="citation_author"]']);
  const metaPublishedAtRaw = getMetaContent($, [
    'meta[property="article:published_time"]',
    'meta[name="article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="date"]',
  ]);
  const metaPublishedAt = toSafeIsoDate(metaPublishedAtRaw);
  const citationPubDateRaw = getMetaContent($, [
    'meta[name="citation_publication_date"]',
    'meta[name="citation_date"]',
  ]);
  const citationPubDate = toSafeIsoDate(citationPubDateRaw);
  const metaModifiedAt = toSafeIsoDate(
    getMetaContent($, [
      'meta[property="article:modified_time"]',
      'meta[name="article:modified_time"]',
      'meta[name="last-modified"]',
    ])
  );
  const linkCanonical = normalizeHttpUrl($('link[rel="canonical"]').first().attr('href'));

  // Widersprüchliche Metadaten sichtbar protokollieren (ohne Daten zu erfinden)
  if (
    metaAuthor &&
    jsonLd.author &&
    metaAuthor.toLowerCase() !== jsonLd.author.toLowerCase() &&
    !jsonLd.author.toLowerCase().includes(metaAuthor.toLowerCase())
  ) {
    warnings.push(
      `Widersprüchliche Autoren-Metadaten: Meta="${metaAuthor}" vs. JSON-LD="${jsonLd.author}".`
    );
  }
  if (
    citationAuthor &&
    metaAuthor &&
    citationAuthor.toLowerCase() !== metaAuthor.toLowerCase()
  ) {
    warnings.push(
      `Widersprüchliche Autoren-Metadaten: citation_author="${citationAuthor}" vs. meta author="${metaAuthor}".`
    );
  }
  if (metaPublishedAt && jsonLd.publishedAt && !sameCalendarDay(metaPublishedAt, jsonLd.publishedAt)) {
    warnings.push(
      `Widersprüchliche Veröffentlichungsdaten: Meta="${metaPublishedAt.slice(0, 10)}" vs. JSON-LD="${jsonLd.publishedAt.slice(0, 10)}".`
    );
  }
  if (
    citationPubDate &&
    metaPublishedAt &&
    !sameCalendarDay(citationPubDate, metaPublishedAt)
  ) {
    warnings.push(
      `Widersprüchliche Veröffentlichungsdaten: citation_publication_date="${citationPubDate.slice(0, 10)}" vs. Meta="${metaPublishedAt.slice(0, 10)}".`
    );
  }
  if (linkCanonical && jsonLd.canonicalUrl && linkCanonical !== jsonLd.canonicalUrl) {
    warnings.push(
      `Abweichende Canonical-URLs: <link canonical>="${linkCanonical}" vs. JSON-LD="${jsonLd.canonicalUrl}".`
    );
  }

  const author = citationAuthor || jsonLd.author || metaAuthor;
  const publishedAt = citationPubDate || jsonLd.publishedAt || metaPublishedAt;
  const modifiedAt = jsonLd.modifiedAt || metaModifiedAt;
  const canonicalUrl = linkCanonical || jsonLd.canonicalUrl;
  const title = htmlTitle || ogTitle || jsonLd.headline;
  const description = metaDescription || ogDescription || jsonLd.description;

  // 4. DOM bereinigen (versteckte Elemente, Kommentare, Script, Style, Banner, Nav)
  removeHiddenAndNoiseElements($, warnings);

  // 5. Hauptinhaltsbereich wählen und strukturierten Text extrahieren
  const root = selectPrimaryContentRoot($);
  const { blocks, headings } = extractStructuredBlocks($, root);
  const fullText = blocks.join('\n\n').trim();
  const originalTextLength = fullText.length;

  const { text: extractedText, truncated } = truncateCleanly(fullText, maxTextLength);
  if (truncated) {
    warnings.push(
      `Haupttext auf ${maxTextLength} Zeichen gekürzt (Original: ${originalTextLength} Zeichen).`
    );
  }

  // 6. Statusbestimmung (strikte 250-Zeichen-Mindestschwelle, Captcha, Paywall, SPA)
  const hasPaywallTextCue = PAYWALL_TEXT_RE.test(fullText);
  const hasCaptchaTextCue = CAPTCHA_RE.test(fullText);

  let status: HtmlExtractionStatus;
  if ((hasCaptchaHtml || hasCaptchaTextCue) && originalTextLength < 1200) {
    status = 'captcha';
    warnings.push('Captcha oder menschliche Sicherheitsprüfung auf der Seite erkannt.');
  } else if (
    (jsonLd.isAccessibleForFree === false || hasPaywallHtmlMarker || hasPaywallTextCue) &&
    originalTextLength < 1500
  ) {
    status = 'paywall';
    warnings.push('Paywall oder Abonnement-Schranke erkannt — Volltext nicht frei verfügbar.');
  } else if (
    (hasEmptySpaMount || hasSpaNoscript) &&
    originalTextLength < MIN_COMPLETE_TEXT_LENGTH
  ) {
    status = 'js-rendered-incomplete';
    warnings.push(
      'JavaScript-lastige SPA oder leerer Hydration-Platzhalter ohne serverseitigen Haupttext erkannt.'
    );
  } else if (originalTextLength < MIN_COMPLETE_TEXT_LENGTH) {
    status = 'insufficient-content';
    warnings.push(
      `Unzureichender Haupttext (${originalTextLength} Zeichen; mindestens ${MIN_COMPLETE_TEXT_LENGTH} Zeichen erforderlich).`
    );
  } else if (truncated || warnings.some((w) => w.includes('Zeichenkodierung'))) {
    status = 'partial';
  } else {
    status = 'complete';
  }

  return {
    status,
    metadata: {
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      ...(author ? { author } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(modifiedAt ? { modifiedAt } : {}),
      ...(canonicalUrl ? { canonicalUrl } : {}),
      ...(ogTitle ? { ogTitle } : {}),
      ...(ogDescription ? { ogDescription } : {}),
      ...(citationAuthor ? { citationAuthor } : {}),
      ...(citationPubDate ? { citationPublicationDate: citationPubDate } : {}),
      ...(htmlDeclaredCharset ? { declaredCharset: htmlDeclaredCharset } : {}),
      jsonLdTypes: jsonLd.types,
    },
    extractedText,
    headings,
    ...(author ? { author } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(canonicalUrl ? { canonicalUrl } : {}),
    originalTextLength,
    truncated,
    extractionWarnings: warnings,
  };
}
