/**
 * LEONIE – Phase 4.6-B (Schritt A): Wikipedia MediaWiki Search Adapter
 *
 * Verwendet ausschließlich die dokumentierte offizielle MediaWiki Action API
 * (https://{de|en}.wikipedia.org/w/api.php) ohne Secrets oder Scraping.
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

export interface WikipediaSearchAdapterOptions {
  fetchFn?: SearchFetchFn;
  userAgent?: string;
  enabled?: boolean;
}

interface MediaWikiSearchItem {
  pageid?: unknown;
  title?: unknown;
  snippet?: unknown;
  timestamp?: unknown;
  fullurl?: unknown;
}

interface MediaWikiSearchResponse {
  error?: { code?: unknown; info?: unknown };
  query?: {
    search?: MediaWikiSearchItem[];
  };
}

export class WikipediaSearchAdapter implements ISearchProvider {
  public readonly providerId = 'wikipedia';
  public readonly displayName = 'Wikipedia (MediaWiki API)';
  public readonly supportedLanguages: readonly SearchLanguage[] = ['de', 'en'];

  private readonly fetchFn: SearchFetchFn;
  private readonly userAgent: string;
  private readonly enabled: boolean;

  constructor(options: WikipediaSearchAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.userAgent =
      options.userAgent?.trim() || 'LeonieResearchBot/1.0 (OpenScienceSearch; MediaWiki-API)';
    this.enabled = options.enabled ?? true;
  }

  public isAvailable(): boolean {
    return this.enabled && typeof this.fetchFn === 'function';
  }

  public async search(request: SearchQuery): Promise<SearchHit[]> {
    if (request.signal.aborted) {
      throw new DOMException('Wikipedia-Suche abgebrochen.', 'AbortError');
    }

    const cleanQuery = sanitizeSearchQueryText(request.query);
    if (!cleanQuery) return [];

    const limit = clampMaxResults(request.maxResults, 5, 10);
    if (limit <= 0) return [];

    const lang: SearchLanguage = request.language === 'en' ? 'en' : 'de';
    const endpoint = new URL(`https://${lang}.wikipedia.org/w/api.php`);
    endpoint.searchParams.set('action', 'query');
    endpoint.searchParams.set('list', 'search');
    endpoint.searchParams.set('srsearch', cleanQuery);
    endpoint.searchParams.set('srlimit', String(limit));
    endpoint.searchParams.set('srprop', 'snippet|timestamp');
    endpoint.searchParams.set('utf8', '1');
    endpoint.searchParams.set('format', 'json');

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
        `Wikipedia API antwortete mit HTTP ${response.status}.`,
        response.status
      );
    }

    let data: MediaWikiSearchResponse;
    try {
      data = (await response.json()) as MediaWikiSearchResponse;
    } catch {
      throw new SearchProviderError(
        this.providerId,
        'parse-error',
        'Wikipedia-Antwort war kein gültiges JSON.'
      );
    }

    if (data?.error) {
      const info = typeof data.error.info === 'string' ? data.error.info : 'Unbekannter API-Fehler';
      throw new SearchProviderError(
        this.providerId,
        'http-error',
        `Wikipedia API-Fehler: ${info}`
      );
    }

    const items = Array.isArray(data?.query?.search) ? data.query.search : [];
    const hits: SearchHit[] = [];

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const titleRaw = typeof item.title === 'string' ? item.title.trim() : '';
      if (!titleRaw) continue;

      const explicitUrl = normalizeHttpUrl(item.fullurl);
      const articleUrl =
        explicitUrl ??
        `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(titleRaw.replace(/\s+/g, '_'))}`;

      const rawSnippet = typeof item.snippet === 'string' ? decodeHtmlAndXmlEntities(item.snippet) : '';
      const snippet = rawSnippet || `Wikipedia-Artikel (${lang.toUpperCase()}): ${titleRaw}`;

      const normalized = normalizeSearchHit({
        url: articleUrl,
        title: titleRaw,
        snippet,
        publishedAt: toSafeIsoDate(item.timestamp),
        providerId: this.providerId,
        sourceHint: 'web',
      });
      if (normalized) {
        hits.push(normalized);
        if (hits.length >= limit) break;
      }
    }

    return hits;
  }
}
