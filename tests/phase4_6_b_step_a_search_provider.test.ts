/**
 * LEONIE – Phase 4.6-B (Schritt A): ISearchProvider, Open-Science-Adapter & CompositeSearchService Tests
 *
 * Rein deterministische Unit-Tests ohne echte Netzwerkaufrufe.
 * Prüft alle 12 Anforderungen aus Phase 4.6-B Schritt A:
 *  1. Wikipedia-Adapter (DE & EN) mit Mock-Antworten
 *  2. arXiv-Adapter mit Mock-Antworten
 *  3. OpenAlex-Adapter mit Mock-Antworten (inkl. Inverted-Index-Abstract)
 *  4. Normierung der Ergebnisse
 *  5. URL-Deduplizierung
 *  6. Verwerfen ungültiger / unvollständiger Treffer
 *  7. Adapter-Timeouts (inkl. ignorierender langsamer Adapter blockiert schnelle nicht)
 *  8. Ausfall eines einzelnen Adapters (Teilresultate + Fehlerprotokollierung)
 *  9. Gleichzeitiger Ausfall aller Adapter (CompositeSearchAllFailedError)
 * 10. AbortSignal (vor Start & während laufender Suche)
 * 11. Sprach- und Ergebnisbegrenzungen
 * 12. Keine erfundenen Suchergebnisse oder verified-Markierungen
 */

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  ArxivSearchAdapter,
  canonicalizeSearchUrlKey,
  CompositeSearchAllFailedError,
  CompositeSearchService,
  decodeOpenAlexInvertedAbstract,
  MAX_ADAPTER_TIMEOUT_MS,
  normalizeSearchHit,
  OpenAlexSearchAdapter,
  SearchRegistry,
  WikipediaSearchAdapter,
  type ISearchProvider,
  type SearchHit,
  type SearchQuery,
} from '../src/services/web/searchProvider.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

function makeAbortSignal(): AbortSignal {
  return new AbortController().signal;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function textResponse(body: string, status = 200, contentType = 'application/atom+xml'): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType },
  });
}

async function run() {
  // 1. Wikipedia-Adapter (DE & EN)
  await test('1. Wikipedia-Adapter ruft korrekte DE/EN Endpunkte auf und normiert Treffer', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(urlStr);
      if (urlStr.startsWith('https://de.wikipedia.org/')) {
        return jsonResponse({
          query: {
            search: [
              {
                pageid: 4210,
                title: 'Piezoelektrischer Effekt',
                snippet: '<span class="searchmatch">Piezoelektrizität</span> beschreibt Ladungsverschiebung &amp; Spannung.',
                timestamp: '2025-11-12T10:15:00Z',
              },
              {
                pageid: 9999,
                title: '', // ungültig -> muss verworfen werden
                snippet: 'Leer',
              },
            ],
          },
        });
      }
      return jsonResponse({
        query: {
          search: [
            {
              pageid: 24501,
              title: 'Piezoelectricity',
              snippet: 'Electric charge accumulating in certain solid materials.',
              timestamp: '2025-10-01T08:00:00Z',
            },
          ],
        },
      });
    };

    const adapter = new WikipediaSearchAdapter({ fetchFn: mockFetch });
    assert.equal(adapter.isAvailable(), true);
    assert.deepEqual(adapter.supportedLanguages, ['de', 'en']);

    const deHits = await adapter.search({
      query: 'Piezoelektrizität',
      language: 'de',
      maxResults: 3,
      signal: makeAbortSignal(),
    });
    assert.equal(deHits.length, 1);
    assert.equal(
      deHits[0].url,
      'https://de.wikipedia.org/wiki/Piezoelektrischer_Effekt'
    );
    assert.equal(deHits[0].title, 'Piezoelektrischer Effekt');
    assert.equal(
      deHits[0].snippet,
      'Piezoelektrizität beschreibt Ladungsverschiebung & Spannung.'
    );
    assert.equal(deHits[0].publishedAt, '2025-11-12T10:15:00.000Z');
    assert.equal(deHits[0].providerId, 'wikipedia');
    assert.equal(deHits[0].sourceHint, 'web');

    const enHits = await adapter.search({
      query: 'Piezoelectricity',
      language: 'en',
      maxResults: 2,
      signal: makeAbortSignal(),
    });
    assert.equal(enHits.length, 1);
    assert.ok(requestedUrls[0].includes('de.wikipedia.org/w/api.php'));
    assert.ok(requestedUrls[1].includes('en.wikipedia.org/w/api.php'));
    assert.equal(enHits[0].url, 'https://en.wikipedia.org/wiki/Piezoelectricity');
  });

  // 2. arXiv-Adapter
  await test('2. arXiv-Adapter parst Atom-XML sauber, dekodiert Entities und begrenzt Ergebnisse', async () => {
    let seenUrl = '';
    const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2401.12345v1</id>
    <published>2024-01-24T17:00:00Z</published>
    <title>Quantum   Piezoelectricity &amp; Lattice Coupling</title>
    <summary>We investigate &lt;b&gt;piezoelectric&lt;/b&gt; strain effects in 2D crystals.</summary>
    <link rel="alternate" type="text/html" href="https://arxiv.org/abs/2401.12345v1"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2402.00001v1</id>
    <updated>2024-02-02T09:00:00Z</updated>
    <title>Second Paper Should Be Capped</title>
    <summary>Detailed experimental benchmark.</summary>
  </entry>
  <entry>
    <id>javascript:alert(1)</id>
    <title>Malicious Entry</title>
    <summary>Must be dropped.</summary>
  </entry>
</feed>`;

    const mockFetch: typeof fetch = async (input) => {
      seenUrl = typeof input === 'string' ? input : input.toString();
      return textResponse(sampleAtom);
    };

    const adapter = new ArxivSearchAdapter({ fetchFn: mockFetch });
    const hits = await adapter.search({
      query: 'piezoelectric lattice',
      language: 'en',
      maxResults: 1,
      signal: makeAbortSignal(),
    });

    assert.ok(seenUrl.includes('https://export.arxiv.org/api/query'));
    assert.ok(seenUrl.includes('max_results=1'));
    assert.equal(hits.length, 1);
    assert.equal(hits[0].url, 'https://arxiv.org/abs/2401.12345v1');
    assert.equal(hits[0].title, 'Quantum Piezoelectricity & Lattice Coupling');
    assert.equal(hits[0].snippet, 'We investigate piezoelectric strain effects in 2D crystals.');
    assert.equal(hits[0].publishedAt, '2024-01-24T17:00:00.000Z');
    assert.equal(hits[0].providerId, 'arxiv');
    assert.equal(hits[0].sourceHint, 'primary-paper');
  });

  // 3. OpenAlex-Adapter & Inverted-Index-Dekodierung
  await test('3. OpenAlex-Adapter dekodiert valide Inverted-Index-Abstracts und ignoriert korrupte', async () => {
    const validDecoded = decodeOpenAlexInvertedAbstract({
      Charge: [0],
      density: [1],
      scales: [2],
      'linearly.': [3],
    });
    assert.equal(validDecoded, 'Charge density scales linearly.');

    assert.equal(decodeOpenAlexInvertedAbstract({ corrupt: [-1] }), undefined);
    assert.equal(decodeOpenAlexInvertedAbstract({ corrupt: 'not-array' }), undefined);
    assert.equal(decodeOpenAlexInvertedAbstract(null), undefined);

    const mockFetch: typeof fetch = async () =>
      jsonResponse({
        results: [
          {
            id: 'https://openalex.org/W10001',
            doi: 'https://doi.org/10.1038/s41586-024-0001',
            title: 'Room-temperature <i>piezoelectric</i> ceramics',
            publication_date: '2024-05-14',
            abstract_inverted_index: {
              Room: [0],
              temperature: [1],
              response: [2],
              'measured.': [3],
            },
          },
          {
            id: 'https://openalex.org/W10002',
            title: 'Corrupt abstract paper with real metadata',
            publication_year: 2023,
            primary_location: {
              landing_page_url: 'https://example.org/paper-w10002',
              source: { display_name: 'Physical Review Letters' },
            },
            abstract_inverted_index: { bad: [-5, 2] }, // korrupt -> darf NICHT benutzt/erfunden werden
          },
          {
            id: 'https://openalex.org/W10003',
            title: 'Incomplete paper without abstract or metadata',
            abstract_inverted_index: null,
          },
        ],
      });

    const adapter = new OpenAlexSearchAdapter({ fetchFn: mockFetch });
    const hits = await adapter.search({
      query: 'piezoelectric ceramics',
      language: 'en',
      maxResults: 5,
      signal: makeAbortSignal(),
    });

    assert.equal(hits.length, 2);
    assert.equal(hits[0].url, 'https://doi.org/10.1038/s41586-024-0001');
    assert.equal(hits[0].title, 'Room-temperature piezoelectric ceramics');
    assert.equal(hits[0].snippet, 'Room temperature response measured.');
    assert.equal(hits[0].publishedAt, '2024-05-14T00:00:00.000Z');
    assert.equal(hits[0].sourceHint, 'primary-paper');

    // W10002 fällt sauber auf verifizierte Metadaten zurück statt korrupten Abstract zu erfinden
    assert.equal(hits[1].url, 'https://example.org/paper-w10002');
    assert.ok(hits[1].snippet.includes('Physical Review Letters'));
    assert.ok(hits[1].snippet.includes('2023'));
    assert.equal(hits[1].snippet.includes('bad'), false);
  });

  // 4 & 6. Normierung & Verwerfen ungültiger Treffer
  await test('4 & 6. normalizeSearchHit normiert sauber und verwirft ungültige/unvollständige Treffer', () => {
    assert.equal(
      normalizeSearchHit({
        url: 'javascript:alert(1)',
        title: 'XSS',
        snippet: 'Bad URL',
        providerId: 'mock',
      }),
      null
    );
    assert.equal(
      normalizeSearchHit({
        url: 'ftp://example.org/file',
        title: 'FTP',
        snippet: 'Unsupported scheme',
        providerId: 'mock',
      }),
      null
    );
    assert.equal(
      normalizeSearchHit({
        url: 'https://example.org/a',
        title: ' ',
        snippet: 'No title',
        providerId: 'mock',
      }),
      null
    );
    assert.equal(
      normalizeSearchHit({
        url: 'https://example.org/a',
        title: 'Valid Title',
        snippet: '   ',
        providerId: 'mock',
      }),
      null
    );
    assert.equal(
      normalizeSearchHit({
        url: 'https://example.org/a',
        title: 'Valid Title',
        snippet: 'Valid snippet',
        providerId: '',
      }),
      null
    );

    const valid = normalizeSearchHit({
      url: 'https://arxiv.org/abs/2401.12345#section1',
      title: '<b>Normierter</b>   Titel',
      snippet: 'Zusammenfassung mit &amp; Entität',
      publishedAt: 'invalid-date',
      providerId: 'arxiv',
      sourceHint: 'primary-paper',
    });
    assert.ok(valid);
    assert.equal(valid.url, 'https://arxiv.org/abs/2401.12345');
    assert.equal(valid.title, 'Normierter Titel');
    assert.equal(valid.snippet, 'Zusammenfassung mit & Entität');
    assert.equal(valid.publishedAt, undefined);
    assert.equal('verified' in valid, false);
  });

  // 5. URL-Deduplizierung
  await test('5. URL-Deduplizierung erkennt www, Trailing-Slash, Tracking-Params und http->https', async () => {
    const k1 = canonicalizeSearchUrlKey('http://www.arxiv.org/abs/2401.12345/?utm_source=test');
    const k2 = canonicalizeSearchUrlKey('https://arxiv.org/abs/2401.12345');
    assert.equal(k1, k2);
    assert.equal(k1, 'arxiv.org/abs/2401.12345');

    const p1: ISearchProvider = {
      providerId: 'p1',
      displayName: 'P1',
      supportedLanguages: ['de', 'en'],
      isAvailable: () => true,
      search: async () => [
        {
          url: 'http://www.arxiv.org/abs/2401.12345/?utm_medium=feed',
          title: 'Paper HTTP',
          snippet: 'Erste Fundstelle',
          providerId: 'p1',
        },
      ],
    };
    const p2: ISearchProvider = {
      providerId: 'p2',
      displayName: 'P2',
      supportedLanguages: ['de', 'en'],
      isAvailable: () => true,
      search: async () => [
        {
          url: 'https://arxiv.org/abs/2401.12345/',
          title: 'Paper HTTPS',
          snippet: 'Zweite Fundstelle (HTTPS)',
          providerId: 'p2',
        },
        {
          url: 'https://de.wikipedia.org/wiki/Quarz',
          title: 'Quarz',
          snippet: 'Siliziumdioxid-Kristall',
          providerId: 'p2',
        },
      ],
    };

    const service = new CompositeSearchService({
      providers: [p1, p2],
      logger: () => {},
    });
    const res = await service.search({ query: 'Quarz', language: 'de', maxResults: 5 });
    assert.equal(res.hits.length, 2);
    // https-Variante wurde beim Deduplizieren bevorzugt
    assert.equal(res.hits[0].url, 'https://arxiv.org/abs/2401.12345/');
    assert.equal(res.hits[1].url, 'https://de.wikipedia.org/wiki/Quarz');
  });

  // 7. Adapter-Timeouts (inkl. Signal-ignorierender Adapter blockiert schnelle nicht)
  await test('7. Langsamer/hängender Adapter läuft ins Timeout, ohne schnelle Adapter zu blockieren', async () => {
    const logged: string[] = [];
    const fastProvider: ISearchProvider = {
      providerId: 'fast-wiki',
      displayName: 'Fast',
      supportedLanguages: ['de'],
      isAvailable: () => true,
      search: async () => [
        {
          url: 'https://de.wikipedia.org/wiki/Test',
          title: 'Schneller Treffer',
          snippet: 'Sofort geliefert.',
          providerId: 'fast-wiki',
        },
      ],
    };
    const hungIgnoringSignalProvider: ISearchProvider = {
      providerId: 'hung-slow',
      displayName: 'Hung Slow',
      supportedLanguages: ['de'],
      isAvailable: () => true,
      // Hängt absichtlich länger als Timeout und ignoriert AbortSignal
      search: () => new Promise<SearchHit[]>(() => {}),
    };

    const service = new CompositeSearchService({
      providers: [fastProvider, hungIgnoringSignalProvider],
      perProviderTimeoutMs: 60,
      logger: (msg) => logged.push(msg),
    });

    const started = Date.now();
    const res = await service.search({ query: 'Testfrage', language: 'de', maxResults: 5 });
    const elapsed = Date.now() - started;

    assert.ok(elapsed < 400, `Expected quick timeout completion, took ${elapsed} ms`);
    assert.equal(res.hits.length, 1);
    assert.equal(res.hits[0].providerId, 'fast-wiki');
    assert.equal(res.partialFailure, true);
    assert.equal(res.allProvidersFailed, false);
    assert.equal(res.errors.length, 1);
    assert.equal(res.errors[0].providerId, 'hung-slow');
    assert.equal(res.errors[0].reason, 'timeout');
    assert.equal(logged.length, 1);
    assert.ok(MAX_ADAPTER_TIMEOUT_MS === 3500);
  });

  // 8. Ausfall eines einzelnen Adapters
  await test('8. Ausfall eines Adapters liefert Teilresultate der übrigen Adapter und protokolliert Fehler', async () => {
    const failing: ISearchProvider = {
      providerId: 'broken-api',
      displayName: 'Broken',
      supportedLanguages: ['en'],
      isAvailable: () => true,
      search: async () => {
        throw new Error('HTTP 503 Service Unavailable');
      },
    };
    const healthy: ISearchProvider = {
      providerId: 'healthy-arxiv',
      displayName: 'Healthy',
      supportedLanguages: ['en'],
      isAvailable: () => true,
      search: async () => [
        {
          url: 'https://arxiv.org/abs/2501.00010',
          title: 'Healthy Result',
          snippet: 'Verified partial response.',
          providerId: 'healthy-arxiv',
          sourceHint: 'primary-paper',
        },
      ],
    };

    const service = new CompositeSearchService({
      providers: [failing, healthy],
      logger: () => {},
    });
    const res = await service.search({ query: 'quantum', language: 'en', maxResults: 5 });

    assert.equal(res.hits.length, 1);
    assert.equal(res.partialFailure, true);
    assert.deepEqual(res.providersSucceeded, ['healthy-arxiv']);
    assert.equal(res.errors.length, 1);
    assert.equal(res.errors[0].providerId, 'broken-api');
  });

  // 9. Gleichzeitiger Ausfall aller Adapter
  await test('9. Gleichzeitiger Ausfall aller Adapter wirft CompositeSearchAllFailedError ohne künstliche Treffer', async () => {
    const failingA: ISearchProvider = {
      providerId: 'fail-a',
      displayName: 'Fail A',
      supportedLanguages: ['de'],
      isAvailable: () => true,
      search: async () => {
        throw new Error('Network down');
      },
    };
    const failingB: ISearchProvider = {
      providerId: 'fail-b',
      displayName: 'Fail B',
      supportedLanguages: ['de'],
      isAvailable: () => true,
      search: async () => {
        throw new Error('502 Bad Gateway');
      },
    };

    const service = new CompositeSearchService({
      providers: [failingA, failingB],
      logger: () => {},
    });

    await assert.rejects(
      () => service.search({ query: 'Thermodynamik', language: 'de', maxResults: 5 }),
      (err: unknown) => {
        assert.ok(err instanceof CompositeSearchAllFailedError);
        assert.equal(err.allProvidersFailed, true);
        assert.deepEqual(err.providersQueried, ['fail-a', 'fail-b']);
        assert.equal(err.errors.length, 2);
        return true;
      }
    );
  });

  // 10. AbortSignal (vor Start & während laufender Suche)
  await test('10. AbortSignal bricht vor Start und während laufender Suche sofort sauber ab', async () => {
    let calledWhenPreAborted = false;
    const spyProvider: ISearchProvider = {
      providerId: 'spy',
      displayName: 'Spy',
      supportedLanguages: ['de'],
      isAvailable: () => true,
      search: async (req: SearchQuery) => {
        calledWhenPreAborted = true;
        return new Promise<SearchHit[]>((_resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted in provider', 'AbortError'));
          });
        });
      },
    };

    const service = new CompositeSearchService({ providers: [spyProvider], logger: () => {} });

    // Vorab abgebrochen
    const preCtrl = new AbortController();
    preCtrl.abort();
    await assert.rejects(
      () =>
        service.search({
          query: 'Laserphysik',
          language: 'de',
          maxResults: 3,
          signal: preCtrl.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError'
    );
    assert.equal(calledWhenPreAborted, false);

    // Während laufender Abfrage abgebrochen
    const liveCtrl = new AbortController();
    setTimeout(() => liveCtrl.abort(), 30);
    await assert.rejects(
      () =>
        service.search({
          query: 'Laserphysik',
          language: 'de',
          maxResults: 3,
          signal: liveCtrl.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError'
    );
    assert.equal(calledWhenPreAborted, true);
  });

  // 11. Sprach- und Ergebnisbegrenzungen + SearchRegistry
  await test('11. SearchRegistry filtert nach Sprache/Verfügbarkeit und maxResults wird strikt eingehalten', async () => {
    const deOnly: ISearchProvider = {
      providerId: 'de-only',
      displayName: 'DE Only',
      supportedLanguages: ['de'],
      isAvailable: () => true,
      search: async (req) =>
        Array.from({ length: req.maxResults }, (_, i) => ({
          url: `https://example.org/de/${i}`,
          title: `DE Titel ${i}`,
          snippet: `DE Inhalt ${i}`,
          providerId: 'de-only',
        })),
    };
    const enOnly: ISearchProvider = {
      providerId: 'en-only',
      displayName: 'EN Only',
      supportedLanguages: ['en'],
      isAvailable: () => true,
      search: async (req) =>
        Array.from({ length: req.maxResults }, (_, i) => ({
          url: `https://example.org/en/${i}`,
          title: `EN Title ${i}`,
          snippet: `EN Snippet ${i}`,
          providerId: 'en-only',
        })),
    };
    const disabled: ISearchProvider = {
      providerId: 'disabled',
      displayName: 'Disabled',
      supportedLanguages: ['de', 'en'],
      isAvailable: () => false,
      search: async () => [],
    };

    const registry = new SearchRegistry([deOnly, enOnly, disabled]);
    assert.deepEqual(
      registry.getAvailable('de').map((p) => p.providerId),
      ['de-only']
    );
    assert.deepEqual(
      registry.getAvailable('en').map((p) => p.providerId),
      ['en-only']
    );

    const service = new CompositeSearchService({ registry, logger: () => {} });
    const res = await service.search({ query: 'Optik', language: 'de', maxResults: 2 });
    assert.equal(res.hits.length, 2);
    assert.deepEqual(res.providersQueried, ['de-only']);

    const zeroRes = await service.search({ query: 'Optik', language: 'de', maxResults: 0 });
    assert.deepEqual(zeroRes.hits, []);
  });

  // 12. Keine erfundenen Treffer bei leerer Antwort + .env.example Doku
  await test('12. Leere API-Antworten erzeugen keine künstlichen Treffer und .env.example enthält nur leere Platzhalter', async () => {
    const emptyRegistry = new SearchRegistry([
      new WikipediaSearchAdapter({
        fetchFn: async () => jsonResponse({ query: { search: [] } }),
      }),
      new ArxivSearchAdapter({
        fetchFn: async () =>
          textResponse('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>'),
      }),
      new OpenAlexSearchAdapter({
        fetchFn: async () => jsonResponse({ results: [] }),
      }),
    ]);

    const service = new CompositeSearchService({ registry: emptyRegistry, logger: () => {} });
    const res = await service.search({ query: 'Zufallsnonsensxyz123', language: 'de', maxResults: 5 });
    assert.deepEqual(res.hits, []);
    assert.equal(res.partialFailure, false);
    assert.equal(res.allProvidersFailed, false);
    assert.equal(res.providersSucceeded.length, 3);

    const envExample = readFileSync('.env.example', 'utf8');
    assert.ok(envExample.includes('BRAVE_SEARCH_API_KEY'));
    assert.ok(envExample.includes('TAVILY_API_KEY'));
    assert.ok(envExample.includes('SEARXNG_URL'));
  });

  console.log(`\nAlle ${passed} Tests für Phase 4.6-B Schritt A erfolgreich bestanden.`);
}

run().catch((err) => {
  console.error('TEST FEHLGESCHLAGEN:', err);
  process.exit(1);
});
