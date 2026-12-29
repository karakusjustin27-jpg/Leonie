/**
 * LEONIE – Phase 4.6-B (Schritt A): OpenAlex Works API Search Adapter
 *
 * Verwendet ausschließlich die dokumentierte OpenAlex Works API (https://api.openalex.org/works).
 * Abstract-Daten werden ausschließlich über den invertierten Index rekonstruiert, wenn dieser
 * strukturell valide und fehlerfrei dekodierbar ist. Keine erfundenen Abstracts oder URLs.
 */

import {
  clampMaxResults,
  decodeHtmlAndXmlEntities,
  normalizeSearchHit,
  sanitizeSearchQueryText,
  SearchProviderError,
  toSafeIsoDate,
  type ISearchProvider,
  type SearchFetchFn,
  type SearchHit,
  type SearchLanguage,
  type SearchQuery,
} from '../searchTypes';
import { normalizeHttpUrl } from '../../brain/researchSourceUtils';

export interface OpenAlexSearchAdapterOptions {
  fetchFn?: SearchFetchFn;
  userAgent?: string;
  /** Optional explizit konfigurierte Kontakt-E-Mail für OpenAlex Polite Pool (nie hartcodiert). */
  mailto?: string;
  enabled?: boolean;
}

interface OpenAlexWorkItem {
  id?: unknown;
  doi?: unknown;
  title?: unknown;
  display_name?: unknown;
  publication_date?: unknown;
  publication_year?: unknown;
  type?: unknown;
  abstract_inverted_index?: unknown;
  primary_location?: {
    landing_page_url?: unknown;
    source?: {
      display_name?: unknown;
    } | null;
  } | null;
  authorships?: Array<{
    author?: {
      display_name?: unknown;
    } | null;
  }>;
}

interface OpenAlexWorksResponse {
  error?: unknown;
  message?: unknown;
  results?: OpenAlexWorkItem[];
}

const MAX_INVERTED_INDEX_TOKENS = 4000;
const MAX_INVERTED_INDEX_POS = 5000;

/**
 * Dekodiert OpenAlex `abstract_inverted_index` streng validiert.
 * Gibt `undefined` zurück, falls der Index fehlt, leer ist oder korrupte Positionen enthält.
 */
export function decodeOpenAlexInvertedAbstract(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }

  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_INVERTED_INDEX_TOKENS) {
    return undefined;
  }

  const wordsByPos = new Map<number, string>();
  let maxPos = -1;

  for (const [rawWord, positions] of entries) {
    const word = rawWord.trim();
    if (!word) return undefined;
    if (!Array.isArray(positions) || positions.length === 0) {
      return undefined;
    }
    for (const pos of positions) {
      if (
        typeof pos !== 'number' ||
        !Number.isInteger(pos) ||
        pos < 0 ||
        pos >= MAX_INVERTED_INDEX_POS
      ) {
        return undefined;
      }
      if (!wordsByPos.has(pos)) {
        wordsByPos.set(pos, word);
      }
      if (pos > maxPos) {
        maxPos = pos;
      }
    }
  }

  if (maxPos < 0 || wordsByPos.size === 0) {
    return undefined;
  }

  const orderedWords: string[] = [];
  for (let i = 0; i <= maxPos; i += 1) {
    const token = wordsByPos.get(i);
    if (token) orderedWords.push(token);
  }

  const reconstructed = decodeHtmlAndXmlEntities(orderedWords.join(' '));
  return reconstructed.length > 0 ? reconstructed : undefined;
}

function normalizeDoiOrOpenAlexUrl(item: OpenAlexWorkItem): string | undefined {
  if (typeof item.doi === 'string' && item.doi.trim()) {
    const rawDoi = item.doi.trim();
    const doiUrl = /^https?:\/\//i.test(rawDoi)
      ? rawDoi
      : /^10\.\d{4,9}\/\S+$/i.test(rawDoi)
        ? `https://doi.org/${rawDoi}`
        : undefined;
    const validDoi = normalizeHttpUrl(doiUrl);
    if (validDoi) return validDoi;
  }

  const landing = normalizeHttpUrl(item.primary_location?.landing_page_url);
  if (landing) return landing;

  const openAlexIdUrl = normalizeHttpUrl(item.id);
  if (openAlexIdUrl) return openAlexIdUrl;

  return undefined;
}

function buildVerifiedMetadataSnippet(item: OpenAlexWorkItem): string {
  const parts: string[] = [];
  const venue =
    typeof item.primary_location?.source?.display_name === 'string'
      ? decodeHtmlAndXmlEntities(item.primary_location.source.display_name)
      : '';
  if (venue) parts.push(`Quelle: ${venue}`);

  if (typeof item.publication_year === 'number' && Number.isInteger(item.publication_year)) {
    parts.push(`Jahr: ${item.publication_year}`);
  }

  if (Array.isArray(item.authorships)) {
    const authors = item.authorships
      .map((a) => (typeof a?.author?.display_name === 'string' ? a.author.display_name.trim() : ''))
      .filter(Boolean)
      .slice(0, 3);
    if (authors.length > 0) {
      parts.push(`Autoren: ${authors.join(', ')}`);
    }
  }

  if (typeof item.type === 'string' && item.type.trim()) {
    parts.push(`Typ: ${item.type.trim()}`);
  }

  return parts.length > 0 ? `OpenAlex-Metadaten (${parts.join(' · ')})` : '';
}

export class OpenAlexSearchAdapter implements ISearchProvider {
  public readonly providerId = 'openalex';
  public readonly displayName = 'OpenAlex Works API';
  public readonly supportedLanguages: readonly SearchLanguage[] = ['de', 'en'];

  private readonly fetchFn: SearchFetchFn;
  private readonly userAgent: string;
  private readonly mailto?: string;
  private readonly enabled: boolean;

  constructor(options: OpenAlexSearchAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.userAgent =
      options.userAgent?.trim() || 'LeonieResearchBot/1.0 (OpenScienceSearch; OpenAlex-API)';
    this.mailto = options.mailto?.trim() || undefined;
    this.enabled = options.enabled ?? true;
  }

  public isAvailable(): boolean {
    return this.enabled && typeof this.fetchFn === 'function';
  }

  public async search(request: SearchQuery): Promise<SearchHit[]> {
    if (request.signal.aborted) {
      throw new DOMException('OpenAlex-Suche abgebrochen.', 'AbortError');
    }

    const cleanQuery = sanitizeSearchQueryText(request.query);
    if (!cleanQuery) return [];

    const limit = clampMaxResults(request.maxResults, 5, 10);
    if (limit <= 0) return [];

    const endpoint = new URL('https://api.openalex.org/works');
    endpoint.searchParams.set('search', cleanQuery);
    endpoint.searchParams.set('per-page', String(limit));
    if (this.mailto) {
      endpoint.searchParams.set('mailto', this.mailto);
    }

    const response = await this.fetchFn(endpoint.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': this.userAgent,
      },
      signal: request.signal,
    });

    if (!response.ok) {
      throw new SearchProviderError(
        this.providerId,
        'http-error',
        `OpenAlex API antwortete mit HTTP ${response.status}.`,
        response.status
      );
    }

    let data: OpenAlexWorksResponse;
    try {
      data = (await response.json()) as OpenAlexWorksResponse;
    } catch {
      throw new SearchProviderError(
        this.providerId,
        'parse-error',
        'OpenAlex-Antwort war kein gültiges JSON.'
      );
    }

    if (data?.error) {
      const msg = typeof data.message === 'string' ? data.message : String(data.error);
      throw new SearchProviderError(this.providerId, 'http-error', `OpenAlex API-Fehler: ${msg}`);
    }

    const results = Array.isArray(data?.results) ? data.results : [];
    const hits: SearchHit[] = [];

    for (const item of results) {
      if (!item || typeof item !== 'object') continue;
      const url = normalizeDoiOrOpenAlexUrl(item);
      if (!url) continue;

      const rawTitle =
        typeof item.title === 'string' && item.title.trim()
          ? item.title
          : typeof item.display_name === 'string'
            ? item.display_name
            : '';
      if (!rawTitle.trim()) continue;

      const decodedAbstract = decodeOpenAlexInvertedAbstract(item.abstract_inverted_index);
      const snippet = decodedAbstract || buildVerifiedMetadataSnippet(item);
      if (!snippet) continue;

      const publishedAt =
        toSafeIsoDate(item.publication_date) ??
        (typeof item.publication_year === 'number' &&
        Number.isInteger(item.publication_year) &&
        item.publication_year >= 1600 &&
        item.publication_year <= 2200
          ? toSafeIsoDate(`${item.publication_year}-01-01`)
          : undefined);

      const normalized = normalizeSearchHit({
        url,
        title: rawTitle,
        snippet,
        publishedAt,
        providerId: this.providerId,
        sourceHint: 'primary-paper',
      });
      if (normalized) {
        hits.push(normalized);
        if (hits.length >= limit) break;
      }
    }

    return hits;
  }
}
