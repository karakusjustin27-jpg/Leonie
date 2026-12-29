/**
 * LEONIE – Phase 4.4-C: Unified Learning History & BrainContext Integration Tests
 *
 * Tests the productive functions directly:
 * - buildLearningHistorySummary
 * - buildEntryLearningHistory
 * - formatLearningHistoryForBrainContext
 * - HISTORY_LIMITS
 *
 * Required scenarios:
 * A. Alle vorhandenen History-Quellen werden korrekt berücksichtigt.
 * B. Die Projektion verändert keine Originaldaten.
 * C. Frühere Korrekturen bleiben nachvollziehbar.
 * D. Pending-Evidence-Entscheidungen bleiben sichtbar.
 * E. Offene Konflikte werden nicht als gelöst dargestellt.
 * F. Retention wird korrekt von normalen Quiz-Ergebnissen getrennt (inkl. aller 5 Zustände).
 * G. Begrenzte Historie wird transparent dargestellt (direkte Caps & indirekte Lücke).
 * H. BrainContext erhält die relevanten Informationen (inkl. App.tsx-Verdrahtung).
 * I. Der BrainContext bleibt kompakt (maxChars strikt eingehalten).
 * J. Alte gespeicherte Einträge bleiben abwärtskompatibel.
 */

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  buildEntryLearningHistory,
  buildLearningHistorySummary,
  formatLearningHistoryForBrainContext,
  HISTORY_LIMITS,
} from '../src/services/brain/learningHistory.ts';
import { advanceCompetenceOnEvent } from '../src/services/brain/competenceEngine.ts';
import { integrateLearnedKnowledge, upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore.ts';
import type { KnowledgeEntry, LearningLogEntry } from '../src/types/brain.ts';
import type { PendingEvidenceResolution } from '../src/types/competence.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

function makeRichFixture() {
  const base = integrateLearnedKnowledge([], {
    domain: 'Physik',
    title: 'Thermische Ausdehnung',
    content: 'Die meisten Stoffe dehnen sich bei Erwärmung aus.',
    category: 'fact',
    confidence: 80,
    source: 'LEIFIphysik',
    sourceUrl: 'https://www.leifiphysik.de/waermelehre',
    usedWebSearch: true,
    groundingStatus: 'grounded',
    retrievedAt: '2026-01-01T10:00:00.000Z',
    sources: [
      {
        url: 'https://www.leifiphysik.de/waermelehre',
        title: 'LEIFIphysik Wärmelehre',
        sourceKind: 'textbook',
        retrievedAt: '2026-01-01T10:00:00.000Z',
        provisional: true,
        confidenceCap: 85,
        claims: ['Wärmeausdehnung fester Stoffe'],
        conflictFlag: false,
      },
    ],
  });

  // Apply revision & conflict safely via integrateLearnedKnowledge
  const withConflict = integrateLearnedKnowledge(base.entries, {
    domain: 'Physik',
    title: 'Thermische Ausdehnung',
    content: 'Wasser widerspricht dieser Regel zwischen 0 °C und 4 °C (Dichteanomalie).',
    category: 'fact',
    confidence: 88,
    source: 'PTB Grundlagen',
    sourceUrl: 'https://www.ptb.de/cms/',
    usedWebSearch: true,
    groundingStatus: 'grounded',
    retrievedAt: '2026-01-02T10:00:00.000Z',
  });

  let entry: KnowledgeEntry = {
    ...withConflict.entry,
    createdAt: '2026-01-01T08:00:00.000Z',
  };
  entry = advanceCompetenceOnEvent(entry, 'comprehension', {
    quizId: 'comp_1',
    score: 85,
    eventTimestamp: '2026-01-01T09:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    quizId: 'quiz_1',
    mode: 'quiz',
    score: 80,
    eventTimestamp: '2026-01-02T11:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    quizId: 'ret_1',
    mode: 'retention',
    score: 84,
    eventTimestamp: '2026-01-04T11:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    quizId: 'ret_2',
    mode: 'retention',
    score: 90,
    eventTimestamp: '2026-01-09T11:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'mistake', {
    channel: 'chat',
    mistake: 'Dichteanomalie von Wasser bei 4 °C vergessen.',
    correction: 'Zwischen 0 °C und 4 °C zieht sich Wasser beim Erwärmen zusammen.',
    eventTimestamp: '2026-01-10T12:00:00.000Z',
  });

  const logs: LearningLogEntry[] = [
    {
      id: 'log_1',
      timestamp: '2026-01-10T12:05:00.000Z',
      type: 'learned',
      domain: 'Physik',
      message: 'Konflikt bei „Thermische Ausdehnung“ gesichert.',
      ok: true,
      refId: entry.id,
    },
  ];

  const resolutions: PendingEvidenceResolution[] = [
    {
      id: 'res_1',
      pendingId: 'pev_1',
      dedupKey: 'dk_1',
      status: 'assigned',
      outcome: 'linked-only',
      resolvedAt: '2026-01-08T10:00:00.000Z',
      eventType: 'transfer',
      topicHint: 'Thermische Ausdehnung',
      summaryDe: 'Transfer auf Eisenbahnschienen (Dehnfugen).',
      reasonDe: 'Option A: unbepunkteter Transfer nur verknüpft.',
      targetEntryId: entry.id,
      targetEntryTitle: entry.title,
      original: {
        id: 'pev_1',
        timestamp: '2026-01-08T09:50:00.000Z',
        assignmentStatus: 'ambiguous',
        eventType: 'transfer',
        topicHint: 'Thermische Ausdehnung',
        summaryDe: 'Transfer auf Eisenbahnschienen (Dehnfugen).',
        reasonDe: 'Kein Score vorhanden.',
        dedupKey: 'dk_1',
      },
    },
    {
      id: 'res_2',
      pendingId: 'pev_2',
      dedupKey: 'dk_2',
      status: 'dismissed',
      outcome: 'dismissed',
      resolvedAt: '2026-01-09T09:00:00.000Z',
      eventType: 'mistake',
      topicHint: 'Unklarer Nutzerfehler',
      summaryDe: 'Fehlaussage des Nutzers, kein Leonie-Fehler.',
      reasonDe: 'Gate 1: nicht errorOrigin=leonie-error.',
      original: {
        id: 'pev_2',
        timestamp: '2026-01-09T08:50:00.000Z',
        assignmentStatus: 'unassigned',
        eventType: 'mistake',
        topicHint: 'Unklarer Nutzerfehler',
        summaryDe: 'Fehlaussage des Nutzers, kein Leonie-Fehler.',
        reasonDe: 'Unbekannte Fehlerherkunft.',
        dedupKey: 'dk_2',
      },
    },
  ];

  return { entry, logs, resolutions };
}

// A. Alle vorhandenen History-Quellen werden korrekt berücksichtigt
test('A. Alle History-Quellen (logs, evidenceHistory, mistakes, revisions, quizzes, resolutions, sources, conflicts, retention) werden berücksichtigt', () => {
  const { entry, logs, resolutions } = makeRichFixture();
  const summary = buildLearningHistorySummary([entry], {
    logs,
    pendingEvidenceResolutions: resolutions,
    pendingChatEvidences: [],
    quizzes: [],
    verifications: [],
  });

  assert.equal(summary.totals.knowledgeEntries, 1);
  assert.equal(summary.totals.learnedEntries, 1);
  assert.equal(summary.totals.evidenceSources, 2);
  assert.equal(summary.totals.storedEvidences, 5);
  assert.equal(summary.totals.openMistakes, 1);
  assert.equal(summary.totals.openConflicts, 1);
  assert.equal(summary.totals.storedRevisions, 1);
  assert.equal(summary.totals.comprehensionChecks, 1);
  assert.equal(summary.totals.standardQuizzes, 1);
  assert.equal(summary.totals.retentionChecks, 2);
  assert.equal(summary.totals.resolutionsLinkedOnly, 1);
  assert.equal(summary.totals.resolutionsDismissed, 1);
  assert.equal(summary.recentLogs.length, 1);
  assert.equal(summary.recentPendingResolutions.length, 2);
  assert.equal(summary.recentRevisions.length, 1);
  assert.equal(summary.openConflicts.length, 1);
  assert.equal(summary.entries[0].groundingStatus, 'grounded');
  assert.equal(summary.entries[0].linkedResolutionsCount, 1);
});

// B. Die Projektion verändert keine Originaldaten
test('B. buildLearningHistorySummary und formatLearningHistoryForBrainContext mutieren keine Originaldaten', () => {
  const { entry, logs, resolutions } = makeRichFixture();
  const before = JSON.stringify({ entry, logs, resolutions });
  const summary = buildLearningHistorySummary([entry], {
    logs,
    pendingEvidenceResolutions: resolutions,
  });
  const ctx = formatLearningHistoryForBrainContext(summary, 1150);
  const after = JSON.stringify({ entry, logs, resolutions });
  assert.equal(after, before);
  assert.ok(ctx.length > 0);
});

// C. Frühere Korrekturen bleiben nachvollziehbar
test('C. Frühere Korrekturen/Revisionen (inkl. previousConfidence & conflictDetected) bleiben nachvollziehbar', () => {
  const { entry } = makeRichFixture();
  const summary = buildLearningHistorySummary([entry]);
  const rev = summary.recentRevisions[0];
  assert.ok(rev);
  assert.equal(rev.entryTitle, 'Thermische Ausdehnung');
  assert.equal(rev.revision.previousConfidence, 80);
  assert.equal(rev.revision.previousSource, 'LEIFIphysik');
  assert.equal(rev.revision.conflictDetected, true);
});

// D. Pending-Evidence-Entscheidungen bleiben sichtbar
test('D. Pending-Evidence-Entscheidungen (linked-only & dismissed) bleiben in Projektion und Kontext sichtbar', () => {
  const { entry, resolutions } = makeRichFixture();
  const summary = buildLearningHistorySummary([entry], {
    pendingEvidenceResolutions: resolutions,
  });
  const outcomes = summary.recentPendingResolutions.map((r) => r.outcome).sort();
  assert.deepEqual(outcomes, ['dismissed', 'linked-only']);
  const ctx = formatLearningHistoryForBrainContext(summary, 1500);
  assert.match(ctx, /PENDING-ENTSCHEIDUNGEN/);
  assert.match(ctx, /linked-only/);
  assert.match(ctx, /abgelehnt: 1/);
});

// E. Offene Konflikte werden nicht als gelöst dargestellt
test('E. Offene Konflikte bleiben ausdrücklich als open/NICHT GELÖST markiert', () => {
  const { entry } = makeRichFixture();
  const summary = buildLearningHistorySummary([entry]);
  assert.equal(summary.openConflicts[0].conflict.status, 'open');
  const ctx = formatLearningHistoryForBrainContext(summary, 1500);
  assert.match(ctx, /OFFENE KONFLIKTE \(NICHT GELÖST\)/);
  assert.match(ctx, /Thermische Ausdehnung/);
});

// F. Retention wird korrekt von normalen Quiz-Ergebnissen getrennt (alle 5 Zustände)
test('F. Retention wird getrennt ausgewiesen und deckt alle 5 Retention-Zustände ab', () => {
  const makeBase = (id: string) => ({
    ...upsertKnowledgeEntry([], {
      domain: 'Mathematik',
      title: `Retention ${id}`,
      content: 'Satz des Pythagoras in rechtwinkligen Dreiecken.',
      category: 'fact',
      confidence: 90,
      status: 'verified',
      source: 'Lehrbuch Geometrie',
    }).entry,
    id,
    createdAt: '2026-01-01T08:00:00.000Z',
  });

  // 1. none
  const noneEntry = advanceCompetenceOnEvent(makeBase('r_none'), 'quiz', {
    quizId: 'q_only',
    mode: 'quiz',
    score: 90,
    eventTimestamp: '2026-01-02T10:00:00.000Z',
  });
  assert.equal(buildEntryLearningHistory(noneEntry).retention.state, 'none');
  assert.equal(buildEntryLearningHistory(noneEntry).quizBreakdown.quizCount, 1);
  assert.equal(buildEntryLearningHistory(noneEntry).quizBreakdown.retentionCount, 0);

  // 2. started (1 distinct passed day, no failures)
  const startedEntry = advanceCompetenceOnEvent(makeBase('r_started'), 'quiz', {
    quizId: 'rt_s1',
    mode: 'retention',
    score: 84,
    eventTimestamp: '2026-01-03T10:00:00.000Z',
  });
  assert.equal(buildEntryLearningHistory(startedEntry).retention.state, 'started');

  // 3. verified (2 distinct passed days, no unresolved mistakes)
  let verifiedEntry = advanceCompetenceOnEvent(makeBase('r_verified'), 'quiz', {
    quizId: 'rt_v1',
    mode: 'retention',
    score: 84,
    eventTimestamp: '2026-01-03T10:00:00.000Z',
  });
  verifiedEntry = advanceCompetenceOnEvent(verifiedEntry, 'quiz', {
    quizId: 'rt_v2',
    mode: 'retention',
    score: 88,
    eventTimestamp: '2026-01-08T10:00:00.000Z',
  });
  assert.equal(buildEntryLearningHistory(verifiedEntry).retention.state, 'verified');

  // 4. insufficient (only same-day baseline attempt / failed without pass)
  const insuffEntry = advanceCompetenceOnEvent(makeBase('r_insuff'), 'quiz', {
    quizId: 'rt_i1',
    mode: 'retention',
    score: 88,
    eventTimestamp: '2026-01-01T18:00:00.000Z',
  });
  assert.equal(buildEntryLearningHistory(insuffEntry).retention.state, 'insufficient');

  // 5. impaired-by-error (retention followed by unresolved mistake)
  const { entry: impairedEntry } = makeRichFixture();
  assert.equal(buildEntryLearningHistory(impairedEntry).retention.state, 'impaired-by-error');
});

// G. Begrenzte Historie wird transparent dargestellt
test('G. Erreichte Caps und reviewCount > evidenceHistory.length werden transparent gemeldet', () => {
  const base = upsertKnowledgeEntry([], {
    domain: 'Informatik',
    title: 'Limit-Test',
    content: 'Inhalt für Rotationstest.',
    category: 'fact',
    confidence: 80,
    source: 'Lehrbuch Informatik',
  }).entry;

  const fullEntry: KnowledgeEntry = {
    ...base,
    revisions: Array.from({ length: HISTORY_LIMITS.revisionsPerEntry }, (_, i) => ({
      timestamp: `2026-01-${String((i % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
      previousCategory: 'assumption' as const,
      previousStatus: 'provisional' as const,
      reason: `Revision ${i}`,
      correctedBy: 'user' as const,
    })),
    competence: {
      level: 'applied',
      explainedAt: '2026-01-01T10:00:00.000Z',
      appliedTasks: [],
      verifiedQuizzes: [],
      transferEvaluations: [],
      lastReviewedAt: '2026-01-10T10:00:00.000Z',
      reviewCount: 12, // More reviews than stored evidenceHistory (2) -> incomplete history signal!
      decayScore: 0.1,
      confidenceGrade: 75,
      mistakesLogged: [],
      evidenceHistory: [
        {
          id: 'ev1',
          timestamp: '2026-01-09T10:00:00.000Z',
          entryId: base.id,
          channel: 'quiz',
          eventType: 'quiz',
          summaryDe: 'Quiz 1',
          levelBefore: 'learned',
          levelAfter: 'learned',
          dedupKey: 'k1',
        },
        {
          id: 'ev2',
          timestamp: '2026-01-10T10:00:00.000Z',
          entryId: base.id,
          channel: 'verification',
          eventType: 'apply',
          summaryDe: 'Apply 1',
          levelBefore: 'learned',
          levelAfter: 'applied',
          dedupKey: 'k2',
        },
      ],
    },
  };

  const logs: LearningLogEntry[] = Array.from({ length: HISTORY_LIMITS.logsGlobal }, (_, i) => ({
    id: `l_${i}`,
    timestamp: '2026-01-10T10:00:00.000Z',
    type: 'learned',
    message: `Log ${i}`,
    ok: true,
  }));

  const summary = buildLearningHistorySummary([fullEntry], { logs });
  assert.equal(summary.historyComplete, false);
  const stores = summary.limitWarnings.map((w) => w.store);
  assert.ok(stores.includes('logs'));
  assert.ok(stores.includes('revisions'));
  assert.ok(stores.includes('evidenceHistory'));

  const ctx = formatLearningHistoryForBrainContext(summary, 1500);
  assert.match(ctx, /HISTORIEN-HINWEIS/);
  assert.match(ctx, /revisions/);
  assert.match(ctx, /logs/);
});

// H. BrainContext erhält die relevanten Informationen (inkl. App.tsx-Verdrahtung)
test('H. App.tsx bindet buildLearningHistorySummary & formatLearningHistoryForBrainContext in BrainContext ein', () => {
  const appSrc = readFileSync('src/App.tsx', 'utf8');
  assert.ok(appSrc.includes('buildLearningHistorySummary('));
  assert.ok(appSrc.includes('formatLearningHistoryForBrainContext(historySummary'));
  assert.ok(appSrc.includes('[baseCtx, sciCtx, competenceAuditCtx, historyCtx, crossCtx, gapCtx]'));
});

// I. Der BrainContext bleibt kompakt
test('I. formatLearningHistoryForBrainContext hält maxChars strikt ein', () => {
  const { entry, logs, resolutions } = makeRichFixture();
  const summary = buildLearningHistorySummary([entry], {
    logs,
    pendingEvidenceResolutions: resolutions,
  });
  const strictLimit = 450;
  const compact = formatLearningHistoryForBrainContext(summary, strictLimit);
  assert.ok(compact.length <= strictLimit);
  assert.ok(compact.endsWith('…'));

  const appLimit = formatLearningHistoryForBrainContext(summary, 1150);
  assert.ok(appLimit.length <= 1150);
});

// J. Alte gespeicherte Einträge bleiben abwärtskompatibel
test('J. Alte Einträge ohne scientificMeta, revisions oder competence funktionieren fehlerfrei', () => {
  const legacyEntry: KnowledgeEntry = {
    id: 'legacy_hist_1',
    domain: 'Biologie',
    title: 'Alter Biologie-Eintrag',
    content: 'Zellen sind die Grundbausteine des Lebens.',
    category: 'fact',
    confidence: 85,
    status: 'verified',
    source: 'Lehrbuch Biologie',
    relatedIds: [],
    origin: 'seed',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
  const summary = buildLearningHistorySummary([legacyEntry]);
  assert.equal(summary.totals.knowledgeEntries, 1);
  assert.equal(summary.entries[0].groundingStatus, 'unknown');
  assert.equal(summary.entries[0].retention.state, 'none');
  assert.equal(summary.entries[0].openConflicts.length, 0);
  assert.equal(summary.entries[0].openMistakes.length, 0);
  assert.equal(summary.historyComplete, true);
});

console.log(`\nALL ${passed}/${passed} Phase 4.4-C tests passed.`);
