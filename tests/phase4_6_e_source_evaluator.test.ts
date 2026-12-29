/**
 * LEONIE – Phase 4.6-E (Schritt D): Quellenvalidierung, Deduplizierung & Ranking Tests
 *
 * Deterministische Tests aller Anforderungen aus Schritt D:
 * - offizielle Quelle vs. wissenschaftliche Primärquelle vs. Sekundärquelle vs. unbekannt
 * - Domain-Namen allein gewähren keine automatische Vertrauenswürdigkeit
 * - fehlende & widersprüchliche Metadaten, veraltetes Datum, fehlender Haupttext, Paywall/CAPTCHA
 * - unvollständige Extraktion
 * - Deduplizierung: identische URLs, Tracking-Parameter, Canonical-URLs, Spiegelungen (DOI / arXiv)
 * - strikte Trennung ähnlicher, aber eigenständiger wissenschaftlicher Publikationen
 * - thematisch relevante vs. irrelevante Quellen & kontextabhängiges Ranking (Behörde vs. Paper)
 * - fehlende Informationen ohne erfundene Ersatzwerte; keine verified-Markierung
 */

import { strict as assert } from 'node:assert';
import {
  deduplicateSources,
  detectQueryIntent,
  evaluateAndRankSources,
  type SourceEvaluationCandidate,
} from '../src/services/web/sourceEvaluator.ts';
import type { HtmlExtractionResult } from '../src/services/web/htmlExtractor.ts';
import type { SearchHit } from '../src/services/web/searchTypes.ts';
import type { WebFetchResult } from '../src/services/web/webFetcher.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const REF_NOW = '2026-12-29T12:00:00.000Z';

function makeCandidate(params: {
  url: string;
  title: string;
  snippet?: string;
  providerId?: string;
  sourceHint?: SearchHit['sourceHint'];
  publishedAt?: string;
  modifiedAt?: string;
  author?: string;
  canonicalUrl?: string;
  fetchStatus?: WebFetchResult['fetchStatus'];
  statusCode?: number | null;
  extStatus?: HtmlExtractionResult['status'];
  extractedText?: string;
  headings?: string[];
  jsonLdTypes?: string[];
  citationAuthor?: string;
  citationPublicationDate?: string;
  warnings?: string[];
  truncated?: boolean;
}): SourceEvaluationCandidate {
  const text = params.extractedText ?? '';
  return {
    searchHit: {
      url: params.url,
      title: params.title,
      snippet: params.snippet ?? text.slice(0, 140),
      ...(params.publishedAt ? { publishedAt: params.publishedAt } : {}),
      providerId: params.providerId ?? 'web',
      ...(params.sourceHint ? { sourceHint: params.sourceHint } : {}),
    },
    fetchResult: {
      requestedUrl: params.url,
      finalUrl: params.canonicalUrl ?? params.url,
      statusCode: params.statusCode !== undefined ? params.statusCode : 200,
      contentType: 'text/html',
      contentLength: text.length,
      body: text,
      fetchedAt: REF_NOW,
      redirectCount: 0,
      fetchStatus: params.fetchStatus ?? 'success',
    },
    extraction: {
      status: params.extStatus ?? (text.length >= 250 ? 'complete' : 'insufficient-content'),
      metadata: {
        title: params.title,
        description: params.snippet ?? 'Zusammenfassung',
        ...(params.author ? { author: params.author } : {}),
        ...(params.publishedAt ? { publishedAt: params.publishedAt } : {}),
        ...(params.modifiedAt ? { modifiedAt: params.modifiedAt } : {}),
        ...(params.canonicalUrl ? { canonicalUrl: params.canonicalUrl } : {}),
        ...(params.citationAuthor ? { citationAuthor: params.citationAuthor } : {}),
        ...(params.citationPublicationDate
          ? { citationPublicationDate: params.citationPublicationDate }
          : {}),
        jsonLdTypes: params.jsonLdTypes ?? [],
      },
      extractedText: text,
      headings: params.headings ?? ['Einleitung', 'Ergebnisse'],
      ...(params.author ? { author: params.author } : {}),
      ...(params.publishedAt ? { publishedAt: params.publishedAt } : {}),
      ...(params.canonicalUrl ? { canonicalUrl: params.canonicalUrl } : {}),
      originalTextLength: text.length,
      truncated: Boolean(params.truncated),
      extractionWarnings: params.warnings ?? [],
    },
  };
}

// 1. Klassifikation & Domain-Schutz (Domain allein macht unbekannte/leere Quelle nicht vertrauenswürdig)
test('1. Klassifiziert offizielle, primäre, sekundäre, Referenz- und unbekannte Quellen ehrlich ohne Domain-Blindvertrauen', () => {
  const official = makeCandidate({
    url: 'https://www.umweltbundesamt.de/feinstaub-grenzwerte-2025',
    title: 'Aktuelle Feinstaub-Grenzwerte und Richtlinien in Deutschland',
    author: 'Umweltbundesamt Fachgebiet II',
    publishedAt: '2026-02-10T00:00:00.000Z',
    extractedText:
      'Das Umweltbundesamt legt verbindliche Grenzwerte für Feinstaub PM10 und PM2,5 gemäß EU-Richtlinie fest. Die Grenzwerte schützen die menschliche Gesundheit und werden bundesweit überwacht. ' +
      'Ausführliche Messberichte dokumentieren die Jahresmittelwerte aller Messstationen in Deutschland. '.repeat(3),
  });

  const primary = makeCandidate({
    url: 'https://arxiv.org/abs/2501.09876',
    title: 'Quantum Piezoelectric Response in Layered Crystals',
    providerId: 'arxiv',
    sourceHint: 'primary-paper',
    author: 'Dr. L. Chen',
    publishedAt: '2025-09-01T00:00:00.000Z',
    jsonLdTypes: ['ScholarlyArticle'],
    extractedText:
      'We measure the piezoelectric tensor in layered crystals under cryogenic strain. Experimental measurements confirm theoretical predictions with doi: 10.1038/s41586-025-0011. ' +
      'Additional crystallographic verification data confirm the lattice symmetry breaking across temperature cycles. '.repeat(3),
  });

  const secondary = makeCandidate({
    url: 'https://wissenschaftsportal.example/artikel/feinstaub-messung',
    title: 'Wie Messstationen Feinstaub erfassen',
    author: 'Redaktion Technik',
    publishedAt: '2025-11-15T00:00:00.000Z',
    jsonLdTypes: ['NewsArticle'],
    extractedText:
      'Moderne Messstationen erfassen Feinstaub über optische Streulichtverfahren und gravimetrische Filterproben. Der Beitrag erklärt die Messmethodik verständlich. ' +
      'Regelmäßige Kalibrierungen sichern die Vergleichbarkeit der Messwerte zwischen Städten und ländlichen Gebieten. '.repeat(3),
  });

  // Renommierter Domainname allein ohne Text & Metadaten -> muss als unknown & unzureichend eingestuft werden!
  const bareRenownedDomain: SourceEvaluationCandidate = {
    searchHit: {
      url: 'https://www.nature.com/bare-without-details',
      title: 'Kurzlink',
      snippet: 'Kurz',
      providerId: 'web',
    },
  };

  const out = evaluateAndRankSources(
    [official, primary, secondary, bareRenownedDomain],
    { query: 'Feinstaub Grenzwerte Messung', referenceNowIso: REF_NOW }
  );

  const byUrl = new Map(out.rankedSources.map((s) => [s.url, s]));
  assert.equal(byUrl.get('https://www.umweltbundesamt.de/feinstaub-grenzwerte-2025')?.sourceClass, 'official');
  assert.equal(byUrl.get('https://arxiv.org/abs/2501.09876')?.sourceClass, 'primary');
  assert.equal(byUrl.get('https://wissenschaftsportal.example/artikel/feinstaub-messung')?.sourceClass, 'secondary');

  const bareEval = byUrl.get('https://www.nature.com/bare-without-details');
  assert.ok(bareEval);
  assert.equal(bareEval.sourceClass, 'unknown');
  assert.ok(bareEval.uncertaintyFlags.includes('unknown-source-type'));
  assert.ok(bareEval.uncertaintyFlags.includes('date-unknown'));
  assert.equal(bareEval.verifiedTruthClaimed, false);
});

// 2. Behördliche vs. wissenschaftliche Frage: Primärquelle gewinnt nicht pauschal immer
test('2. Kontextabhängiges Ranking: Behördliche Quelle schlägt Primärpaper bei aktueller Regelungsfrage', () => {
  assert.equal(detectQueryIntent('Welche gesetzliche Verordnung und Grenzwerte gelten aktuell beim Umweltbundesamt?'), 'regulatory-official');
  assert.equal(detectQueryIntent('Welcher physikalische Mechanismus erklärt Piezoelektrizität im Experiment?'), 'scientific-research');

  const officialAgency = makeCandidate({
    url: 'https://www.bfr.bund.de/verordnung/grenzwert-2026',
    title: 'Aktuelle Verordnung und gesetzliche Grenzwerte 2026',
    author: 'Bundesinstitut für Risikobewertung',
    publishedAt: '2026-06-01T00:00:00.000Z',
    extractedText:
      'Die aktuelle Verordnung legt verbindliche gesetzliche Grenzwerte für den Verbraucherschutz ab 2026 fest. Zuständige Behörden überwachen die Einhaltung der Norm. ' +
      'Unternehmen müssen die neuen Grenzwerte und Dokumentationspflichten nach der Richtlinie fristgerecht einhalten. '.repeat(3),
  });

  const academicPaper = makeCandidate({
    url: 'https://arxiv.org/abs/2201.00001',
    title: 'Thermodynamic modeling of trace compound limits',
    providerId: 'arxiv',
    sourceHint: 'primary-paper',
    author: 'Prof. H. Sato',
    publishedAt: '2022-01-10T00:00:00.000Z',
    extractedText:
      'A theoretical thermodynamic model examines trace concentrations and regulatory thresholds in industrial samples. ' +
      'Simulations explore sensitivity bounds across parameter regimes under laboratory conditions. '.repeat(3),
  });

  const regResult = evaluateAndRankSources(
    [academicPaper, officialAgency],
    {
      query: 'Welche gesetzliche Verordnung und Grenzwerte gelten 2026?',
      referenceNowIso: REF_NOW,
    }
  );

  assert.equal(regResult.queryIntent, 'regulatory-official');
  assert.equal(regResult.rankedSources[0].sourceClass, 'official');
  assert.ok(regResult.rankedSources[0].rankingReasons.some((r) => r.includes('Offizielle Stelle')));
});

// 3. Fehlende & widersprüchliche Metadaten, veraltetes Datum, fehlender Text, Paywall, CAPTCHA, unvollständige Extraktion
test('3. Unsicherheiten, veraltete Daten, fehlender Text, Paywall und CAPTCHA senken Score nachvollziehbar', () => {
  const healthy = makeCandidate({
    url: 'https://physik.example.org/supraleitung-2026',
    title: 'Supraleitung Grundlagen und aktuelle Messungen',
    author: 'Dr. M. Bauer',
    publishedAt: '2026-03-01T00:00:00.000Z',
    jsonLdTypes: ['ScholarlyArticle'],
    extractedText:
      'Supraleitung bezeichnet den verschwindenden elektrischen Widerstand unterhalb einer kritischen Sprungtemperatur. Aktuelle Experimente messen kritische Stromdichten und Magnetfeldgrenzen mit hoher Präzision. ' +
      'Die BCS-Theorie erklärt konventionelle Supraleiter über Cooper-Paare in Kristallgittern. '.repeat(3),
  });

  const conflictingAndOld = makeCandidate({
    url: 'https://archiv.example.org/supraleitung-alt',
    title: 'Supraleitung Übersicht 2015',
    publishedAt: '2015-05-01T00:00:00.000Z',
    warnings: ['Widersprüchliche Autoren-Metadaten: Meta="A" vs. JSON-LD="B".'],
    extractedText:
      'Ältere Übersicht über Supraleitung und klassische Messverfahren vor 2015. ' +
      'Grundlegende Eigenschaften werden historisch beschrieben. '.repeat(4),
  });

  const paywalled = makeCandidate({
    url: 'https://zeitung.example.org/supraleitung-plus',
    title: 'Exklusivbericht zur Supraleitung',
    publishedAt: '2026-10-01T00:00:00.000Z',
    extStatus: 'paywall',
    extractedText: 'Nur Teaser ohne Volltext.',
  });

  const captchaBlocked = makeCandidate({
    url: 'https://portal.example.org/captcha',
    title: 'Security Check',
    extStatus: 'captcha',
    extractedText: '',
  });

  const fetchFailed = makeCandidate({
    url: 'https://down.example.org/supraleitung',
    title: 'Supraleitung PDF',
    fetchStatus: 'unsupported-pdf',
    extStatus: 'unsupported-content',
    extractedText: '',
  });

  const res = evaluateAndRankSources(
    [paywalled, captchaBlocked, fetchFailed, conflictingAndOld, healthy],
    {
      query: 'Aktuelle Messungen zur Supraleitung 2026',
      referenceNowIso: REF_NOW,
    }
  );

  assert.equal(res.rankedSources[0].url, 'https://physik.example.org/supraleitung-2026');

  const oldEval = res.rankedSources.find((s) => s.url?.includes('supraleitung-alt'))!;
  assert.ok(oldEval.uncertaintyFlags.includes('conflicting-metadata'));
  assert.ok(oldEval.uncertaintyFlags.includes('outdated-for-topic'));
  assert.ok(oldEval.uncertaintyFlags.includes('author-unknown'));
  assert.equal(oldEval.author, undefined);

  const payEval = res.rankedSources.find((s) => s.url?.includes('plus'))!;
  assert.ok(payEval.uncertaintyFlags.includes('paywall-or-captcha'));
  assert.ok(payEval.overallScore <= 22);

  const capEval = res.rankedSources.find((s) => s.url?.includes('captcha'))!;
  assert.ok(capEval.uncertaintyFlags.includes('paywall-or-captcha'));
  assert.ok(capEval.overallScore <= 22);

  const failEval = res.rankedSources.find((s) => s.url?.includes('down.example.org'))!;
  assert.ok(failEval.uncertaintyFlags.includes('fetch-failed'));
  assert.ok(failEval.overallScore <= 22);
});

// 4. Deduplizierung: identische URLs, Tracking-Parameter, Canonical-URLs, Spiegelungen (DOI / arXiv)
test('4. Deduplizierung erkennt identische URLs, Tracking-Params, Canonical-URLs sowie DOI/arXiv-Spiegelungen', () => {
  const baseText =
    'Experimental characterization of gallium nitride piezoelectric resonators under thermal stress. Results match finite element predictions. '.repeat(3);

  const canonical = makeCandidate({
    url: 'https://arxiv.org/abs/2504.01234',
    canonicalUrl: 'https://arxiv.org/abs/2504.01234',
    title: 'Experimental Characterization of GaN Piezoelectric Resonators',
    providerId: 'arxiv',
    author: 'Dr. R. Hoffmann',
    publishedAt: '2025-04-05T00:00:00.000Z',
    extractedText: baseText,
  });

  const trackingDup = makeCandidate({
    url: 'https://www.arxiv.org/abs/2504.01234/?utm_source=newsletter&fbclid=123',
    title: 'Experimental Characterization of GaN Piezoelectric Resonators',
    providerId: 'web',
    extractedText: 'Kürzerer Snippet-Treffer.',
  });

  const openAlexMirror = makeCandidate({
    url: 'https://doi.org/10.48550/arXiv.2504.01234',
    title: 'Experimental Characterization of GaN Piezoelectric Resonators',
    providerId: 'openalex',
    author: 'R. Hoffmann',
    publishedAt: '2025-04-05T00:00:00.000Z',
    extractedText: baseText,
  });

  const ranked = evaluateAndRankSources(
    [trackingDup, canonical, openAlexMirror],
    { query: 'GaN piezoelectric resonators', referenceNowIso: REF_NOW }
  );

  assert.equal(ranked.rankedSources.length, 1);
  assert.equal(ranked.duplicatesRemoved.length, 2);
  assert.equal(ranked.rankedSources[0].alternateLocations.length, 2);

  const relations = new Set(ranked.duplicatesRemoved.map((d) => d.relation));
  assert.ok(relations.has('identical'));
  assert.ok(relations.has('mirror'));
});

// 5. Ähnliche, aber eigenständige wissenschaftliche Veröffentlichungen dürfen NICHT zusammengeführt werden
test('5. Ähnliche aber eigenständige wissenschaftliche Artikel bleiben strikt getrennt', () => {
  const paperA = makeCandidate({
    url: 'https://doi.org/10.1000/ultrasound-2024',
    title: 'Piezoelectric Barium Titanate Ceramics for Ultrasound Sensors',
    providerId: 'openalex',
    author: 'Dr. K. Tan',
    publishedAt: '2024-03-01T00:00:00.000Z',
    extractedText:
      'High-frequency medical ultrasound transducers rely on lead-free barium titanate piezoelectric ceramics. Measurements span 20 MHz to 60 MHz acoustic beams. '.repeat(3),
  });

  const paperB = makeCandidate({
    url: 'https://doi.org/10.1000/actuators-2025',
    title: 'Piezoelectric Barium Titanate Ceramics for Precision Actuators',
    providerId: 'openalex',
    author: 'Prof. S. Weber',
    publishedAt: '2025-02-01T00:00:00.000Z',
    extractedText:
      'Micro-scale optical positioning actuators utilize multilayer barium titanate ceramic stacks for nanometer stroke stability under vacuum conditions. '.repeat(3),
  });

  const res = evaluateAndRankSources([paperA, paperB], {
    query: 'Piezoelectric ceramics sensors actuators',
    referenceNowIso: REF_NOW,
  });

  assert.equal(res.rankedSources.length, 2, 'Eigenständige Paper dürfen nicht dedupliziert werden');
  assert.equal(res.duplicatesRemoved.length, 0);
  assert.ok(res.similarButDistinctPairs.length >= 1);
});

// 6. Thematisch relevante vs. irrelevante Quelle & keine erfundenen Werte
test('6. Irrelevante Quellen werden unterhalb relevanter Quellen sortiert; fehlende Werte bleiben undefined', () => {
  const relevant = makeCandidate({
    url: 'https://de.wikipedia.org/wiki/Kernfusion',
    title: 'Kernfusion',
    providerId: 'wikipedia',
    sourceHint: 'web',
    extractedText:
      'Bei der Kernfusion verschmelzen leichte Atomkerne wie Deuterium und Tritium zu einem schwereren Kern wie Helium. Dabei werden enorme Energiemengen nach E = mc² freigesetzt. ' +
      'Im Sonneninneren läuft überwiegend die Proton-Proton-Reaktion ab, während technische Reaktoren meist das Deuterium-Tritium-Plasma im Magnetfeld einschließen. '.repeat(2),
  });

  const offTopicPrimary = makeCandidate({
    url: 'https://arxiv.org/abs/2601.00099',
    title: 'Deep Learning for Marine Plankton Classification',
    providerId: 'arxiv',
    sourceHint: 'primary-paper',
    author: 'Dr. T. Rossi',
    publishedAt: '2026-01-15T00:00:00.000Z',
    extractedText:
      'Convolutional neural networks classify microscopic oceanic plankton species from underwater holographic imagery with high accuracy. ' +
      'Training datasets cover forty distinct marine taxa sampled across coastal stations. '.repeat(3),
  });

  const res = evaluateAndRankSources([offTopicPrimary, relevant], {
    query: 'Wie funktioniert Kernfusion mit Deuterium und Tritium?',
    referenceNowIso: REF_NOW,
  });

  assert.equal(res.rankedSources[0].url, 'https://de.wikipedia.org/wiki/Kernfusion');
  assert.ok(res.rankedSources[1].uncertaintyFlags.includes('low-relevance'));
  assert.equal(res.rankedSources[0].author, undefined);
  assert.equal(res.rankedSources[0].publishedAt, undefined);
  assert.ok(res.rankedSources[0].uncertaintyFlags.includes('date-unknown'));
  assert.ok(res.rankedSources[0].uncertaintyFlags.includes('author-unknown'));
  assert.ok(res.rankedSources[0].rankingReasons.length >= 2);
  void deduplicateSources;
});

console.log(`\nAlle ${passed} Tests für Phase 4.6-E Schritt D (Quellenbewertung & Ranking) erfolgreich bestanden.`);
