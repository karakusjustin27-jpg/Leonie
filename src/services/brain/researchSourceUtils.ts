/**
 * LEONIE 4.3.2 – Phase 2.2: Grounding & Research Source Utilities
 *
 * Pure, isomorphic helpers shared between `server.ts` and client `src/` code.
 * Zero Node-only or browser-only globals (uses standard `URL`, `TextEncoder`, `TextDecoder`).
 *
 * Epistemic rules enforced here:
 * - Never invent URLs, titles, domains, retrieval dates, or scores.
 * - Sources without a valid http(s) URL MUST always be classified as `model-only`.
 * - Grounded web citations come strictly from `interaction.steps` (`url_citation`
 *   annotations on `model_output` text blocks).
 * - `google_search_result` in @google/genai 2.32.0 only carries `search_suggestions`
 *   and `is_error`, never structured result URLs.
 */

import type { ResearchSourceKind } from '../../types/pse';

export type GroundingStatus = 'grounded' | 'insufficient' | 'model-only';

export interface GroundedSourcePayload {
  url?: string;
  title: string;
  domainHost?: string;
  sourceKind: ResearchSourceKind;
  retrievedAt: string;
  provisional: true;
  confidenceCap: number;
  claims: string[];
  conflictFlag: boolean;
}

export interface GroundedClaimPayload {
  statementDe: string;
  sourceUrls: string[];
  provisional: true;
  verdict: 'provisional' | 'contested' | 'insufficient';
  noteDe?: string;
}

export interface GroundedConflictPayload {
  topicDe: string;
  summaryDe: string;
  sourceUrls: string[];
}

export interface ExtractedGroundedCitation {
  url: string;
  title?: string;
  domainHost?: string;
  sourceKind: ResearchSourceKind;
  confidenceCap: number;
  attributedSnippets: string[];
}

export interface GroundingInspectionResult {
  citations: ExtractedGroundedCitation[];
  searchQueries: string[];
  searchCallCount: number;
  searchResultCount: number;
  searchError: boolean;
}

const OFFICIAL_EXACT_OR_SUFFIX_DOMAINS = [
  '.gov',
  '.gov.uk',
  '.gov.au',
  '.gov.ca',
  '.gc.ca',
  '.europa.eu',
  'who.int',
  'nasa.gov',
  'esa.int',
  'cern.ch',
  'ipcc.ch',
  'nist.gov',
  'noaa.gov',
  'nih.gov',
  'cdc.gov',
  'usgs.gov',
  'dlr.de',
  'mpg.de',
  'ptb.de',
  'rki.de',
  'bfr.bund.de',
  'umweltbundesamt.de',
  'bund.de',
  'dwd.de',
  'bmbf.de',
  'dfg.de',
  'iupac.org',
  'bipm.org',
  'codata.org',
  'iso.org',
];

const PRIMARY_PAPER_DOMAINS = [
  'nature.com',
  'science.org',
  'sciencemag.org',
  'arxiv.org',
  'biorxiv.org',
  'medrxiv.org',
  'chemrxiv.org',
  'doi.org',
  'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov',
  'cell.com',
  'thelancet.com',
  'nejm.org',
  'bmj.com',
  'pnas.org',
  'journals.aps.org',
  'aps.org',
  'ieeexplore.ieee.org',
  'dl.acm.org',
  'link.springer.com',
  'springer.com',
  'sciencedirect.com',
  'onlinelibrary.wiley.com',
  'wiley.com',
  'tandfonline.com',
  'academic.oup.com',
  'royalsocietypublishing.org',
  'journals.plos.org',
  'plos.org',
  'frontiersin.org',
  'mdpi.com',
  'pubs.acs.org',
  'acs.org',
  'pubs.rsc.org',
  'rsc.org',
  'iopscience.iop.org',
  'ams.org',
  'semanticscholar.org',
  'zbmath.org',
  'jstor.org',
];

const TEXTBOOK_DOMAINS = [
  'openstax.org',
  'libretexts.org',
  'britannica.com',
  'khanacademy.org',
  'mathworld.wolfram.com',
  'wolfram.com',
  'hyperphysics.phy-astr.gsu.edu',
  'chemguide.co.uk',
  'leifiphysik.de',
  'goldbook.iupac.org',
  'plato.stanford.edu',
  'ocw.mit.edu',
  'spektrum.de',
  'flexikon.doccheck.com',
  'chemie.de',
  'encyclopediaofmath.org',
  'cambridge.org',
  'mitpress.mit.edu',
  'oup.com',
  'ncbi.nlm.nih.gov',
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeHttpUrl(raw: unknown): string | undefined {
  if (!isValidHttpUrl(raw)) return undefined;
  const trimmed = raw.trim().slice(0, 360);
  try {
    const u = new URL(trimmed);
    u.hash = '';
    return u.toString().slice(0, 360);
  } catch {
    return undefined;
  }
}

export function extractDomainHostFromUrl(url: string | undefined): string | undefined {
  if (!url || !isValidHttpUrl(url)) return undefined;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '').slice(0, 120);
  } catch {
    return undefined;
  }
}

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith('.')) return host.endsWith(pattern);
  return host === pattern || host.endsWith(`.${pattern}`);
}

/**
 * Classifies a source conservatively from its verified URL (and optional path/title cues).
 * Sources without a valid http(s) URL ALWAYS return `model-only`.
 */
export function classifySourceKindFromUrl(
  url: string | undefined,
  title?: string
): ResearchSourceKind {
  const normalized = normalizeHttpUrl(url);
  if (!normalized) return 'model-only';

  const host = extractDomainHostFromUrl(normalized);
  if (!host) return 'model-only';

  let pathname = '';
  try {
    pathname = new URL(normalized).pathname.toLowerCase();
  } catch {
    pathname = '';
  }

  // Specific textbook path on NCBI Bookshelf takes precedence over general nih.gov
  if (host === 'ncbi.nlm.nih.gov' && pathname.startsWith('/books')) {
    return 'textbook';
  }
  // PubMed / PMC articles on nih.gov are primary papers / scientific publications
  if (
    host === 'pubmed.ncbi.nlm.nih.gov' ||
    host === 'pmc.ncbi.nlm.nih.gov' ||
    (host === 'ncbi.nlm.nih.gov' && (pathname.startsWith('/pmc') || pathname.startsWith('/pubmed')))
  ) {
    return 'primary-paper';
  }
  // IUPAC Gold Book is a reference textbook / compendium
  if (host === 'goldbook.iupac.org') {
    return 'textbook';
  }

  for (const pattern of PRIMARY_PAPER_DOMAINS) {
    if (hostMatches(host, pattern)) return 'primary-paper';
  }
  for (const pattern of OFFICIAL_EXACT_OR_SUFFIX_DOMAINS) {
    if (hostMatches(host, pattern)) return 'official';
  }
  for (const pattern of TEXTBOOK_DOMAINS) {
    if (hostMatches(host, pattern)) return 'textbook';
  }

  // Conservative university / academic textbook check
  if (host.endsWith('.edu') || host.endsWith('.ac.uk')) {
    const titleLower = (title ?? '').toLowerCase();
    if (/(paper|preprint|journal|study|studie|doi|abstract|article)/.test(titleLower)) {
      return 'primary-paper';
    }
    return 'textbook';
  }

  return 'web';
}

/**
 * Returns conservative upper confidence caps per source class.
 * These are ceilings, NEVER verified competence or truth scores.
 */
export function computeSourceConfidenceCap(kind: ResearchSourceKind): number {
  switch (kind) {
    case 'official':
      return 90;
    case 'primary-paper':
      return 90;
    case 'textbook':
      return 85;
    case 'web':
      return 75;
    case 'model-only':
    default:
      return 72;
  }
}

function sliceUtf8Bytes(text: string, startByte: number, endByte: number): string {
  if (!text) return '';
  const bytes = textEncoder.encode(text);
  const start = Math.max(0, Math.min(bytes.length, Math.floor(startByte)));
  const end = Math.max(start, Math.min(bytes.length, Math.floor(endByte)));
  if (end <= start) return '';
  return textDecoder.decode(bytes.subarray(start, end)).trim().slice(0, 240);
}

/**
 * Extracts all grounded web citations and search diagnostics from `interaction.steps`.
 * Strictly ignores any URL that is not a valid http(s) URL.
 */
export function extractGroundedCitationsFromSteps(steps: unknown): GroundingInspectionResult {
  const byUrl = new Map<string, ExtractedGroundedCitation>();
  const searchQueries: string[] = [];
  const seenQueries = new Set<string>();
  let searchCallCount = 0;
  let searchResultCount = 0;
  let searchError = false;

  if (!Array.isArray(steps)) {
    return { citations: [], searchQueries: [], searchCallCount: 0, searchResultCount: 0, searchError: false };
  }

  for (const rawStep of steps) {
    if (!rawStep || typeof rawStep !== 'object') continue;
    const step = rawStep as {
      type?: string;
      is_error?: boolean;
      arguments?: { queries?: unknown };
      content?: Array<{
        type?: string;
        text?: string;
        annotations?: Array<{
          type?: string;
          url?: string;
          title?: string;
          start_index?: number;
          end_index?: number;
        }>;
      }>;
    };

    if (step.type === 'google_search_call') {
      searchCallCount += 1;
      const queries = step.arguments?.queries;
      if (Array.isArray(queries)) {
        for (const q of queries) {
          if (typeof q === 'string') {
            const cleanQ = q.trim().slice(0, 180);
            if (cleanQ && !seenQueries.has(cleanQ)) {
              seenQueries.add(cleanQ);
              searchQueries.push(cleanQ);
            }
          }
        }
      }
      continue;
    }

    if (step.type === 'google_search_result') {
      searchResultCount += 1;
      if (step.is_error === true) {
        searchError = true;
      }
      continue;
    }

    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block?.type !== 'text' || !Array.isArray(block.annotations)) continue;
        const blockText = typeof block.text === 'string' ? block.text : '';
        for (const ann of block.annotations) {
          if (ann?.type !== 'url_citation') continue;
          const url = normalizeHttpUrl(ann.url);
          if (!url) continue;

          const title =
            typeof ann.title === 'string' && ann.title.trim()
              ? ann.title.trim().slice(0, 140)
              : undefined;
          const snippet =
            blockText &&
            typeof ann.start_index === 'number' &&
            typeof ann.end_index === 'number' &&
            Number.isFinite(ann.start_index) &&
            Number.isFinite(ann.end_index)
              ? sliceUtf8Bytes(blockText, ann.start_index, ann.end_index)
              : '';

          const existing = byUrl.get(url);
          if (existing) {
            if (!existing.title && title) {
              existing.title = title;
              existing.sourceKind = classifySourceKindFromUrl(url, title);
              existing.confidenceCap = computeSourceConfidenceCap(existing.sourceKind);
            }
            if (
              snippet &&
              existing.attributedSnippets.length < 4 &&
              !existing.attributedSnippets.includes(snippet)
            ) {
              existing.attributedSnippets.push(snippet);
            }
          } else {
            const sourceKind = classifySourceKindFromUrl(url, title);
            byUrl.set(url, {
              url,
              ...(title ? { title } : {}),
              domainHost: extractDomainHostFromUrl(url),
              sourceKind,
              confidenceCap: computeSourceConfidenceCap(sourceKind),
              attributedSnippets: snippet ? [snippet] : [],
            });
          }
        }
      }
    }
  }

  return {
    citations: Array.from(byUrl.values()).slice(0, 16),
    searchQueries: searchQueries.slice(0, 8),
    searchCallCount,
    searchResultCount,
    searchError,
  };
}

const STOPWORDS_DE_EN = new Set([
  'der', 'die', 'das', 'ein', 'eine', 'und', 'oder', 'für', 'von', 'mit', 'auf',
  'ist', 'sind', 'wird', 'werden', 'kann', 'können', 'bei', 'als', 'auch', 'dass',
  'aus', 'über', 'unter', 'nicht', 'kein', 'keine', 'sehr', 'mehr', 'noch', 'aber',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were',
]);

function contentTokens(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS_DE_EN.has(w));
  return new Set(cleaned);
}

const NEGATION_OR_REFUTATION_RE =
  /\b(nicht|kein|keine|keinen|widerspricht|widerlegt|falsch|unbestätigt|umstritten|fraglich|gegenläufig|not|no|contradicts|refutes|disputed)\b/i;

export interface ConflictDetectionPair {
  claimIndexA: number;
  claimIndexB: number;
  reasonDe: string;
}

/**
 * Conservative local conflict heuristic between claims coming from distinct sources.
 * Only flags pairs that share substantial topic terms AND have opposite polarity cues.
 */
export function detectClaimConflicts(
  claims: Array<{ statementDe: string; sourceIds: string[] }>
): ConflictDetectionPair[] {
  const pairs: ConflictDetectionPair[] = [];
  if (claims.length < 2) return pairs;

  const tokenized = claims.map((c) => ({
    tokens: contentTokens(c.statementDe),
    negated: NEGATION_OR_REFUTATION_RE.test(c.statementDe),
    sources: new Set(c.sourceIds),
  }));

  for (let i = 0; i < claims.length; i += 1) {
    for (let j = i + 1; j < claims.length; j += 1) {
      const a = tokenized[i];
      const b = tokenized[j];
      if (a.negated === b.negated) continue;
      // Require distinct source provenance (either non-identical source sets or multi-source disagreement)
      const allSameSingleSource =
        a.sources.size === 1 &&
        b.sources.size === 1 &&
        Array.from(a.sources)[0] === Array.from(b.sources)[0];
      if (allSameSingleSource) continue;

      let overlap = 0;
      const sharedTerms: string[] = [];
      for (const tok of a.tokens) {
        if (b.tokens.has(tok)) {
          overlap += 1;
          if (sharedTerms.length < 3) sharedTerms.push(tok);
        }
      }
      const minLen = Math.min(a.tokens.size, b.tokens.size);
      if (overlap >= 2 && minLen > 0 && overlap / minLen >= 0.35) {
        pairs.push({
          claimIndexA: i,
          claimIndexB: j,
          reasonDe: `Möglicher Widerspruch zwischen Quellen zu: ${sharedTerms.join(', ')}.`,
        });
      }
    }
  }

  return pairs.slice(0, 12);
}

export const SOURCE_KIND_LABELS_DE: Record<ResearchSourceKind, string> = {
  official: 'Offizielle Primärquelle',
  'primary-paper': 'Wissenschaftliche Veröffentlichung',
  textbook: 'Lehrbuch / Fachliteratur',
  web: 'Sonstige Webquelle',
  'model-only': 'Reines Modellwissen (ohne externe Quelle)',
};
