/**
 * LEONIE – Phase 4.4-A: Knowledge Integration & Revision Protection Tests
 *
 * Tests the productive functions directly:
 * - isVerifiableSource
 * - normalizeCategoryStatus
 * - promoteToVerifiedGate
 * - upsertKnowledgeEntry
 * - sanitizeKnowledgeEntry
 * - integrateLearnedKnowledge
 *
 * Verifies:
 * 1. Empty source cannot become verified.
 * 2. Placeholder source ("Ohne Quellenangabe (vorläufig)") cannot become verified.
 * 3. model-only / "Reines Modellwissen" without backed source cannot become verified.
 * 4. Sources[] and grounding metadata (groundingStatus, insufficientGrounding, retrievedAt) are preserved.
 * 5. Contradictions/conflicts (payload conflicts[], claim conflicts, and entry-vs-entry reversals/negations) are detected.
 * 6. Existing knowledge is NOT silently overwritten on conflict (content, category, source, confidence preserved; status -> needs-review or kept refuted).
 * 7. Weak/ungrounded/model-only online results cannot overwrite an already verified entry.
 * 8. RevisionEntry records previousContent, previousConfidence, previousSource, and conflictDetected; old revisions remain compatible.
 * 9. Brand-new learned knowledge starts with reviewCount === 0 (never artificial 1) and status !== 'verified'.
 * 10. Normal enrichments/improvements on provisional knowledge work cleanly without false conflict flags.
 * 11. App.tsx wires handleRunLearningTask to integrateLearnedKnowledge and removed the immediate 'review' event.
 */

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  integrateLearnedKnowledge,
  isVerifiableSource,
  normalizeCategoryStatus,
  promoteToVerifiedGate,
  sanitizeKnowledgeEntry,
  upsertKnowledgeEntry,
  type LearnedKnowledgeInput,
} from '../src/services/brain/knowledgeStore.ts';
import type { KnowledgeEntry } from '../src/types/brain.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

// 1. Empty source cannot become verified
test('Leere Quelle kann weder automatisch noch explizit verified werden', () => {
  assert.equal(isVerifiableSource(''), false);
  assert.equal(isVerifiableSource('   '), false);
  assert.equal(normalizeCategoryStatus('fact', undefined, '', 95), 'provisional');
  assert.equal(normalizeCategoryStatus('fact', 'verified', '', 95), 'provisional');
  assert.equal(
    promoteToVerifiedGate({ category: 'fact', source: '', confidence: 95 }).allowed,
    false
  );

  const res = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Quellenloser Testfakt',
    content: 'Testinhalt ohne Quelle.',
    category: 'fact',
    confidence: 92,
    source: '',
    origin: 'learned',
  });
  assert.equal(res.entry.status, 'provisional');
  assert.equal(res.entry.source, 'Ohne Quellenangabe (vorläufig)');
});

// 2. Placeholder source cannot become verified
test('Platzhalterquelle „Ohne Quellenangabe“ kann nicht verified werden', () => {
  const placeholder = 'Ohne Quellenangabe (vorläufig)';
  assert.equal(isVerifiableSource(placeholder), false);
  assert.equal(normalizeCategoryStatus('fact', 'verified', placeholder, 99), 'provisional');
  assert.equal(normalizeCategoryStatus('fact', undefined, placeholder, 99), 'provisional');
  assert.equal(normalizeCategoryStatus('hypothesis', 'verified', placeholder, 99), 'provisional');
  assert.equal(
    promoteToVerifiedGate({ category: 'fact', source: placeholder, confidence: 99 }).allowed,
    false
  );
  // Confidence 70..74 aligned with promoteToVerifiedGate (<75 blocked)
  assert.equal(normalizeCategoryStatus('fact', 'verified', 'Lehrbuch Physik', 72), 'provisional');
  assert.equal(
    promoteToVerifiedGate({ category: 'fact', source: 'Lehrbuch Physik', confidence: 72 }).allowed,
    false
  );
  assert.equal(normalizeCategoryStatus('fact', 'verified', 'Lehrbuch Physik', 75), 'verified');
});

// 3. model-only without backed source cannot become verified
test('model-only ohne belegte Quelle kann niemals verified werden', () => {
  assert.equal(isVerifiableSource('model-only'), false);
  assert.equal(isVerifiableSource('Reines Modellwissen (ohne externe Quelle)'), false);
  assert.equal(isVerifiableSource('Modellwissen'), false);
  assert.equal(isVerifiableSource('Online-Recherche (prüfbedürftig)'), false);
  assert.equal(
    normalizeCategoryStatus('fact', 'verified', 'Reines Modellwissen (ohne externe Quelle)', 95),
    'provisional'
  );

  // Even if source text sounds respectable, groundingStatus: 'model-only' keeps learned entry provisional and caps confidence
  const modelOnlyLearned: LearnedKnowledgeInput = {
    domain: 'Informatik',
    title: 'Quantenüberlegenheit Modellwissen',
    content: 'Quantencomputer lösen bestimmte Spezialprobleme schneller.',
    category: 'fact',
    confidence: 92,
    source: 'Standardlehrbuch Informatik',
    usedWebSearch: false,
    groundingStatus: 'model-only',
    uncertaintyNote: 'Keine externe Quelle abgerufen.',
    relatedHints: [],
  };
  const integrated = integrateLearnedKnowledge([], modelOnlyLearned);
  assert.equal(integrated.action, 'created');
  assert.equal(integrated.entry.status, 'provisional');
  assert.ok(integrated.entry.confidence <= 72);
  assert.equal(integrated.entry.scientificMeta?.groundingStatus, 'model-only');
  assert.equal(integrated.entry.reviewCount, 0);
});

// 4. Sources[] and grounding metadata are preserved
test('Quellen (sources[]) und Grounding-Metadaten bleiben in scientificMeta erhalten', () => {
  const retrievedAt = '2026-12-28T12:00:00.000Z';
  const res = integrateLearnedKnowledge([], {
    domain: 'Physik',
    title: 'Supraleitung Typ II',
    content: 'Typ-II-Supraleiter lassen Magnetfeld in Flussschläuchen eindringen.',
    category: 'fact',
    confidence: 86,
    source: 'HyperPhysics / CERN',
    sourceUrl: 'https://home.cern/science/engineering/superconductivity',
    usedWebSearch: true,
    retrievedAt,
    groundingStatus: 'grounded',
    insufficientGrounding: false,
    searchError: false,
    sources: [
      {
        url: 'https://home.cern/science/engineering/superconductivity',
        title: 'CERN Superconductivity',
        domainHost: 'home.cern',
        sourceKind: 'official',
        retrievedAt,
        provisional: true,
        confidenceCap: 90,
        claims: ['Flussschläuche in Typ-II-Supraleitern'],
        conflictFlag: false,
      },
      {
        url: 'https://journals.aps.org/prl/abstract/10.1103/PhysRevLett.1',
        title: 'APS Vortex Lattice Paper',
        domainHost: 'journals.aps.org',
        sourceKind: 'primary-paper',
        retrievedAt,
        provisional: true,
        confidenceCap: 90,
        claims: ['Abrikosov-Gitter'],
        conflictFlag: false,
      },
    ],
  });

  assert.equal(res.action, 'created');
  // Newly learned online knowledge MUST NOT auto-promote to verified
  assert.equal(res.entry.status, 'provisional');
  assert.equal(res.entry.reviewCount, 0);
  assert.equal(res.evidenceSourcesAdded, 2);
  assert.equal(res.entry.scientificMeta?.groundingStatus, 'grounded');
  assert.equal(res.entry.scientificMeta?.insufficientGrounding, false);
  assert.equal(res.entry.scientificMeta?.retrievedAt, retrievedAt);
  assert.equal(res.entry.scientificMeta?.evidenceSources.length, 2);
  assert.equal(res.entry.scientificMeta?.evidenceSources[0].verified, false);
  assert.equal(res.entry.scientificMeta?.evidenceSources[0].sourceKind, 'official');
  assert.equal(res.entry.scientificMeta?.evidenceSources[1].sourceKind, 'primary-paper');
  assert.equal(res.entry.scientificMeta?.epistemicTier, 'supported-theory');
});

// 5. Insufficient grounding uses needs-review and caps confidence
test('Unzureichende Evidenz setzt needs-review und deckelt Konfidenz', () => {
  const res = integrateLearnedKnowledge([], {
    domain: 'Astronomie',
    title: 'Exomond-Kandidat Kepler-1708b-i',
    content: 'Möglicher Exomond, Beobachtungsdaten noch nicht abschließend bestätigt.',
    category: 'hypothesis',
    confidence: 88,
    source: 'Preprint-Hinweis',
    usedWebSearch: true,
    groundingStatus: 'insufficient',
    insufficientGrounding: true,
    searchError: false,
  });

  assert.equal(res.action, 'created');
  assert.equal(res.entry.status, 'needs-review');
  assert.ok(res.entry.confidence <= 55);
  assert.equal(res.entry.scientificMeta?.groundingStatus, 'insufficient');
  assert.equal(res.entry.scientificMeta?.insufficientGrounding, true);
  assert.equal(res.entry.scientificMeta?.epistemicTier, 'open-research-question');
});

// 6. Conflicts in payload (conflicts[]) are documented and set needs-review
test('Quellenkonflikte aus conflicts[] werden dokumentiert und auf needs-review gesetzt', () => {
  const res = integrateLearnedKnowledge([], {
    domain: 'Biologie',
    title: 'Telomer-Verlängerung bei Stress',
    content: 'Studien zeigen uneinheitliche Befunde zur kurzfristigen Telomerase-Aktivität.',
    category: 'hypothesis',
    confidence: 62,
    source: 'PubMed / Nature',
    sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345/',
    usedWebSearch: true,
    groundingStatus: 'grounded',
    sources: [
      {
        url: 'https://pubmed.ncbi.nlm.nih.gov/12345/',
        title: 'Studie A',
        sourceKind: 'primary-paper',
        retrievedAt: '2026-12-28T10:00:00.000Z',
        provisional: true,
        confidenceCap: 90,
        claims: ['Aktivität steigt'],
        conflictFlag: true,
      },
      {
        url: 'https://www.nature.com/articles/example',
        title: 'Studie B',
        sourceKind: 'primary-paper',
        retrievedAt: '2026-12-28T10:00:00.000Z',
        provisional: true,
        confidenceCap: 90,
        claims: ['Aktivität sinkt'],
        conflictFlag: true,
      },
    ],
    conflicts: [
      {
        topicDe: 'Wirkungsrichtung Telomerase',
        summaryDe: 'Studie A berichtet Anstieg, Studie B berichtet Rückgang unter akutem Stress.',
        sourceUrls: [
          'https://pubmed.ncbi.nlm.nih.gov/12345/',
          'https://www.nature.com/articles/example',
        ],
      },
    ],
  });

  assert.equal(res.action, 'created');
  assert.equal(res.conflictDetected, true);
  assert.equal(res.entry.status, 'needs-review');
  assert.equal(res.entry.scientificMeta?.conflicts?.length, 1);
  assert.match(res.entry.scientificMeta?.conflicts?.[0].topicDe ?? '', /Telomerase/);
  assert.ok(res.entry.correctionNote?.includes('Quellenkonflikt'));
});

// 7. Existing knowledge is NOT silently overwritten on substantive contradiction
test('Widerspruch zum Bestand überschreibt bestehendes Wissen nicht stillschweigend', () => {
  const base = upsertKnowledgeEntry([], {
    domain: 'Chemie',
    title: 'Siedepunkt von Wasser',
    content: 'Reines Wasser siedet bei Normaldruck bei 100 °C.',
    category: 'fact',
    confidence: 96,
    status: 'verified',
    source: 'IUPAC / Physiklehrbuch',
    sourceUrl: 'https://goldbook.iupac.org/terms/view/B00699',
  });

  const conflictRes = integrateLearnedKnowledge(base.entries, {
    domain: 'Chemie',
    title: 'Siedepunkt von Wasser',
    content: 'Reines Wasser siedet bei Normaldruck nicht bei 100 °C, sondern bei 70 °C.',
    category: 'fact',
    confidence: 80,
    source: 'Fragwürdiger Blogbeitrag',
    sourceUrl: 'https://example.org/water-blog',
    usedWebSearch: true,
    groundingStatus: 'grounded',
  });

  assert.equal(conflictRes.action, 'conflict-preserved');
  assert.equal(conflictRes.conflictDetected, true);
  // Original content, category, confidence, and source are preserved!
  assert.equal(conflictRes.entry.content, 'Reines Wasser siedet bei Normaldruck bei 100 °C.');
  assert.equal(conflictRes.entry.category, 'fact');
  assert.equal(conflictRes.entry.confidence, 96);
  assert.equal(conflictRes.entry.source, 'IUPAC / Physiklehrbuch');
  assert.equal(conflictRes.entry.status, 'needs-review');
  assert.equal(conflictRes.entry.scientificMeta?.conflicts?.length, 1);
  assert.ok(conflictRes.entry.correctionNote?.includes('70 °C'));

  // Revision snapshot saved
  const rev = conflictRes.entry.revisions?.[0];
  assert.ok(rev);
  assert.equal(rev.previousContent, 'Reines Wasser siedet bei Normaldruck bei 100 °C.');
  assert.equal(rev.previousConfidence, 96);
  assert.equal(rev.previousSource, 'IUPAC / Physiklehrbuch');
  assert.equal(rev.previousStatus, 'verified');
  assert.equal(rev.conflictDetected, true);
});

// 8. Category reversal (refuted -> fact) is blocked and preserved as refuted
test('Widerlegter Eintrag kann nicht stillschweigend durch einen Fakt überschrieben werden', () => {
  const refutedBase = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Perpetuum Mobile Test',
    content: 'Ein Perpetuum Mobile erster Art verstößt gegen den Energieerhaltungssatz.',
    category: 'refuted',
    confidence: 99,
    source: 'Thermodynamik-Hauptsätze',
  });

  const incoming = integrateLearnedKnowledge(refutedBase.entries, {
    domain: 'Physik',
    title: 'Perpetuum Mobile Test',
    content: 'Ein Perpetuum Mobile erzeugt dauerhaft freie Energie ohne Zufuhr.',
    category: 'fact',
    confidence: 85,
    source: 'Webseite XYZ',
    sourceUrl: 'https://example.org/pm',
    usedWebSearch: true,
    groundingStatus: 'grounded',
  });

  assert.equal(incoming.action, 'conflict-preserved');
  assert.equal(incoming.conflictDetected, true);
  assert.equal(incoming.entry.category, 'refuted');
  assert.equal(incoming.entry.status, 'refuted');
  assert.equal(
    incoming.entry.content,
    'Ein Perpetuum Mobile erster Art verstößt gegen den Energieerhaltungssatz.'
  );
  assert.equal(incoming.entry.revisions?.[0].conflictDetected, true);
});

// 9. Weak/model-only input does NOT overwrite an already verified entry
test('Schwache/model-only Recherche überschreibt keinen verifizierten Bestandseintrag', () => {
  const verifiedBase = upsertKnowledgeEntry([], {
    domain: 'Astronomie',
    title: 'Entfernung Erde–Sonne',
    content: 'Eine Astronomische Einheit beträgt exakt 149.597.870.700 Meter.',
    category: 'fact',
    confidence: 99,
    status: 'verified',
    source: 'IAU-Definition 2012',
    sourceUrl: 'https://www.nasa.gov/audience/foreducators/au',
  });

  const weakRes = integrateLearnedKnowledge(verifiedBase.entries, {
    domain: 'Astronomie',
    title: 'Entfernung Erde–Sonne',
    content: 'Die Entfernung beträgt ungefähr 150 Millionen Kilometer.',
    category: 'fact',
    confidence: 70,
    source: 'Modellschätzung',
    usedWebSearch: false,
    groundingStatus: 'model-only',
  });

  assert.equal(weakRes.action, 'conflict-preserved');
  assert.equal(weakRes.entry.status, 'verified');
  assert.equal(
    weakRes.entry.content,
    'Eine Astronomische Einheit beträgt exakt 149.597.870.700 Meter.'
  );
  assert.equal(weakRes.entry.confidence, 99);
  assert.equal(weakRes.entry.source, 'IAU-Definition 2012');
});

// 10. RevisionEntry stores previousContent & previousConfidence, old revisions stay compatible
test('previousContent/previousConfidence werden gespeichert und alte RevisionEntry-Objekte bleiben kompatibel', () => {
  const v1 = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Ohmsches Gesetz Revisionstest',
    content: 'Spannung ist proportional zur Stromstärke.',
    category: 'assumption',
    confidence: 65,
    source: 'Notizbuch Physik',
  });

  const v2 = upsertKnowledgeEntry(v1.entries, {
    id: v1.entry.id,
    domain: 'Physik',
    title: 'Ohmsches Gesetz Revisionstest',
    content: 'U = R · I gilt für lineare ohmsche Widerstände bei konstanter Temperatur.',
    category: 'fact',
    confidence: 90,
    source: 'Lehrbuch Elektrodynamik',
    revisionReason: 'Präzisiert und belegt.',
    correctedBy: 'verify',
  });

  const rev = v2.entry.revisions?.[0];
  assert.ok(rev);
  assert.equal(rev.previousContent, 'Spannung ist proportional zur Stromstärke.');
  assert.equal(rev.previousConfidence, 65);
  assert.equal(rev.previousSource, 'Notizbuch Physik');
  assert.equal(rev.previousCategory, 'assumption');
  assert.equal(rev.previousStatus, 'provisional');

  // Backward compatibility: legacy RevisionEntry without optional snapshot fields survives sanitizeKnowledgeEntry
  const legacyEntry: Partial<KnowledgeEntry> = {
    id: 'legacy_1',
    domain: 'Physik',
    title: 'Alter Eintrag',
    content: 'Alter Inhalt.',
    category: 'fact',
    confidence: 80,
    status: 'provisional',
    source: 'Lehrbuch',
    revisions: [
      {
        timestamp: '2025-01-01T00:00:00.000Z',
        previousCategory: 'assumption',
        previousStatus: 'provisional',
        reason: 'Alte Revision ohne previousContent.',
        correctedBy: 'user',
      },
    ],
  };
  const sanitized = sanitizeKnowledgeEntry(legacyEntry);
  assert.ok(sanitized);
  assert.equal(sanitized.revisions?.length, 1);
  assert.equal(sanitized.revisions?.[0].previousContent, undefined);
  assert.equal(sanitized.revisions?.[0].previousConfidence, undefined);
});

// 11. Normal enrichments/improvements work cleanly without false conflict
test('Normale Wissensverbesserungen und Ergänzungen lösen keinen falschen Konflikt aus', () => {
  const base = integrateLearnedKnowledge([], {
    domain: 'Physik',
    title: 'Lichtgeschwindigkeit im Vakuum',
    content: 'Die Lichtgeschwindigkeit im Vakuum beträgt rund 299.792 km/s.',
    category: 'fact',
    confidence: 78,
    source: 'LEIFIphysik',
    sourceUrl: 'https://www.leifiphysik.de/optik',
    usedWebSearch: true,
    groundingStatus: 'grounded',
  });
  assert.equal(base.entry.reviewCount, 0);
  assert.equal(base.entry.status, 'provisional');

  const improved = integrateLearnedKnowledge(base.entries, {
    domain: 'Physik',
    title: 'Lichtgeschwindigkeit im Vakuum',
    content:
      'Die Lichtgeschwindigkeit im Vakuum beträgt exakt 299.792.458 m/s. Sie kann von massebehafteten Teilchen nicht überschritten werden.',
    category: 'fact',
    confidence: 90,
    source: 'BIPM / PTB',
    sourceUrl: 'https://www.ptb.de/cms/de/presseaktuelles/si-einheiten.html',
    usedWebSearch: true,
    groundingStatus: 'grounded',
    sources: [
      {
        url: 'https://www.ptb.de/cms/de/presseaktuelles/si-einheiten.html',
        title: 'PTB SI-Einheiten',
        sourceKind: 'official',
        retrievedAt: '2026-12-28T14:00:00.000Z',
        provisional: true,
        confidenceCap: 90,
        claims: ['Exakt 299.792.458 m/s'],
        conflictFlag: false,
      },
    ],
  });

  assert.equal(improved.action, 'updated');
  assert.equal(improved.conflictDetected, false);
  assert.equal(improved.entry.confidence, 90);
  assert.ok(improved.entry.content.includes('299.792.458 m/s'));
  assert.equal(improved.entry.scientificMeta?.evidenceSources.length, 2);
  assert.equal(improved.entry.revisions?.[0].previousConfidence, 78);
  assert.equal(
    improved.entry.revisions?.[0].previousContent,
    'Die Lichtgeschwindigkeit im Vakuum beträgt rund 299.792 km/s.'
  );
  assert.equal(improved.entry.revisions?.[0].conflictDetected, undefined);
});

// 12. App.tsx integration contract check (static source verification)
test('App.tsx nutzt integrateLearnedKnowledge und ruft kein sofortiges review-Event in handleRunLearningTask auf', () => {
  const appSrc = readFileSync('src/App.tsx', 'utf8');
  const startIdx = appSrc.indexOf('const handleRunLearningTask = useCallback(');
  const endIdx = appSrc.indexOf('const handleSuggestNextStep = useCallback(', startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx);
  const block = appSrc.slice(startIdx, endIdx);
  assert.ok(block.includes('integrateLearnedKnowledge(prev, learned)'));
  assert.equal(block.includes("advanceCompetenceOnEvent(res.entry, 'review'"), false);
  assert.equal(block.includes("upsertKnowledgeEntry(prev,"), false);
});

console.log(`\nALL ${passed}/${passed} Phase 4.4-A tests passed.`);
