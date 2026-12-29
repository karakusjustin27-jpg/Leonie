/**
 * LEONIE – Phase 4.6-B (Schritt A): Modellunabhängige Suchtypen & Normierungshelfer
 *
 * Reine Typdefinitionen und deterministische Hilfsfunktionen für offene Suchadapter.
 * Keine Secrets, keine Modellabhängigkeit, keine künstlichen Treffer oder verified-Markierungen.
 */

import type { KnowledgeDomain } from '../../types/brain';
import type { ResearchSourceKind } from '../../types/pse';
import { normalizeHttpUrl } from '../brain/researchSourceUtils';

export type SearchLanguage = 'de' | 'en';

export interface SearchQuery {
  query: string;
  domain?: KnowledgeDomain | string;
  language: SearchLanguage;
  maxResults: number;
  signal: AbortSignal;
}

export interface SearchHitMetadata {
  category?: string;
  engines?: string[];
  domainHost?: string;
}

export interface SearchHit {
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string;
  providerId: string;
  sourceHint?: ResearchSourceKind;
  metadata?: SearchHitMetadata;
}

export interface ISearchProvider {
  readonly providerId: string;
  readonly displayName: string;
  readonly supportedLanguages: readonly SearchLanguage[];
  isAvailable(): boolean;
  search(request: SearchQuery): Promise<SearchHit[]>;
}

export type SearchFetchFn = typeof fetch;

export type SearchFailureReason =
  | 'timeout'
  | 'aborted'
  | 'http-error'
  | 'parse-error'
  | 'unavailable'
  | 'error';

export interface SearchProviderErrorRecord {
  providerId: string;
  reason: SearchFailureReason;
  message: string;
  statusCode?: number;
  durationMs: number;
}

export interface CompositeSearchResult {
  query: string;
  language: SearchLanguage;
  hits: SearchHit[];
  partialFailure: boolean;
  allProvidersFailed: boolean;
  providersQueried: string[];
  providersSucceeded: string[];
  errors: SearchProviderErrorRecord[];
  retrievedAt: string;
}

export class SearchProviderError extends Error {
  public readonly providerId: string;
  public readonly reason: SearchFailureReason;
  public readonly statusCode?: number;

  constructor(
    providerId: string,
    reason: SearchFailureReason,
    message: string,
    statusCode?: number
  ) {
    super(message);
    this.name = 'SearchProviderError';
    this.providerId = providerId;
    this.reason = reason;
    this.statusCode = statusCode;
  }
}

export class CompositeSearchAllFailedError extends Error {
  public readonly allProvidersFailed = true;
  public readonly providersQueried: string[];
  public readonly errors: SearchProviderErrorRecord[];

  constructor(
    message: string,
    providersQueried: string[],
    errors: SearchProviderErrorRecord[]
  ) {
    super(message);
    this.name = 'CompositeSearchAllFailedError';
    this.providersQueried = providersQueried;
    this.errors = errors;
  }
}

export function clampMaxResults(raw: number, fallback = 5, maxCap = 20): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  if (raw <= 0) return 0;
  return Math.max(1, Math.min(maxCap, Math.floor(raw)));
}

export function sanitizeSearchQueryText(raw: unknown, maxLen = 220): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function decodeHtmlAndXmlEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function toSafeIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const ts = Date.parse(trimmed);
  if (Number.isNaN(ts)) return undefined;
  // Sanity bounds (1600..2200)
  if (ts < -11676096000000 || ts > 7258118400000) return undefined;
  return new Date(ts).toISOString();
}

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
]);

/**
 * Erzeugt einen kanonischen Deduplizierungsschlüssel für http(s)-URLs
 * ohne die zurückgegebene Original-URL zu verfälschen.
 */
export function canonicalizeSearchUrlKey(rawUrl: unknown): string | null {
  const normalized = normalizeHttpUrl(rawUrl);
  if (!normalized) return null;
  try {
    const u = new URL(normalized);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host) return null;
    let pathname = u.pathname.replace(/\/+$/, '');
    if (!pathname) pathname = '/';
    const keptParams = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (!TRACKING_QUERY_PARAMS.has(k.toLowerCase())) {
        keptParams.append(k, v);
      }
    }
    keptParams.sort();
    const qs = keptParams.toString();
    return `${host}${pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return null;
  }
}

const VALID_SOURCE_HINTS = new Set<ResearchSourceKind>([
  'primary-paper',
  'textbook',
  'official',
  'web',
  'model-only',
]);

function sanitizeSearchHitMetadata(raw: unknown): SearchHitMetadata | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const m = raw as SearchHitMetadata;
  const category =
    typeof m.category === 'string' && m.category.trim()
      ? m.category.trim().slice(0, 48)
      : undefined;
  const domainHost =
    typeof m.domainHost === 'string' && m.domainHost.trim()
      ? m.domainHost.trim().toLowerCase().slice(0, 120)
      : undefined;
  const engines = Array.isArray(m.engines)
    ? Array.from(
        new Set(
          m.engines
            .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
            .map((e) => e.trim().slice(0, 40))
        )
      ).slice(0, 6)
    : undefined;

  if (!category && !domainHost && (!engines || engines.length === 0)) {
    return undefined;
  }
  return {
    ...(category ? { category } : {}),
    ...(domainHost ? { domainHost } : {}),
    ...(engines && engines.length > 0 ? { engines } : {}),
  };
}

/**
 * Prüft und normiert einen einzelnen SearchHit.
 * Unvollständige oder ungültige Treffer (z. B. fehlende/ungültige URL, leerer Titel, fehlendes Snippet)
 * werden verworfen; es werden niemals URLs oder Treffer erfunden.
 */
export function normalizeSearchHit(candidate: Partial<SearchHit> | null | undefined): SearchHit | null {
  if (!candidate || typeof candidate !== 'object') return null;

  const url = normalizeHttpUrl(candidate.url);
  if (!url) return null;

  const title =
    typeof candidate.title === 'string'
      ? decodeHtmlAndXmlEntities(candidate.title).slice(0, 200)
      : '';
  if (title.length < 2) return null;

  const providerId =
    typeof candidate.providerId === 'string' ? candidate.providerId.trim().slice(0, 48) : '';
  if (!providerId) return null;

  if (typeof candidate.snippet !== 'string') return null;
  const snippet = decodeHtmlAndXmlEntities(candidate.snippet).slice(0, 500);
  if (!snippet) return null;

  const publishedAt = toSafeIsoDate(candidate.publishedAt);
  const sourceHint =
    candidate.sourceHint && VALID_SOURCE_HINTS.has(candidate.sourceHint)
      ? candidate.sourceHint
      : undefined;
  const metadata = sanitizeSearchHitMetadata(candidate.metadata);

  return {
    url,
    title,
    snippet,
    ...(publishedAt ? { publishedAt } : {}),
    providerId,
    ...(sourceHint ? { sourceHint } : {}),
    ...(metadata ? { metadata } : {}),
  };
}
