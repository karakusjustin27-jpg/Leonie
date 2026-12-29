/**
 * LEONIE – Phase 4.6-E (Schritt D): Quellenvalidierung, Deduplizierung & Ranking
 *
 * Isolierte Bewertungsschicht für Web-Recherche-Kandidaten (SearchHit + WebFetchResult +
 * HtmlExtractionResult). Erzeugt transparente, mehrdimensionale Qualitäts-, Relevanz-,
 * Aktualitäts- und Zuverlässigkeitsbewertungen sowie explizite Unsicherheitsflags.
 *
 * Strikte epistemische & Sicherheitsgrenzen:
 * - Ein hoher Score bedeutet NIEMALS automatisch Wahrheit oder `verified`.
 * - Keine Veränderung von KnowledgeEntry.status, KnowledgeStore, PSE oder CognitiveCore.
 * - Keine Domain gilt allein wegen ihres Namens als pauschal zuverlässig.
 * - Fehlende Daten bleiben explizit unbekannt und werden niemals erfunden.
 * - Alle externen Inhalte und Metadaten werden als nicht vertrauenswürdige Daten behandelt.
 */

import type { KnowledgeDomain } from '../../types/brain';
import type { ResearchSourceKind } from '../../types/pse';
import {
  classifySourceKindFromUrl,
  extractDomainHostFromUrl,
  normalizeHttpUrl,
} from '../brain/researchSourceUtils';
import type { HtmlExtractionResult } from './htmlExtractor';
import {
  canonicalizeSearchUrlKey,
  type SearchHit,
  type SearchLanguage,
} from './searchTypes';
import type { WebFetchResult } from './webFetcher';

export type EvaluatedSourceClass =
  | 'primary'
  | 'official'
  | 'secondary'
  | 'reference'
  | 'unknown';

export type SourceQueryIntent =
  | 'regulatory-official'
  | 'scientific-research'
  | 'current-events'
  | 'general-reference';

export type SourceUncertaintyFlag =
  | 'insufficient-content'
  | 'incomplete-extraction'
  | 'unknown-source-type'
  | 'conflicting-metadata'
  | 'date-unknown'
  | 'author-unknown'
  | 'duplicate'
  | 'possible-mirror'
  | 'fetch-failed'
  | 'paywall-or-captcha'
  | 'encoding-warning'
  | 'outdated-for-topic'
  | 'low-relevance'
  | 'truncated-text';

export interface SourceEvaluationCandidate {
  searchHit?: SearchHit;
  fetchResult?: WebFetchResult;
  extraction?: HtmlExtractionResult;
}

export interface SourceEvaluationContext {
  query: string;
  domain?: KnowledgeDomain | string;
  language?: SearchLanguage;
  referenceNowIso?: string;
  queryIntent?: SourceQueryIntent;
}

export interface SourceEvaluationDimensions {
  originScore: number;
  contentQualityScore: number;
  recencyScore: number;
  technicalReliabilityScore: number;
  relevanceScore: number;
}

export interface AlternateSourceLocation {
  url: string;
  providerId?: string;
  relation: 'identical' | 'mirror';
  reasonDe: string;
}

export interface EvaluatedSource {
  id: string;
  url?: string;
  canonicalUrl?: string;
  domainHost?: string;
  title: string;
  providerId?: string;
  sourceClass: EvaluatedSourceClass;
  mappedResearchSourceKind: ResearchSourceKind;
  overallScore: number;
  rankingScore: number;
  dimensions: SourceEvaluationDimensions;
  uncertaintyFlags: SourceUncertaintyFlag[];
  reasons: string[];
  rankingReasons: string[];
  publishedAt?: string;
  modifiedAt?: string;
  author?: string;
  extractedTextPreview?: string;
  alternateLocations: AlternateSourceLocation[];
  candidate: SourceEvaluationCandidate;
  /** Bewusste Erinnerung: technische/inhaltliche Bewertung ist kein Wahrheits- oder verified-Beweis. */
  verifiedTruthClaimed: false;
}

export interface DuplicateGroupMember {
  url?: string;
  title: string;
  providerId?: string;
  relation: 'identical' | 'mirror';
  duplicateOfUrl?: string;
  reasonDe: string;
  uncertaintyFlags: SourceUncertaintyFlag[];
}

export interface EvaluatedRankingOutput {
  query: string;
  queryIntent: SourceQueryIntent;
  rankedSources: EvaluatedSource[];
  duplicatesRemoved: DuplicateGroupMember[];
  similarButDistinctPairs: Array<{
    urlA?: string;
    titleA: string;
    urlB?: string;
    titleB: string;
    reasonDe: string;
  }>;
  evaluatedAt: string;
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\uFEFF]/g;

function safePlainText(raw: unknown, maxLen = 220): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

const STOPWORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen',
  'und', 'oder', 'aber', 'für', 'von', 'mit', 'auf', 'ist', 'sind', 'war', 'wird',
  'werden', 'kann', 'können', 'bei', 'als', 'auch', 'dass', 'aus', 'über', 'unter',
  'wie', 'was', 'warum', 'welche', 'welcher', 'welches', 'nach', 'zu', 'zur', 'zum',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'what',
  'how', 'why', 'which', 'into', 'about', 'can', 'does',
]);

function tokenizeTerms(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/[\s-]+/)
    .filter((tok) => tok.length >= 3 && !STOPWORDS.has(tok));
  return new Set(cleaned);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function detectQueryIntent(query: string): SourceQueryIntent {
  const q = query.toLowerCase();
  if (
    /\b(gesetz|verordnung|richtlinie|vorschrift|behörde|bundesamt|norm|din|iso|grenzwert|zulassung|pflicht|regulation|statute|directive|agency|compliance|guideline)\b/i.test(
      q
    )
  ) {
    return 'regulatory-official';
  }
  if (
    /\b(aktuell|aktuelle|neueste|heute|kürzlich|jüngst|2025|2026|2027|latest|recent|current|today|breaking)\b/i.test(
      q
    )
  ) {
    return 'current-events';
  }
  if (
    /\b(studie|paper|experiment|mechanismus|beweis|physikalisch|chemisch|biologisch|quanten|formel|theorem|messung|study|mechanism|proof|crystal|molecular)\b/i.test(
      q
    )
  ) {
    return 'scientific-research';
  }
  return 'general-reference';
}

function extractDoiIdentifier(candidate: SourceEvaluationCandidate, primaryUrl?: string): string | undefined {
  const urls = [
    primaryUrl,
    candidate.searchHit?.url,
    candidate.fetchResult?.finalUrl,
    candidate.extraction?.canonicalUrl,
  ];
  for (const u of urls) {
    if (!u) continue;
    const match = u.match(/(?:doi\.org\/|\bdoi:\s*)(10\.\d{4,9}\/[^\s#?]+)/i);
    if (match?.[1]) return match[1].toLowerCase().replace(/[.,;)]+$/, '');
  }
  const textSample = [
    candidate.searchHit?.snippet ?? '',
    candidate.extraction?.extractedText.slice(0, 1500) ?? '',
  ].join(' ');
  const inText = textSample.match(/\b(10\.\d{4,9}\/[a-z0-9._;()/:+-]+)/i);
  return inText?.[1] ? inText[1].toLowerCase().replace(/[.,;)]+$/, '') : undefined;
}

function extractArxivIdentifier(candidate: SourceEvaluationCandidate, primaryUrl?: string): string | undefined {
  const urls = [
    primaryUrl,
    candidate.searchHit?.url,
    candidate.fetchResult?.finalUrl,
    candidate.extraction?.canonicalUrl,
  ];
  for (const u of urls) {
    if (!u) continue;
    // Matches /abs/2401.12345v1, /abs/cond-mat/0702686v1, or doi.org/10.48550/arXiv.2401.12345
    const m = u.match(
      /(?:arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)([a-z-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i
    );
    if (m?.[1]) return m[1].toLowerCase();
  }
  return undefined;
}

function normalizeTitleForComparison(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s*[-–|:]\s*wikipedia$/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyCandidateSource(
  candidate: SourceEvaluationCandidate,
  effectiveUrl: string | undefined,
  title: string
): {
  sourceClass: EvaluatedSourceClass;
  mappedKind: ResearchSourceKind;
  hasInstitutionalOrScholarlyBacking: boolean;
} {
  const hit = candidate.searchHit;
  const extraction = candidate.extraction;
  const urlKind = effectiveUrl ? classifySourceKindFromUrl(effectiveUrl, title) : 'model-only';
  const jsonLdTypes = (extraction?.metadata.jsonLdTypes ?? []).map((t) => t.toLowerCase());

  const hasScholarlyJsonLd = jsonLdTypes.includes('scholarlyarticle');
  const hasCitationMeta = Boolean(
    extraction?.metadata.citationAuthor || extraction?.metadata.citationPublicationDate
  );
  const hasArticleJsonLd =
    jsonLdTypes.includes('article') ||
    jsonLdTypes.includes('newsarticle') ||
    jsonLdTypes.includes('techarticle');

  const isSuccessfulOrExtracted =
    candidate.fetchResult?.fetchStatus === 'success' &&
    Boolean(extraction && extraction.extractedText.length >= 100);
  const hasSnippetContent = Boolean(hit?.snippet && hit.snippet.trim().length >= 30);

  // Offizielle Behörden / Institutionen (nicht blind nur bei leerem URL-Namen als vollwertig werten)
  if (urlKind === 'official' || hit?.sourceHint === 'official') {
    if (isSuccessfulOrExtracted || hasSnippetContent || extraction?.metadata.title) {
      return {
        sourceClass: 'official',
        mappedKind: 'official',
        hasInstitutionalOrScholarlyBacking: true,
      };
    }
    return {
      sourceClass: 'unknown',
      mappedKind: 'web',
      hasInstitutionalOrScholarlyBacking: false,
    };
  }

  // Wissenschaftliche Primärpublikationen
  if (
    hasScholarlyJsonLd ||
    hasCitationMeta ||
    hit?.providerId === 'arxiv' ||
    hit?.providerId === 'openalex' ||
    urlKind === 'primary-paper' ||
    hit?.sourceHint === 'primary-paper'
  ) {
    const hasScholarlyEvidence =
      hasScholarlyJsonLd ||
      hasCitationMeta ||
      Boolean(extractDoiIdentifier(candidate, effectiveUrl)) ||
      Boolean(extractArxivIdentifier(candidate, effectiveUrl)) ||
      hit?.providerId === 'arxiv' ||
      hit?.providerId === 'openalex' ||
      isSuccessfulOrExtracted;

    if (hasScholarlyEvidence) {
      return {
        sourceClass: 'primary',
        mappedKind: 'primary-paper',
        hasInstitutionalOrScholarlyBacking: true,
      };
    }
    return {
      sourceClass: 'unknown',
      mappedKind: 'web',
      hasInstitutionalOrScholarlyBacking: false,
    };
  }

  // Enzyklopädien & Fachreferenzen
  const host = extractDomainHostFromUrl(effectiveUrl) ?? '';
  if (
    hit?.providerId === 'wikipedia' ||
    host.endsWith('wikipedia.org') ||
    urlKind === 'textbook' ||
    hit?.sourceHint === 'textbook'
  ) {
    return {
      sourceClass: 'reference',
      mappedKind: urlKind === 'textbook' ? 'textbook' : 'web',
      hasInstitutionalOrScholarlyBacking: isSuccessfulOrExtracted || hasSnippetContent,
    };
  }

  // Etablierte Fach-/Nachrichten-/Artikel-Sekundärquellen (brauchen echte Artikel-/Autor-/Inhaltssignale)
  if (
    hasArticleJsonLd ||
    (isSuccessfulOrExtracted &&
      Boolean(extraction?.author || extraction?.publishedAt || extraction?.metadata.description))
  ) {
    return {
      sourceClass: 'secondary',
      mappedKind: 'web',
      hasInstitutionalOrScholarlyBacking: true,
    };
  }

  return {
    sourceClass: 'unknown',
    mappedKind: 'web',
    hasInstitutionalOrScholarlyBacking: false,
  };
}

function evaluateSingleCandidate(
  candidate: SourceEvaluationCandidate,
  context: SourceEvaluationContext,
  index: number
): EvaluatedSource {
  const hit = candidate.searchHit;
  const fetchRes = candidate.fetchResult;
  const ext = candidate.extraction;

  const rawEffectiveUrl =
    normalizeHttpUrl(ext?.canonicalUrl) ??
    normalizeHttpUrl(fetchRes?.finalUrl) ??
    normalizeHttpUrl(hit?.url) ??
    normalizeHttpUrl(fetchRes?.requestedUrl);

  const originalUrl =
    normalizeHttpUrl(hit?.url) ??
    normalizeHttpUrl(fetchRes?.requestedUrl) ??
    rawEffectiveUrl;

  const domainHost = extractDomainHostFromUrl(rawEffectiveUrl ?? originalUrl);
  const title =
    safePlainText(ext?.metadata.title) ||
    safePlainText(hit?.title) ||
    domainHost ||
    'Unbekannter Titel';

  const uncertaintyFlags = new Set<SourceUncertaintyFlag>();
  const reasons: string[] = [];

  const queryIntent = context.queryIntent ?? detectQueryIntent(context.query);
  const classification = classifyCandidateSource(candidate, rawEffectiveUrl ?? originalUrl, title);

  if (classification.sourceClass === 'unknown') {
    uncertaintyFlags.add('unknown-source-type');
  }

  // --- A. Herkunft / Quellenart (0..100) ---
  let originScore: number;
  switch (classification.sourceClass) {
    case 'official':
      originScore = 88;
      reasons.push('Offizielle Institution/Behörde anhand URL und Dokumentmetadaten eingeordnet.');
      break;
    case 'primary':
      originScore = 90;
      reasons.push('Wissenschaftliche Primärquelle (Paper/Preprint/DOI-Nachweis).');
      break;
    case 'reference':
      originScore = classification.mappedKind === 'textbook' ? 78 : 70;
      reasons.push('Enzyklopädie oder Fachreferenz (Sekundärüberblick).');
      break;
    case 'secondary':
      originScore = 62;
      reasons.push('Sekundäre Fach- oder Artikelquelle mit nachvollziehbaren Metadaten.');
      break;
    case 'unknown':
    default:
      originScore = 30;
      reasons.push('Quellenart unbekannt oder ohne belastbare Herkunftsnachweise.');
      break;
  }

  // --- B. Technische Zuverlässigkeit (0..100) ---
  let technicalReliabilityScore = 45; // neutral-niedrig falls kein Fetch durchgeführt wurde
  if (fetchRes) {
    if (fetchRes.fetchStatus !== 'success') {
      uncertaintyFlags.add('fetch-failed');
      technicalReliabilityScore = 8;
      reasons.push(`Webabruf fehlgeschlagen (${fetchRes.fetchStatus}).`);
    } else if (ext) {
      if (ext.status === 'complete') {
        technicalReliabilityScore = 95;
      } else if (ext.status === 'partial') {
        technicalReliabilityScore = 72;
        uncertaintyFlags.add('incomplete-extraction');
        if (ext.truncated) uncertaintyFlags.add('truncated-text');
        reasons.push('Extraktion nur teilweise vollständig (z. B. gekürzt oder Warnhinweise).');
      } else if (ext.status === 'paywall' || ext.status === 'captcha') {
        technicalReliabilityScore = 10;
        uncertaintyFlags.add('paywall-or-captcha');
        uncertaintyFlags.add('incomplete-extraction');
        reasons.push(`Zugriff durch ${ext.status === 'paywall' ? 'Paywall' : 'CAPTCHA'} eingeschränkt.`);
      } else if (ext.status === 'js-rendered-incomplete') {
        technicalReliabilityScore = 15;
        uncertaintyFlags.add('incomplete-extraction');
        uncertaintyFlags.add('insufficient-content');
        reasons.push('JS-lastige SPA ohne serverseitigen Volltext.');
      } else {
        technicalReliabilityScore = 18;
        uncertaintyFlags.add('insufficient-content');
        uncertaintyFlags.add('incomplete-extraction');
        reasons.push(`Unzureichender oder nicht unterstützter Inhalt (${ext.status}).`);
      }

      const warningsJoined = ext.extractionWarnings.join(' ');
      if (warningsJoined.includes('Zeichenkodierung') || warningsJoined.includes('U+FFFD')) {
        uncertaintyFlags.add('encoding-warning');
        technicalReliabilityScore = Math.max(0, technicalReliabilityScore - 15);
      }
      if (
        warningsJoined.includes('Widersprüchliche Autoren') ||
        warningsJoined.includes('Widersprüchliche Veröffentlichungsdaten') ||
        warningsJoined.includes('Abweichende Canonical-URLs')
      ) {
        uncertaintyFlags.add('conflicting-metadata');
        technicalReliabilityScore = Math.max(0, technicalReliabilityScore - 12);
        reasons.push('Widersprüchliche Metadaten im Dokument erkannt.');
      }
    } else {
      technicalReliabilityScore = 65;
    }
  } else {
    uncertaintyFlags.add('incomplete-extraction');
    reasons.push('Bisher nur Suchtreffer ohne vollständigen Seitenabruf.');
  }

  // --- C. Inhaltliche Qualität (0..100) ---
  const extractedText = ext?.extractedText ?? '';
  const textLen = extractedText.length;
  const author = safePlainText(ext?.author) || undefined;
  const publishedAt = ext?.publishedAt ?? hit?.publishedAt;
  const modifiedAt = ext?.metadata.modifiedAt;

  if (!author) {
    uncertaintyFlags.add('author-unknown');
  }

  let contentQualityScore = 0;
  if (textLen >= 250) {
    const lengthBonus =
      textLen >= 2500 ? 45 : textLen >= 1000 ? 38 : textLen >= 500 ? 30 : 22;
    const structureBonus =
      (ext?.headings.length ?? 0) >= 2 ? 12 : (ext?.headings.length ?? 0) === 1 ? 7 : 0;
    const metadataBonus =
      (author ? 12 : 0) +
      (publishedAt ? 10 : 0) +
      (ext?.metadata.description ? 6 : 0) +
      (ext?.canonicalUrl ? 5 : 0);
    const citationCueBonus =
      extractDoiIdentifier(candidate, rawEffectiveUrl) ||
      /\b(doi:|referenzen|quellen|literatur|bibliography|references)\b/i.test(extractedText)
        ? 10
        : 0;
    contentQualityScore = Math.min(
      100,
      lengthBonus + structureBonus + metadataBonus + citationCueBonus
    );
  } else if (hit?.snippet && hit.snippet.length >= 40 && !uncertaintyFlags.has('fetch-failed')) {
    contentQualityScore = 25;
    uncertaintyFlags.add('insufficient-content');
    reasons.push('Kein ausreichender extrahierter Haupttext vorhanden (nur Kurz-Snippet).');
  } else {
    contentQualityScore = 8;
    uncertaintyFlags.add('insufficient-content');
    reasons.push('Kein brauchbarer Haupttext extrahiert.');
  }

  // --- D. Aktualität (0..100) ---
  const refDateMs =
    context.referenceNowIso && !Number.isNaN(Date.parse(context.referenceNowIso))
      ? Date.parse(context.referenceNowIso)
      : Date.now();
  const effectiveDateIso = modifiedAt && publishedAt
    ? Date.parse(modifiedAt) > Date.parse(publishedAt)
      ? modifiedAt
      : publishedAt
    : publishedAt || modifiedAt;

  let recencyScore: number;
  if (!effectiveDateIso || Number.isNaN(Date.parse(effectiveDateIso))) {
    uncertaintyFlags.add('date-unknown');
    recencyScore = queryIntent === 'current-events' ? 20 : 40;
    reasons.push('Veröffentlichungs- oder Änderungsdatum unbekannt.');
  } else {
    const ageDays = Math.max(0, (refDateMs - Date.parse(effectiveDateIso)) / 86_400_000);
    const ageYears = ageDays / 365.25;

    if (queryIntent === 'current-events' || queryIntent === 'regulatory-official') {
      if (ageYears <= 1) recencyScore = 96;
      else if (ageYears <= 3) recencyScore = 76;
      else if (ageYears <= 5) recencyScore = 48;
      else {
        recencyScore = 20;
        uncertaintyFlags.add('outdated-for-topic');
        reasons.push(`Quelle ist ca. ${Math.floor(ageYears)} Jahre alt (für aktuelle/behördliche Frage veraltet).`);
      }
    } else if (queryIntent === 'scientific-research') {
      if (ageYears <= 3) recencyScore = 92;
      else if (ageYears <= 8) recencyScore = 78;
      else if (ageYears <= 15) recencyScore = 58;
      else {
        recencyScore = 40;
      }
    } else {
      // general-reference (Grundlagenwissen altert langsamer)
      if (ageYears <= 5) recencyScore = 88;
      else if (ageYears <= 15) recencyScore = 72;
      else recencyScore = 55;
    }

    if (uncertaintyFlags.has('conflicting-metadata')) {
      recencyScore = Math.max(15, recencyScore - 15);
    }
  }

  // --- E. Thematische Relevanz zur Frage (0..100) ---
  const queryTerms = tokenizeTerms(context.query);
  const titleTerms = tokenizeTerms([title, ...(ext?.headings ?? []).slice(0, 4)].join(' '));
  const bodyTerms = tokenizeTerms(
    [
      ext?.metadata.description ?? '',
      hit?.snippet ?? '',
      extractedText.slice(0, 2500),
    ].join(' ')
  );

  let relevanceScore = 50;
  if (queryTerms.size > 0) {
    let titleMatches = 0;
    let bodyMatches = 0;
    for (const qTok of queryTerms) {
      if (titleTerms.has(qTok)) titleMatches += 1;
      if (bodyTerms.has(qTok)) bodyMatches += 1;
    }
    const titleRatio = titleMatches / queryTerms.size;
    const bodyRatio = bodyMatches / queryTerms.size;
    const combinedRatio = Math.min(1, titleRatio * 0.45 + bodyRatio * 0.75);
    relevanceScore = Math.round(combinedRatio * 100);
    if (relevanceScore < 25) {
      uncertaintyFlags.add('low-relevance');
      reasons.push(`Geringe thematische Übereinstimmung mit der Frage (${relevanceScore} %).`);
    }
  }

  // --- Gesamtbewertung & Intent-abhängige Ranking-Gewichtung ---
  let weightedOverall: number;
  switch (queryIntent) {
    case 'regulatory-official': {
      const intentClassBonus =
        classification.sourceClass === 'official'
          ? 12
          : classification.sourceClass === 'primary'
            ? -8
            : 0;
      weightedOverall =
        relevanceScore * 0.28 +
        originScore * 0.26 +
        recencyScore * 0.20 +
        technicalReliabilityScore * 0.14 +
        contentQualityScore * 0.12 +
        intentClassBonus;
      break;
    }
    case 'current-events': {
      weightedOverall =
        relevanceScore * 0.28 +
        recencyScore * 0.28 +
        technicalReliabilityScore * 0.18 +
        contentQualityScore * 0.14 +
        originScore * 0.12;
      break;
    }
    case 'scientific-research': {
      const intentClassBonus =
        classification.sourceClass === 'primary'
          ? 6
          : classification.sourceClass === 'official'
            ? 3
            : 0;
      weightedOverall =
        relevanceScore * 0.30 +
        originScore * 0.22 +
        contentQualityScore * 0.22 +
        technicalReliabilityScore * 0.16 +
        recencyScore * 0.10 +
        intentClassBonus;
      break;
    }
    case 'general-reference':
    default: {
      weightedOverall =
        relevanceScore * 0.30 +
        contentQualityScore * 0.24 +
        originScore * 0.20 +
        technicalReliabilityScore * 0.16 +
        recencyScore * 0.10;
      break;
    }
  }

  let overallScore = Math.max(0, Math.min(100, Math.round(weightedOverall)));

  // Harte Zuverlässigkeits-Deckel: defekte, leere oder blockierte Seiten dürfen nie oben landen
  if (uncertaintyFlags.has('fetch-failed') || uncertaintyFlags.has('paywall-or-captcha')) {
    overallScore = Math.min(overallScore, 22);
  } else if (uncertaintyFlags.has('insufficient-content')) {
    overallScore = Math.min(overallScore, 38);
  }
  if (uncertaintyFlags.has('low-relevance')) {
    overallScore = Math.min(overallScore, 42);
  }

  const rankingScore = overallScore;

  return {
    id: `src_${index + 1}_${domainHost || 'unknown'}`,
    ...(originalUrl ? { url: originalUrl } : {}),
    ...(rawEffectiveUrl ? { canonicalUrl: rawEffectiveUrl } : {}),
    ...(domainHost ? { domainHost } : {}),
    title,
    ...(hit?.providerId ? { providerId: hit.providerId } : {}),
    sourceClass: classification.sourceClass,
    mappedResearchSourceKind: classification.mappedKind,
    overallScore,
    rankingScore,
    dimensions: {
      originScore,
      contentQualityScore,
      recencyScore,
      technicalReliabilityScore,
      relevanceScore,
    },
    uncertaintyFlags: Array.from(uncertaintyFlags),
    reasons,
    rankingReasons: [],
    ...(publishedAt ? { publishedAt } : {}),
    ...(modifiedAt ? { modifiedAt } : {}),
    ...(author ? { author } : {}),
    ...(extractedText ? { extractedTextPreview: extractedText.slice(0, 320) } : {}),
    alternateLocations: [],
    candidate,
    verifiedTruthClaimed: false,
  };
}

function sameAuthorSurname(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const tokensA = tokenizeTerms(a);
  const tokensB = tokenizeTerms(b);
  for (const t of tokensA) {
    if (tokensB.has(t)) return true;
  }
  return false;
}

/**
 * Dedupliziert bewertete Quellen unter strikter Unterscheidung zwischen:
 * - identischer Quelle (gleiche normalisierte/kanonische URL)
 * - Spiegelung derselben Veröffentlichung (gleicher DOI, gleiche arXiv-ID, oder
 *   identischer Titel + gleicher Autor/Inhaltsidentität)
 * - eigenständiger ähnlicher Veröffentlichung (wird NICHT zusammengeführt!)
 */
export function deduplicateSources(sources: EvaluatedSource[]): {
  deduplicated: EvaluatedSource[];
  duplicatesRemoved: DuplicateGroupMember[];
  similarButDistinctPairs: EvaluatedRankingOutput['similarButDistinctPairs'];
} {
  // Bessere Kandidaten zuerst betrachten, damit der informativste Vertreter bleibt
  const ordered = [...sources].sort((a, b) => {
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
    const lenA = a.candidate.extraction?.extractedText.length ?? 0;
    const lenB = b.candidate.extraction?.extractedText.length ?? 0;
    return lenB - lenA;
  });

  const kept: EvaluatedSource[] = [];
  const duplicatesRemoved: DuplicateGroupMember[] = [];
  const similarButDistinctPairs: EvaluatedRankingOutput['similarButDistinctPairs'] = [];

  for (const item of ordered) {
    const itemCanonicalKey = item.canonicalUrl
      ? canonicalizeSearchUrlKey(item.canonicalUrl)
      : item.url
        ? canonicalizeSearchUrlKey(item.url)
        : null;
    const itemOrigKey = item.url ? canonicalizeSearchUrlKey(item.url) : null;
    const itemDoi = extractDoiIdentifier(item.candidate, item.canonicalUrl ?? item.url);
    const itemArxiv = extractArxivIdentifier(item.candidate, item.canonicalUrl ?? item.url);
    const itemNormTitle = normalizeTitleForComparison(item.title);
    const itemTitleTerms = tokenizeTerms(item.title);

    let matchedLeader: EvaluatedSource | null = null;
    let relation: 'identical' | 'mirror' | null = null;
    let matchReason = '';

    for (const leader of kept) {
      const leaderCanonicalKey = leader.canonicalUrl
        ? canonicalizeSearchUrlKey(leader.canonicalUrl)
        : leader.url
          ? canonicalizeSearchUrlKey(leader.url)
          : null;
      const leaderOrigKey = leader.url ? canonicalizeSearchUrlKey(leader.url) : null;

      // 1. Identische URL / Canonical-URL / Tracking-bereinigte URL (inkl. bereits angehängter Alternativ-URLs)
      const leaderAltKeys = leader.alternateLocations
        .map((alt) => canonicalizeSearchUrlKey(alt.url))
        .filter((k): k is string => Boolean(k));
      if (
        (itemCanonicalKey &&
          (itemCanonicalKey === leaderCanonicalKey ||
            itemCanonicalKey === leaderOrigKey ||
            leaderAltKeys.includes(itemCanonicalKey))) ||
        (itemOrigKey &&
          (itemOrigKey === leaderCanonicalKey ||
            itemOrigKey === leaderOrigKey ||
            leaderAltKeys.includes(itemOrigKey)))
      ) {
        matchedLeader = leader;
        relation = 'identical';
        matchReason = 'Identische normalisierte bzw. kanonische URL.';
        break;
      }

      // 2. Eindeutige Publikations-ID (DOI oder arXiv-ID) -> Spiegelung derselben Veröffentlichung
      const leaderDoi = extractDoiIdentifier(leader.candidate, leader.canonicalUrl ?? leader.url);
      if (itemDoi && leaderDoi && itemDoi === leaderDoi) {
        matchedLeader = leader;
        relation = 'mirror';
        matchReason = `Identische DOI (${itemDoi}) auf verschiedener Plattform.`;
        break;
      }

      const leaderArxiv = extractArxivIdentifier(leader.candidate, leader.canonicalUrl ?? leader.url);
      if (itemArxiv && leaderArxiv && itemArxiv === leaderArxiv) {
        matchedLeader = leader;
        relation = 'mirror';
        matchReason = `Identische arXiv-Kennung (${itemArxiv}) als Spiegelung.`;
        break;
      }

      // 3. Nahezu identischer Titel: NUR als Spiegelung werten, wenn Autor ODER konkreter Text übereinstimmt!
      //    Zwei verschiedene wissenschaftliche Paper mit ähnlichem Titel bleiben strikt getrennt.
      const leaderNormTitle = normalizeTitleForComparison(leader.title);
      if (itemNormTitle.length >= 12 && itemNormTitle === leaderNormTitle) {
        const sameAuthor = sameAuthorSurname(item.author, leader.author);
        const textOverlap = jaccardSimilarity(
          tokenizeTerms(item.extractedTextPreview ?? item.candidate.searchHit?.snippet ?? ''),
          tokenizeTerms(leader.extractedTextPreview ?? leader.candidate.searchHit?.snippet ?? '')
        );
        const sameYear =
          Boolean(item.publishedAt && leader.publishedAt) &&
          item.publishedAt!.slice(0, 4) === leader.publishedAt!.slice(0, 4);

        if (sameAuthor || textOverlap >= 0.72 || (sameYear && textOverlap >= 0.45)) {
          matchedLeader = leader;
          relation = 'mirror';
          matchReason = sameAuthor
            ? 'Identischer Titel und übereinstimmender Autor (Spiegelung derselben Veröffentlichung).'
            : 'Identischer Titel mit hoher Textübereinstimmung (Spiegelung).';
          break;
        }
      }

      // Ähnliche Titel/Themen zwischen unterschiedlichen Arbeiten transparent protokollieren, NIE mergen
      const titleSim = jaccardSimilarity(itemTitleTerms, tokenizeTerms(leader.title));
      if (titleSim >= 0.45 && titleSim < 1) {
        similarButDistinctPairs.push({
          urlA: leader.url ?? leader.canonicalUrl,
          titleA: leader.title,
          urlB: item.url ?? item.canonicalUrl,
          titleB: item.title,
          reasonDe:
            'Ähnliche Überschrift/Thematik, aber eigenständige Quelle (keine gemeinsame DOI/arXiv-ID oder Identität).',
        });
      }
    }

    if (matchedLeader && relation) {
      const altUrl = item.url ?? item.canonicalUrl;
      if (altUrl) {
        matchedLeader.alternateLocations.push({
          url: altUrl,
          ...(item.providerId ? { providerId: item.providerId } : {}),
          relation,
          reasonDe: matchReason,
        });
      }
      const dupFlag: SourceUncertaintyFlag =
        relation === 'identical' ? 'duplicate' : 'possible-mirror';
      duplicatesRemoved.push({
        ...(altUrl ? { url: altUrl } : {}),
        title: item.title,
        ...(item.providerId ? { providerId: item.providerId } : {}),
        relation,
        duplicateOfUrl: matchedLeader.canonicalUrl ?? matchedLeader.url,
        reasonDe: matchReason,
        uncertaintyFlags: Array.from(new Set([...item.uncertaintyFlags, dupFlag])),
      });
    } else {
      kept.push(item);
    }
  }

  return {
    deduplicated: kept,
    duplicatesRemoved,
    similarButDistinctPairs: similarButDistinctPairs.slice(0, 12),
  };
}

function buildRankingReasons(
  source: EvaluatedSource,
  queryIntent: SourceQueryIntent
): string[] {
  const out: string[] = [];

  if (queryIntent === 'regulatory-official' && source.sourceClass === 'official') {
    out.push('Priorisiert: Offizielle Stelle passt optimal zur Regelungs-/Behördenfrage.');
  } else if (queryIntent === 'scientific-research' && source.sourceClass === 'primary') {
    out.push('Priorisiert: Wissenschaftliche Primärpublikation passt direkt zur Fachfrage.');
  } else if (source.sourceClass === 'reference') {
    out.push('Enzyklopädische/Fachreferenz für Überblickswissen.');
  } else if (source.sourceClass === 'secondary') {
    out.push('Sekundärquelle mit nachvollziehbarer Struktur.');
  } else if (source.sourceClass === 'unknown') {
    out.push('Abgewertet: Herkunft/Quellenart unbekannt.');
  }

  out.push(`Thematische Relevanz: ${source.dimensions.relevanceScore} %.`);

  if (source.dimensions.technicalReliabilityScore >= 85) {
    out.push('Vollständige, technisch saubere Extraktion.');
  } else if (source.uncertaintyFlags.includes('paywall-or-captcha')) {
    out.push('Stark abgewertet: Paywall oder CAPTCHA blockiert Haupttext.');
  } else if (source.uncertaintyFlags.includes('fetch-failed')) {
    out.push('Stark abgewertet: Webabruf fehlgeschlagen.');
  } else if (source.uncertaintyFlags.includes('insufficient-content')) {
    out.push('Abgewertet: unzureichender Haupttext.');
  }

  if (source.uncertaintyFlags.includes('outdated-for-topic')) {
    out.push('Abgewertet: Datum für diese Fragestellung veraltet.');
  } else if (source.uncertaintyFlags.includes('date-unknown')) {
    out.push('Hinweis: Kein verlässliches Datum ermittelbar.');
  }

  if (source.alternateLocations.length > 0) {
    out.push(
      `Auch gefunden über ${source.alternateLocations.length} weitere URL(s)/Spiegelung(en).`
    );
  }

  return out;
}

export function evaluateAndRankSources(
  candidates: SourceEvaluationCandidate[],
  context: SourceEvaluationContext
): EvaluatedRankingOutput {
  const queryIntent = context.queryIntent ?? detectQueryIntent(context.query);
  const evaluated = candidates.map((cand, idx) =>
    evaluateSingleCandidate(cand, { ...context, queryIntent }, idx)
  );

  const { deduplicated, duplicatesRemoved, similarButDistinctPairs } =
    deduplicateSources(evaluated);

  const rankedSources = deduplicated
    .map((src) => ({
      ...src,
      rankingReasons: buildRankingReasons(src, queryIntent),
    }))
    .sort((a, b) => {
      if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
      if (b.dimensions.relevanceScore !== a.dimensions.relevanceScore) {
        return b.dimensions.relevanceScore - a.dimensions.relevanceScore;
      }
      return (a.canonicalUrl ?? a.url ?? a.title).localeCompare(
        b.canonicalUrl ?? b.url ?? b.title
      );
    });

  return {
    query: safePlainText(context.query, 320),
    queryIntent,
    rankedSources,
    duplicatesRemoved,
    similarButDistinctPairs,
    evaluatedAt:
      context.referenceNowIso && !Number.isNaN(Date.parse(context.referenceNowIso))
        ? new Date(context.referenceNowIso).toISOString()
        : new Date().toISOString(),
  };
}
