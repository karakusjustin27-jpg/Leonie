/**
 * LEONIE – Phase 4.6-G: Konfigurierbarer allgemeiner Websuchadapter (SearXNG)
 *
 * Ermöglicht allgemeine Web-Discovery (Fachseiten, Dokus, Blogs, Nachrichten, Foren,
 * Unternehmensseiten, öffentliche Wissenssammlungen) über eine konfigurierbare,
 * selbst hostbare SearXNG-Instanz (`/search?format=json`).
 *
 * Sicherheits- & Architekturprinzipien:
 * - Keine fest einprogrammierte Abhängigkeit von einer öffentlichen SearXNG-Instanz.
 * - Wenn `SEARXNG_URL` / `SEARXNG_BASE_URL` nicht konfiguriert ist, liefert
 *   `isAvailable()` `false`, sodass bestehende Adapter unberührt weiterarbeiten.
 * - Allgemeine Webseiten erhalten niemals pauschale Vertrauenswürdigkeit: Sie gehen
 *   als normale `SearchHit`s mit konservativem `sourceHint` in `WebFetcher`,
 *   `HtmlExtractor` und `SourceEvaluator`.
 * - Keine erfundenen URLs, Titel, Snippets, Daten oder Metadaten.
 */

import {
  classifySourceKindFromUrl,
  extractDomainHostFromUrl,
  normalizeHttpUrl,
} from '../../brain/researchSourceUtils';
import {
  canonicalizeSearchUrlKey,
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

export interface SearxngSearchAdapterOptions {
  /** Explizite Basis-URL der eigenen/konfigurierten SearXNG-Instanz (überschreibt env). */
  baseUrl?: string;
  fetchFn?: SearchFetchFn;
  userAgent?: string;
  enabled?: boolean;
  /** Optionale SearXNG-Kategorie(n), z. B. "general" oder "general,it". Standard: undefiniert (Instanz-Default). */
  categories?: string;
  /** SearXNG SafeSearch-Stufe: 0 (aus), 1 (moderat, Standard), 2 (streng). */
  safeSearch?: 0 | 1 | 2;
}

interface SearxngRawResult {
  url?: unknown;
  title?: unknown;
  content?: unknown;
  snippet?: unknown;
  engine?: unknown;
  engines?: unknown;
  category?: unknown;
  publishedDate?: unknown;
  pubdate?: unknown;
}

interface SearxngJsonResponse {
  query?: unknown;
  results?: unknown;
  error?: unknown;
  message?: unknown;
}

function validateConfiguredBaseUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (parsed.username || parsed.password) {
      return undefined;
    }
    // Entferne evtl. abschließenden Pfad-/Search-Suffix sauber, bewahre optionalen Base-Path
    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/search$/i, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return undefined;
  }
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

export class SearxngSearchAdapter implements ISearchProvider {
  public readonly providerId = 'searxng';
  public readonly displayName = 'SearXNG (Allgemeine Websuche)';
  public readonly supportedLanguages: readonly SearchLanguage[] = ['de', 'en'];

  private readonly explicitBaseUrl?: string;
  private readonly fetchFn: SearchFetchFn;
  private readonly userAgent: string;
  private readonly enabled: boolean;
  private readonly categories?: string;
  private readonly safeSearch: 0 | 1 | 2;

  constructor(options: SearxngSearchAdapterOptions = {}) {
    this.explicitBaseUrl = options.baseUrl;
    this.fetchFn = options.fetchFn ?? fetch;
    this.userAgent =
      options.userAgent?.trim() || 'LeonieResearchBot/1.0 (SelfHostedSearch; SearXNG-JSON)';
    this.enabled = options.enabled ?? true;
    this.categories = options.categories?.trim() || undefined;
    this.safeSearch =
      options.safeSearch === 0 || options.safeSearch === 2 ? options.safeSearch : 1;
  }

  private resolveBaseUrl(): string | undefined {
    if (this.explicitBaseUrl !== undefined) {
      return validateConfiguredBaseUrl(this.explicitBaseUrl);
    }
    const envUrl =
      typeof process !== 'undefined'
        ? process.env?.SEARXNG_URL || process.env?.SEARXNG_BASE_URL
        : undefined;
    return validateConfiguredBaseUrl(envUrl);
  }

  public isAvailable(): boolean {
    if (!this.enabled || typeof this.fetchFn !== 'function') return false;
    return Boolean(this.resolveBaseUrl());
  }

  public async search(request: SearchQuery): Promise<SearchHit[]> {
    if (request.signal.aborted) {
      throw new DOMException('SearXNG-Suche abgebrochen.', 'AbortError');
    }

    const baseUrl = this.resolveBaseUrl();
    if (!baseUrl || !this.enabled) {
      throw new SearchProviderError(
        this.providerId,
        'unavailable',
        'SearXNG-Endpunkt ist nicht konfiguriert oder ungültig (SEARXNG_URL).'
      );
    }

    const cleanQuery = sanitizeSearchQueryText(request.query);
    if (!cleanQuery) return [];

    const limit = clampMaxResults(request.maxResults, 5, 10);
    if (limit <= 0) return [];

    const langParam = request.language === 'en' ? 'en-US' : 'de-DE';
    const endpoint = new URL(`${baseUrl}/search`);
    endpoint.searchParams.set('q', cleanQuery);
    endpoint.searchParams.set('format', 'json');
    endpoint.searchParams.set('language', langParam);
    endpoint.searchParams.set('safesearch', String(this.safeSearch));
    endpoint.searchParams.set('pageno', '1');
    if (this.categories) {
      endpoint.searchParams.set('categories', this.categories);
    }

    let response: Response;
    try {
      response = await this.fetchFn(endpoint.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': this.userAgent,
        },
        signal: request.signal,
      });
    } catch (err) {
      if (isAbortError(err) || request.signal.aborted) {
        throw err instanceof Error
          ? err
          : new DOMException('SearXNG-Suche abgebrochen oder abgelaufen.', 'AbortError');
      }
      const msg = err instanceof Error ? err.message : 'Verbindung zu SearXNG fehlgeschlagen';
      throw new SearchProviderError(
        this.providerId,
        'error',
        `SearXNG nicht erreichbar: ${msg}`
      );
    }

    if (!response.ok) {
      throw new SearchProviderError(
        this.providerId,
        'http-error',
        `SearXNG antwortete mit HTTP ${response.status}.`,
        response.status
      );
    }

    let data: SearxngJsonResponse;
    try {
      data = (await response.json()) as SearxngJsonResponse;
    } catch {
      throw new SearchProviderError(
        this.providerId,
        'parse-error',
        'SearXNG-Antwort war kein gültiges JSON (evtl. format=json auf der Instanz deaktiviert).'
      );
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new SearchProviderError(
        this.providerId,
        'parse-error',
        'SearXNG-Antwort hatte ein unerwartetes JSON-Format.'
      );
    }

    if (data.error) {
      const msg = typeof data.message === 'string' ? data.message : String(data.error);
      throw new SearchProviderError(this.providerId, 'http-error', `SearXNG-Fehler: ${msg}`);
    }

    if (!Array.isArray(data.results)) {
      throw new SearchProviderError(
        this.providerId,
        'parse-error',
        'SearXNG-Antwort enthielt kein gültiges results-Array.'
      );
    }

    const dedupMap = new Map<string, SearchHit>();

    for (const rawItem of data.results as SearxngRawResult[]) {
      if (!rawItem || typeof rawItem !== 'object') continue;

      const normalizedUrl = normalizeHttpUrl(rawItem.url);
      if (!normalizedUrl) continue;

      const titleRaw = typeof rawItem.title === 'string' ? decodeHtmlAndXmlEntities(rawItem.title) : '';
      if (titleRaw.length < 2) continue;

      const excerptRaw =
        typeof rawItem.content === 'string'
          ? decodeHtmlAndXmlEntities(rawItem.content)
          : typeof rawItem.snippet === 'string'
            ? decodeHtmlAndXmlEntities(rawItem.snippet)
            : '';

      const domainHost = extractDomainHostFromUrl(normalizedUrl);
      // Erfinde niemals inhaltliche Fakten; fehlende Exzerpte werden nur transparent gekennzeichnet.
      const snippet =
        excerptRaw ||
        `Kein Textauszug vom Suchanbieter übermittelt (${domainHost || 'Webquelle'}).`;

      const engines: string[] = [];
      if (Array.isArray(rawItem.engines)) {
        for (const e of rawItem.engines) {
          if (typeof e === 'string' && e.trim()) engines.push(e.trim());
        }
      } else if (typeof rawItem.engine === 'string' && rawItem.engine.trim()) {
        engines.push(rawItem.engine.trim());
      }

      const category =
        typeof rawItem.category === 'string' && rawItem.category.trim()
          ? rawItem.category.trim()
          : undefined;

      const publishedAt =
        toSafeIsoDate(rawItem.publishedDate) ?? toSafeIsoDate(rawItem.pubdate);

      const sourceHint = classifySourceKindFromUrl(normalizedUrl, titleRaw);

      const hit = normalizeSearchHit({
        url: normalizedUrl,
        title: titleRaw,
        snippet,
        ...(publishedAt ? { publishedAt } : {}),
        providerId: this.providerId,
        sourceHint: sourceHint === 'model-only' ? 'web' : sourceHint,
        metadata: {
          ...(category ? { category } : {}),
          ...(domainHost ? { domainHost } : {}),
          ...(engines.length > 0 ? { engines } : {}),
        },
      });
      if (!hit) continue;

      const dedupKey = canonicalizeSearchUrlKey(hit.url) ?? hit.url;
      const existing = dedupMap.get(dedupKey);
      if (!existing) {
        dedupMap.set(dedupKey, hit);
      } else if (existing.url.startsWith('http://') && hit.url.startsWith('https://')) {
        dedupMap.set(dedupKey, hit);
      }

      if (dedupMap.size >= limit) break;
    }

    return Array.from(dedupMap.values()).slice(0, limit);
  }
}
