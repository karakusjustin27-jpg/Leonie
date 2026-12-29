/**
 * LEONIE – Phase 4.6-B (Schritt A): arXiv Atom API Search Adapter
 *
 * Verwendet ausschließlich die dokumentierte arXiv Export API
 * (https://export.arxiv.org/api/query) für wissenschaftliche Preprints.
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

export interface ArxivSearchAdapterOptions {
  fetchFn?: SearchFetchFn;
  userAgent?: string;
  enabled?: boolean;
}

function extractXmlTagText(block: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(regex);
  return match ? decodeHtmlAndXmlEntities(match[1]) : '';
}

function extractArxivEntryUrl(entryXml: string): string | undefined {
  // Prefer alternate HTML abstract link if present
  const linkTags = entryXml.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const relMatch = tag.match(/\brel=["']([^"']+)["']/i);
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    if (relMatch?.[1] === 'alternate' && hrefMatch?.[1]) {
      const valid = normalizeHttpUrl(decodeHtmlAndXmlEntities(hrefMatch[1]));
      if (valid) return valid;
    }
  }
  const idUrl = normalizeHttpUrl(extractXmlTagText(entryXml, 'id'));
  return idUrl;
}

export class ArxivSearchAdapter implements ISearchProvider {
  public readonly providerId = 'arxiv';
  public readonly displayName = 'arXiv API';
  public readonly supportedLanguages: readonly SearchLanguage[] = ['de', 'en'];

  private readonly fetchFn: SearchFetchFn;
  private readonly userAgent: string;
  private readonly enabled: boolean;

  constructor(options: ArxivSearchAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.userAgent =
      options.userAgent?.trim() || 'LeonieResearchBot/1.0 (OpenScienceSearch; arXiv-Atom-API)';
    this.enabled = options.enabled ?? true;
  }

  public isAvailable(): boolean {
    return this.enabled && typeof this.fetchFn === 'function';
  }

  public async search(request: SearchQuery): Promise<SearchHit[]> {
    if (request.signal.aborted) {
      throw new DOMException('arXiv-Suche abgebrochen.', 'AbortError');
    }

    const cleanQuery = sanitizeSearchQueryText(request.query);
    if (!cleanQuery) return [];

    // arXiv guidelines recommend conservative batch limits
    const limit = clampMaxResults(request.maxResults, 5, 10);
    if (limit <= 0) return [];

    const endpoint = new URL('https://export.arxiv.org/api/query');
    endpoint.searchParams.set('search_query', `all:${cleanQuery}`);
    endpoint.searchParams.set('start', '0');
    endpoint.searchParams.set('max_results', String(limit));
    endpoint.searchParams.set('sortBy', 'relevance');
    endpoint.searchParams.set('sortOrder', 'descending');

    const response = await this.fetchFn(endpoint.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/atom+xml, application/xml, text/xml',
        'User-Agent': this.userAgent,
      },
      signal: request.signal,
    });

    if (!response.ok) {
      throw new SearchProviderError(
        this.providerId,
        'http-error',
        `arXiv API antwortete mit HTTP ${response.status}.`,
        response.status
      );
    }

    const xml = await response.text();
    if (!xml || (!xml.includes('<feed') && !xml.includes('<entry'))) {
      throw new SearchProviderError(
        this.providerId,
        'parse-error',
        'arXiv-Antwort enthielt keinen gültigen Atom-Feed.'
      );
    }

    const entryMatches = xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi);
    const hits: SearchHit[] = [];

    for (const match of entryMatches) {
      const entryXml = match[1];
      const entryUrl = extractArxivEntryUrl(entryXml);
      if (!entryUrl) continue;

      // arXiv signals query errors as synthetic <entry><id>.../api/errors#...</id><title>Error</title>
      if (entryUrl.includes('/api/errors')) {
        const summary = extractXmlTagText(entryXml, 'summary') || 'arXiv-Abfragefehler';
        throw new SearchProviderError(this.providerId, 'http-error', summary);
      }

      const title = extractXmlTagText(entryXml, 'title');
      const summary = extractXmlTagText(entryXml, 'summary');
      if (!title || !summary) continue;

      const publishedRaw =
        extractXmlTagText(entryXml, 'published') || extractXmlTagText(entryXml, 'updated');

      const normalized = normalizeSearchHit({
        url: entryUrl,
        title,
        snippet: summary,
        publishedAt: toSafeIsoDate(publishedRaw),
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
