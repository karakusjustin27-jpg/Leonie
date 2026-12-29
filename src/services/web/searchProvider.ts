/**
 * LEONIE – Phase 4.6-B (Schritt A): SearchRegistry & CompositeSearchService
 *
 * Modellunabhängige Suchschicht mit:
 * - zentraler SearchRegistry
 * - paralleler Abfrage über Promise.allSettled
 * - striktem Adapter-Timeout (max. 3,5 s pro Adapter), ohne dass langsame Adapter schnelle blockieren
 * - sauberer AbortSignal-Weiterleitung
 * - kanonischer URL-Deduplizierung & Filterung ungültiger Treffer
 * - transparenter Fehlerprotokollierung und erkennbarem Gesamtausfall
 *
 * Optionale General-Search-Adapter (Brave, Tavily, SearXNG) sind in dieser Phase bewusst
 * noch NICHT implementiert und nur über die Registry-Architektur + .env.example vorbereitet.
 */

import {
  canonicalizeSearchUrlKey,
  clampMaxResults,
  CompositeSearchAllFailedError,
  normalizeSearchHit,
  sanitizeSearchQueryText,
  SearchProviderError,
  type CompositeSearchResult,
  type ISearchProvider,
  type SearchFailureReason,
  type SearchFetchFn,
  type SearchHit,
  type SearchLanguage,
  type SearchProviderErrorRecord,
  type SearchQuery,
} from './searchTypes';
import { WikipediaSearchAdapter } from './adapters/wikipediaSearchAdapter';
import { ArxivSearchAdapter } from './adapters/arxivSearchAdapter';
import { OpenAlexSearchAdapter } from './adapters/openAlexSearchAdapter';
import { SearxngSearchAdapter } from './adapters/searxngSearchAdapter';

export * from './searchTypes';
export { WikipediaSearchAdapter } from './adapters/wikipediaSearchAdapter';
export { ArxivSearchAdapter } from './adapters/arxivSearchAdapter';
export {
  OpenAlexSearchAdapter,
  decodeOpenAlexInvertedAbstract,
} from './adapters/openAlexSearchAdapter';
export { SearxngSearchAdapter } from './adapters/searxngSearchAdapter';

export const DEFAULT_ADAPTER_TIMEOUT_MS = 3500;
export const MAX_ADAPTER_TIMEOUT_MS = 3500;

export class SearchRegistry {
  private readonly providers = new Map<string, ISearchProvider>();

  constructor(initialProviders?: ISearchProvider[]) {
    const list = initialProviders ?? SearchRegistry.createDefaultProviders();
    for (const provider of list) {
      this.register(provider);
    }
  }

  public static createDefaultProviders(fetchFn?: SearchFetchFn): ISearchProvider[] {
    return [
      new WikipediaSearchAdapter({ fetchFn }),
      new ArxivSearchAdapter({ fetchFn }),
      new OpenAlexSearchAdapter({ fetchFn }),
      new SearxngSearchAdapter({ fetchFn }),
    ];
  }

  public register(provider: ISearchProvider): void {
    const id = provider.providerId.trim();
    if (!id) {
      throw new Error('Search provider muss eine nicht-leere providerId besitzen.');
    }
    this.providers.set(id, provider);
  }

  public unregister(providerId: string): boolean {
    return this.providers.delete(providerId);
  }

  public clear(): void {
    this.providers.clear();
  }

  public get(providerId: string): ISearchProvider | undefined {
    return this.providers.get(providerId);
  }

  public getAll(): ISearchProvider[] {
    return Array.from(this.providers.values());
  }

  public getAvailable(language?: SearchLanguage): ISearchProvider[] {
    return this.getAll().filter((provider) => {
      if (!provider.isAvailable()) return false;
      if (!language) return true;
      return (
        provider.supportedLanguages.length === 0 ||
        provider.supportedLanguages.includes(language)
      );
    });
  }

  public resetToDefaults(fetchFn?: SearchFetchFn): void {
    this.providers.clear();
    for (const provider of SearchRegistry.createDefaultProviders(fetchFn)) {
      this.register(provider);
    }
  }
}

export const defaultSearchRegistry = new SearchRegistry();

export interface CompositeSearchRequest {
  query: string;
  domain?: SearchQuery['domain'];
  language?: SearchLanguage;
  maxResults?: number;
  signal?: AbortSignal;
  providerIds?: string[];
}

export interface CompositeSearchServiceOptions {
  registry?: SearchRegistry;
  providers?: ISearchProvider[];
  perProviderTimeoutMs?: number;
  logger?: (message: string, details?: SearchProviderErrorRecord) => void;
}

interface ProviderAttemptOutcome {
  providerId: string;
  ok: boolean;
  hits: SearchHit[];
  error?: SearchProviderErrorRecord;
}

function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function classifyProviderFailure(
  providerId: string,
  err: unknown,
  timedOut: boolean,
  durationMs: number
): SearchProviderErrorRecord {
  if (timedOut) {
    return {
      providerId,
      reason: 'timeout',
      message: `Adapter "${providerId}" hat das Zeitlimit von ${durationMs} ms überschritten.`,
      durationMs,
    };
  }
  if (err instanceof SearchProviderError) {
    return {
      providerId,
      reason: err.reason,
      message: err.message,
      ...(typeof err.statusCode === 'number' ? { statusCode: err.statusCode } : {}),
      durationMs,
    };
  }
  if (isAbortLikeError(err)) {
    return {
      providerId,
      reason: 'aborted',
      message: err instanceof Error && err.message ? err.message : `Adapter "${providerId}" abgebrochen.`,
      durationMs,
    };
  }
  const msg = err instanceof Error ? err.message : String(err || 'Unbekannter Fehler');
  const reason: SearchFailureReason = 'error';
  return {
    providerId,
    reason,
    message: msg,
    durationMs,
  };
}

export class CompositeSearchService {
  private readonly registry: SearchRegistry;
  private readonly perProviderTimeoutMs: number;
  private readonly logger: (message: string, details?: SearchProviderErrorRecord) => void;

  constructor(options: CompositeSearchServiceOptions = {}) {
    this.registry = options.providers
      ? new SearchRegistry(options.providers)
      : options.registry ?? defaultSearchRegistry;

    const requestedTimeout = options.perProviderTimeoutMs ?? DEFAULT_ADAPTER_TIMEOUT_MS;
    this.perProviderTimeoutMs = Math.max(
      25,
      Math.min(MAX_ADAPTER_TIMEOUT_MS, Math.round(requestedTimeout))
    );
    this.logger =
      options.logger ??
      ((message, details) => {
        console.warn(`[WebSearch] ${message}`, details ?? '');
      });
  }

  public async search(request: CompositeSearchRequest): Promise<CompositeSearchResult> {
    if (request.signal?.aborted) {
      throw new DOMException('Suche vor Start abgebrochen.', 'AbortError');
    }

    const cleanQuery = sanitizeSearchQueryText(request.query);
    if (cleanQuery.length < 2) {
      throw new Error('Suchanfrage muss mindestens 2 gültige Zeichen enthalten.');
    }

    const language: SearchLanguage = request.language === 'en' ? 'en' : 'de';
    const maxResults = clampMaxResults(request.maxResults ?? 6, 6, 20);
    if (maxResults === 0) {
      return {
        query: cleanQuery,
        language,
        hits: [],
        partialFailure: false,
        allProvidersFailed: false,
        providersQueried: [],
        providersSucceeded: [],
        errors: [],
        retrievedAt: new Date().toISOString(),
      };
    }

    const candidates = this.registry.getAvailable(language);
    const selectedProviders =
      Array.isArray(request.providerIds) && request.providerIds.length > 0
        ? candidates.filter((p) => request.providerIds!.includes(p.providerId))
        : candidates;

    if (selectedProviders.length === 0) {
      throw new CompositeSearchAllFailedError(
        `Keine verfügbaren Suchadapter für Sprache "${language}".`,
        [],
        [
          {
            providerId: 'registry',
            reason: 'unavailable',
            message: `Kein aktiver Suchadapter für Sprache "${language}" registriert.`,
            durationMs: 0,
          },
        ]
      );
    }

    const perProviderLimit = Math.max(1, Math.min(10, maxResults));
    const providersQueried = selectedProviders.map((p) => p.providerId);

    const settled = await Promise.allSettled(
      selectedProviders.map((provider) =>
        this.runSingleProvider(provider, {
          query: cleanQuery,
          domain: request.domain,
          language,
          maxResults: perProviderLimit,
          callerSignal: request.signal,
        })
      )
    );

    if (request.signal?.aborted) {
      throw new DOMException('Suche durch AbortSignal abgebrochen.', 'AbortError');
    }

    const errors: SearchProviderErrorRecord[] = [];
    const providerBuckets: SearchHit[][] = [];
    const providersSucceeded: string[] = [];

    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i];
      if (outcome.status === 'fulfilled') {
        const res = outcome.value;
        if (res.ok) {
          providersSucceeded.push(res.providerId);
          providerBuckets.push(res.hits);
        } else if (res.error) {
          errors.push(res.error);
        }
      } else {
        const providerId = providersQueried[i] || 'unknown';
        const record = classifyProviderFailure(providerId, outcome.reason, false, 0);
        errors.push(record);
        this.logger(record.message, record);
      }
    }

    if (providersSucceeded.length === 0) {
      throw new CompositeSearchAllFailedError(
        `Alle ${providersQueried.length} Suchadapter sind fehlgeschlagen oder abgelaufen.`,
        providersQueried,
        errors
      );
    }

    const mergedHits = this.mergeAndDeduplicateHits(providerBuckets, maxResults);

    return {
      query: cleanQuery,
      language,
      hits: mergedHits,
      partialFailure: errors.length > 0,
      allProvidersFailed: false,
      providersQueried,
      providersSucceeded,
      errors,
      retrievedAt: new Date().toISOString(),
    };
  }

  private async runSingleProvider(
    provider: ISearchProvider,
    params: {
      query: string;
      domain?: SearchQuery['domain'];
      language: SearchLanguage;
      maxResults: number;
      callerSignal?: AbortSignal;
    }
  ): Promise<ProviderAttemptOutcome> {
    const startedAt = Date.now();
    const adapterController = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => {
      adapterController.abort(params.callerSignal?.reason);
    };
    if (params.callerSignal) {
      if (params.callerSignal.aborted) {
        adapterController.abort(params.callerSignal.reason);
      } else {
        params.callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        adapterController.abort(new DOMException('Adapter timeout', 'TimeoutError'));
        reject(new DOMException(`Timeout nach ${this.perProviderTimeoutMs} ms`, 'TimeoutError'));
      }, this.perProviderTimeoutMs);
    });

    const callerAbortPromise = params.callerSignal
      ? new Promise<never>((_resolve, reject) => {
          if (params.callerSignal!.aborted) {
            reject(new DOMException('Suche abgebrochen.', 'AbortError'));
            return;
          }
          params.callerSignal!.addEventListener(
            'abort',
            () => reject(new DOMException('Suche abgebrochen.', 'AbortError')),
            { once: true }
          );
        })
      : null;

    try {
      const searchPromise = provider.search({
        query: params.query,
        ...(params.domain ? { domain: params.domain } : {}),
        language: params.language,
        maxResults: params.maxResults,
        signal: adapterController.signal,
      });

      const racers: Array<Promise<SearchHit[]>> = [searchPromise, timeoutPromise];
      if (callerAbortPromise) racers.push(callerAbortPromise);

      const rawHits = await Promise.race(racers);
      const validHits: SearchHit[] = [];
      if (Array.isArray(rawHits)) {
        for (const item of rawHits) {
          const normalized = normalizeSearchHit({
            ...item,
            providerId: item?.providerId || provider.providerId,
          });
          if (normalized) {
            validHits.push(normalized);
          }
        }
      }

      return {
        providerId: provider.providerId,
        ok: true,
        hits: validHits,
      };
    } catch (err) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const record = classifyProviderFailure(provider.providerId, err, timedOut, durationMs);
      if (record.reason !== 'aborted') {
        this.logger(record.message, record);
      }
      return {
        providerId: provider.providerId,
        ok: false,
        hits: [],
        error: record,
      };
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
      if (params.callerSignal) {
        params.callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  /**
   * Interleaved die Treffer verschiedener Adapter (Round-Robin), dedupliziert anhand
   * kanonischer URLs (mit Vorrang für https://) und begrenzt auf maxResults.
   */
  private mergeAndDeduplicateHits(buckets: SearchHit[][], maxResults: number): SearchHit[] {
    const dedupMap = new Map<string, SearchHit>();
    const maxBucketLen = buckets.reduce((max, b) => Math.max(max, b.length), 0);

    for (let idx = 0; idx < maxBucketLen; idx += 1) {
      for (const bucket of buckets) {
        const hit = bucket[idx];
        if (!hit) continue;
        const key = canonicalizeSearchUrlKey(hit.url);
        if (!key) continue;

        const existing = dedupMap.get(key);
        if (!existing) {
          dedupMap.set(key, hit);
        } else {
          // Prefer HTTPS URL or longer informative snippet without dropping provenance
          const existingIsHttpOnly = existing.url.startsWith('http://');
          const hitIsHttps = hit.url.startsWith('https://');
          if (existingIsHttpOnly && hitIsHttps) {
            dedupMap.set(key, hit);
          }
        }

        if (dedupMap.size >= maxResults) {
          return Array.from(dedupMap.values()).slice(0, maxResults);
        }
      }
    }

    return Array.from(dedupMap.values()).slice(0, maxResults);
  }
}
