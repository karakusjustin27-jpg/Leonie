/**
 * LEONIE – Phase 4.4-B: Conservative Competence Measurement & Retention Validation Tests
 *
 * Tests the productive functions directly:
 * - advanceCompetenceOnEvent
 * - synchronizeCompetenceFields
 * - computeEffectiveMasteryScore
 * - evaluateRetentionStatus
 * - normalizeQuizMode
 * - migrateKnowledgeEntryCompetence
 * - scheduleNextReview
 *
 * Required scenarios:
 * A. Einzelnes Quiz kann nicht mehr allein verified auslösen.
 * B. Gute Erklärung und Anwendung werden weiterhin korrekt berücksichtigt.
 * C. Transfer-Anforderungen bleiben erhalten.
 * D. reviewCount und masteryScore sind synchron (inkl. scheduleNextReview).
 * E. Alte gespeicherte Einträge bleiben abwärtskompatibel (keine unkontrollierte Veränderung beim Laden).
 * F. Zwei erfolgreiche Retention-Prüfungen an unterschiedlichen Tagen werden erkannt.
 * G. Zwei Prüfungen am selben Tag (oder am Baseline-Tag) zählen nicht als langfristiger Retention-Nachweis.
 * H. Ein fehlgeschlagener Retention-Test bleibt als Fehler nachvollziehbar.
 * I. Ein späterer erfolgreicher Test löscht frühere Fehler nicht stillschweigend.
 */

import { strict as assert } from 'node:assert';
import {
  advanceCompetenceOnEvent,
  computeEffectiveMasteryScore,
  ensureCompetenceRecord,
  evaluateRetentionStatus,
  migrateKnowledgeEntryCompetence,
  normalizeQuizMode,
  synchronizeCompetenceFields,
} from '../src/services/brain/competenceEngine.ts';
import { scheduleNextReview } from '../src/services/brain/autonomousPlanner.ts';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore.ts';
import type { KnowledgeEntry } from '../src/types/brain.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

function makeBaseEntry(overrides: Partial<KnowledgeEntry> = {}): KnowledgeEntry {
  const createdAt = overrides.createdAt ?? '2026-01-01T10:00:00.000Z';
  const base = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Energieerhaltungssatz Test',
    content: 'Die Gesamtenergie eines abgeschlossenen Systems bleibt zeitlich konstant.',
    category: 'fact',
    confidence: 88,
    status: 'verified',
    source: 'Lehrbuch Thermodynamik',
  }).entry;
  return {
    ...base,
    createdAt,
    updatedAt: createdAt,
    lastReviewedAt: createdAt,
    ...overrides,
  };
}

// A. Einzelnes Quiz kann nicht mehr allein verified auslösen
test('A. Einzelnes Quiz (>= 75 %) löst allein kein verified aus', () => {
  const entry = makeBaseEntry();
  const afterOneQuiz = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'q_1',
    score: 92,
    mode: 'quiz',
    eventTimestamp: '2026-01-02T10:00:00.000Z',
  });
  const comp = ensureCompetenceRecord(afterOneQuiz);
  assert.equal(comp.verifiedQuizzes.length, 1);
  assert.equal(comp.verifiedQuizzes[0].modeCategory, 'quiz');
  assert.equal(comp.verifiedQuizzes[0].passed, true);
  assert.equal(comp.level, 'learned');
  assert.notEqual(comp.level, 'verified');
  assert.notEqual(comp.level, 'mastered');
  assert.equal(comp.understandingProfile?.explainScore, null);
  assert.equal(comp.understandingProfile?.applyScore, null);

  // Even a second standard quiz on the same day without explain/apply does not promote to verified
  const afterTwoQuizzes = advanceCompetenceOnEvent(afterOneQuiz, 'quiz', {
    channel: 'quiz',
    quizId: 'q_2',
    score: 95,
    mode: 'quiz',
    eventTimestamp: '2026-01-02T15:00:00.000Z',
  });
  assert.equal(ensureCompetenceRecord(afterTwoQuizzes).level, 'learned');
  assert.equal(afterTwoQuizzes.reviewCount, 2);
  assert.equal(afterTwoQuizzes.competence?.reviewCount, 2);
  assert.ok((afterTwoQuizzes.masteryScore ?? 0) <= 35);
});

// B. Gute Erklärung und Anwendung werden weiterhin korrekt berücksichtigt
test('B. Gute Erklärung + Anwendung führen weiterhin korrekt zu applied -> verified', () => {
  let entry = makeBaseEntry();
  entry = advanceCompetenceOnEvent(entry, 'comprehension', {
    channel: 'verification',
    quizId: 'c_1',
    score: 86,
    eventTimestamp: '2026-01-01T12:00:00.000Z',
  });
  assert.equal(ensureCompetenceRecord(entry).level, 'applied');
  assert.equal(ensureCompetenceRecord(entry).understandingProfile?.explainScore, 86);
  assert.equal(ensureCompetenceRecord(entry).verifiedQuizzes[0].modeCategory, 'comprehension');

  entry = advanceCompetenceOnEvent(entry, 'apply', {
    channel: 'verification',
    taskId: 'a_1',
    success: true,
    score: 84,
    eventTimestamp: '2026-01-02T12:00:00.000Z',
  });
  assert.equal(ensureCompetenceRecord(entry).level, 'verified');
  assert.equal(ensureCompetenceRecord(entry).understandingProfile?.applyScore, 84);
  assert.equal(entry.reviewCount, 2);
  assert.equal(entry.competence?.reviewCount, 2);
  assert.ok((entry.masteryScore ?? 0) >= 80 && (entry.masteryScore ?? 0) <= 85);

  // An entry with unresolved needs-review conflict stays blocked from verified
  let conflicted = makeBaseEntry({ status: 'needs-review' });
  conflicted = advanceCompetenceOnEvent(conflicted, 'comprehension', { score: 90 });
  conflicted = advanceCompetenceOnEvent(conflicted, 'apply', { success: true, score: 90 });
  assert.notEqual(ensureCompetenceRecord(conflicted).level, 'verified');
});

// C. Transfer-Anforderungen bleiben erhalten
test('C. Transfer allein (oder aus Chat) umgeht keine explain/apply- oder mastered-Gates', () => {
  const transferOnly = advanceCompetenceOnEvent(makeBaseEntry(), 'transfer', {
    channel: 'verification',
    evaluationId: 't_only',
    transferScore: 95,
  });
  assert.equal(ensureCompetenceRecord(transferOnly).level, 'applied');
  assert.notEqual(ensureCompetenceRecord(transferOnly).level, 'verified');
  assert.notEqual(ensureCompetenceRecord(transferOnly).level, 'mastered');

  // Full trio (explain >= 75, apply >= 75, transfer >= 80, >= 3 evidences, non-chat) reaches mastered
  let full = makeBaseEntry();
  full = advanceCompetenceOnEvent(full, 'comprehension', { score: 88 });
  full = advanceCompetenceOnEvent(full, 'apply', { success: true, score: 85 });
  full = advanceCompetenceOnEvent(full, 'transfer', {
    channel: 'verification',
    transferScore: 90,
  });
  assert.equal(ensureCompetenceRecord(full).level, 'mastered');
  assert.equal(full.reviewCount, 3);
  assert.equal(full.competence?.reviewCount, 3);
  assert.equal(full.masteryScore, computeEffectiveMasteryScore(ensureCompetenceRecord(full)));
  assert.ok((full.masteryScore ?? 0) >= 85);

  // Transfer below 80 does NOT yield mastered
  let lowTransfer = makeBaseEntry();
  lowTransfer = advanceCompetenceOnEvent(lowTransfer, 'comprehension', { score: 88 });
  lowTransfer = advanceCompetenceOnEvent(lowTransfer, 'apply', { success: true, score: 85 });
  lowTransfer = advanceCompetenceOnEvent(lowTransfer, 'transfer', {
    channel: 'verification',
    transferScore: 76,
  });
  assert.equal(ensureCompetenceRecord(lowTransfer).level, 'verified');
});

// D. reviewCount und masteryScore sind synchron
test('D. reviewCount und masteryScore bleiben über synchronizeCompetenceFields & scheduleNextReview synchron', () => {
  let entry = makeBaseEntry();
  // Simulate deferred scheduleNextReview followed by advanceCompetenceOnEvent (App.tsx path)
  entry = scheduleNextReview(entry, 'passed', new Date('2026-01-03T10:00:00.000Z'), {
    deferCountToEvent: true,
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'q_sync_1',
    score: 82,
    eventTimestamp: '2026-01-03T10:00:00.000Z',
  });
  // Exactly 1 increment (no double-counting!)
  assert.equal(entry.reviewCount, 1);
  assert.equal(entry.competence?.reviewCount, 1);
  assert.equal(entry.masteryScore, computeEffectiveMasteryScore(ensureCompetenceRecord(entry)));

  // Standalone manual review stays synchronized
  const afterManual = scheduleNextReview(entry, 'manual-review', new Date('2026-01-05T10:00:00.000Z'));
  assert.equal(afterManual.reviewCount, 2);
  assert.equal(afterManual.competence?.reviewCount, 2);
  assert.equal(afterManual.masteryScore, entry.masteryScore);

  // Drifted entry gets repaired cleanly via synchronizeCompetenceFields
  const drifted: KnowledgeEntry = {
    ...afterManual,
    reviewCount: 0,
    masteryScore: 99,
  };
  const synced = synchronizeCompetenceFields(drifted);
  assert.equal(synced.reviewCount, 2);
  assert.equal(synced.competence?.reviewCount, 2);
  assert.equal(synced.masteryScore, computeEffectiveMasteryScore(ensureCompetenceRecord(synced)));
  // Input object was not mutated
  assert.equal(drifted.reviewCount, 0);
  assert.equal(drifted.masteryScore, 99);
});

// E. Alte gespeicherte Einträge bleiben abwärtskompatibel (keine unkontrollierte Änderung beim Laden)
test('E. Alte gespeicherte Einträge werden beim Laden nicht unkontrolliert verändert', () => {
  const legacy: KnowledgeEntry = {
    id: 'legacy_comp_1',
    domain: 'Chemie',
    title: 'Alter Eintrag ohne modeCategory',
    content: 'Säuren geben Protonen ab.',
    category: 'fact',
    confidence: 80,
    status: 'verified',
    source: 'Brønsted-Lehrbuch',
    relatedIds: [],
    origin: 'seed',
    createdAt: '2025-06-01T08:00:00.000Z',
    updatedAt: '2025-06-01T08:00:00.000Z',
    reviewCount: 4,
    masteryScore: 56,
    competence: {
      level: 'applied',
      explainedAt: '2025-06-01T08:00:00.000Z',
      appliedTasks: [],
      verifiedQuizzes: [
        { quizId: 'old_q1', date: '2025-06-02T10:00:00.000Z', score: 82, mode: 'standard' },
        { quizId: 'old_c1', date: '2025-06-01T09:00:00.000Z', score: 80, mode: 'comprehension' },
      ],
      transferEvaluations: [],
      lastReviewedAt: '2025-06-02T10:00:00.000Z',
      reviewCount: 2,
      decayScore: 0.5,
      confidenceGrade: 75,
      mistakesLogged: [],
    },
  };

  const loaded = migrateKnowledgeEntryCompetence(legacy);
  // Existing persisted top-level summary fields remain untouched on load!
  assert.equal(loaded.reviewCount, 4);
  assert.equal(loaded.masteryScore, 56);
  assert.equal(loaded.competence?.level, 'applied');
  assert.equal(loaded.competence?.verifiedQuizzes.length, 2);

  const retention = evaluateRetentionStatus(loaded);
  assert.equal(retention.comprehensionCount, 1);
  assert.equal(retention.quizCount, 1);
  assert.equal(retention.retentionAttemptCount, 0);
  assert.equal(retention.verified, false);
  assert.equal(normalizeQuizMode('standard'), 'quiz');
  assert.equal(normalizeQuizMode('comprehension'), 'comprehension');
  assert.equal(normalizeQuizMode('retention'), 'retention');
});

// F. Zwei erfolgreiche Retention-Prüfungen an unterschiedlichen Tagen werden erkannt
test('F. Zwei erfolgreiche Retention-Prüfungen an unterschiedlichen Tagen werden als Retention-Nachweis erkannt', () => {
  let entry = makeBaseEntry({ createdAt: '2026-01-01T09:00:00.000Z' });
  entry = advanceCompetenceOnEvent(entry, 'comprehension', {
    quizId: 'c_base',
    score: 84,
    eventTimestamp: '2026-01-01T10:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_1',
    mode: 'retention',
    score: 82,
    eventTimestamp: '2026-01-03T10:00:00.000Z',
  });
  const afterOne = evaluateRetentionStatus(entry);
  assert.equal(afterOne.verified, false);
  assert.equal(afterOne.distinctDayCount, 1);
  assert.equal(afterOne.comprehensionCount, 1);
  assert.equal(afterOne.retentionAttemptCount, 1);

  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_2',
    mode: 'retention',
    score: 88,
    eventTimestamp: '2026-01-08T10:00:00.000Z',
  });
  const afterTwo = evaluateRetentionStatus(entry);
  assert.equal(afterTwo.verified, true);
  assert.equal(afterTwo.distinctDayCount, 2);
  assert.deepEqual(afterTwo.passedDays, ['2026-01-03', '2026-01-08']);
  assert.equal(afterTwo.passedCount, 2);
  assert.equal(afterTwo.failedCount, 0);
  // Retention alone does NOT bypass mastered gate (apply & transfer still missing!)
  assert.notEqual(ensureCompetenceRecord(entry).level, 'mastered');
});

// G. Zwei Prüfungen am selben Tag (oder am Baseline-Tag) zählen nicht als langfristiger Retention-Nachweis
test('G. Zwei Retention-Prüfungen am selben Tag oder am Baseline-Tag reichen nicht', () => {
  let sameDay = makeBaseEntry({ createdAt: '2026-01-01T08:00:00.000Z' });
  sameDay = advanceCompetenceOnEvent(sameDay, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_sd1',
    mode: 'retention',
    score: 85,
    eventTimestamp: '2026-01-04T09:00:00.000Z',
  });
  sameDay = advanceCompetenceOnEvent(sameDay, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_sd2',
    mode: 'retention',
    score: 90,
    eventTimestamp: '2026-01-04T19:00:00.000Z',
  });
  const sdStatus = evaluateRetentionStatus(sameDay);
  assert.equal(sdStatus.passedCount, 2);
  assert.equal(sdStatus.distinctDayCount, 1);
  assert.equal(sdStatus.verified, false);

  // Check on exact same day as initial learning/comprehension baseline does not count
  let baselineDay = makeBaseEntry({ createdAt: '2026-01-01T08:00:00.000Z' });
  baselineDay = advanceCompetenceOnEvent(baselineDay, 'comprehension', {
    quizId: 'c_b',
    score: 86,
    eventTimestamp: '2026-01-01T09:00:00.000Z',
  });
  baselineDay = advanceCompetenceOnEvent(baselineDay, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_b0',
    mode: 'retention',
    score: 90,
    eventTimestamp: '2026-01-01T18:00:00.000Z',
  });
  baselineDay = advanceCompetenceOnEvent(baselineDay, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_b1',
    mode: 'retention',
    score: 88,
    eventTimestamp: '2026-01-05T10:00:00.000Z',
  });
  const bdStatus = evaluateRetentionStatus(baselineDay);
  assert.equal(bdStatus.distinctDayCount, 1);
  assert.equal(bdStatus.verified, false);
});

// H. Ein fehlgeschlagener Retention-Test bleibt als Fehler nachvollziehbar
test('H. Fehlgeschlagener Retention-Test wird als ungelöster Fehler protokolliert und stuft Kompetenz zurück', () => {
  let entry = makeBaseEntry({ createdAt: '2026-01-01T08:00:00.000Z' });
  entry = advanceCompetenceOnEvent(entry, 'comprehension', {
    score: 88,
    eventTimestamp: '2026-01-01T09:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'apply', {
    success: true,
    score: 86,
    eventTimestamp: '2026-01-02T09:00:00.000Z',
  });
  assert.equal(ensureCompetenceRecord(entry).level, 'verified');

  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_fail_1',
    mode: 'retention',
    score: 48,
    mistake: 'Verwechslung von kinetischer und potentieller Energie im geschlossenen System.',
    eventTimestamp: '2026-01-06T09:00:00.000Z',
  });

  const comp = ensureCompetenceRecord(entry);
  assert.equal(comp.level, 'applied');
  assert.equal(comp.mistakesLogged.length, 1);
  assert.equal(comp.mistakesLogged[0].resolvedAt, undefined);
  assert.match(comp.mistakesLogged[0].mistake, /kinetischer/);

  const ret = evaluateRetentionStatus(entry);
  assert.equal(ret.failedCount, 1);
  assert.equal(ret.verified, false);
});

// I. Ein späterer erfolgreicher Test löscht frühere Fehler nicht stillschweigend
test('I. Späterer erfolgreicher Quiz-/Retention-Test löscht frühere Fehler nicht und blockiert verified/mastered', () => {
  let entry = makeBaseEntry({ createdAt: '2026-01-01T08:00:00.000Z' });
  entry = advanceCompetenceOnEvent(entry, 'comprehension', {
    score: 88,
    eventTimestamp: '2026-01-01T09:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_fail',
    mode: 'retention',
    score: 40,
    eventTimestamp: '2026-01-03T09:00:00.000Z',
  });
  assert.equal(ensureCompetenceRecord(entry).mistakesLogged.length, 1);

  // Two later passing retention tests + passing apply + passing quiz MUST NOT erase the mistake
  entry = advanceCompetenceOnEvent(entry, 'apply', {
    success: true,
    score: 90,
    eventTimestamp: '2026-01-05T09:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_ok_1',
    mode: 'retention',
    score: 92,
    eventTimestamp: '2026-01-07T09:00:00.000Z',
  });
  entry = advanceCompetenceOnEvent(entry, 'quiz', {
    channel: 'quiz',
    quizId: 'ret_ok_2',
    mode: 'retention',
    score: 94,
    eventTimestamp: '2026-01-12T09:00:00.000Z',
  });

  const comp = ensureCompetenceRecord(entry);
  assert.equal(comp.mistakesLogged.length, 1);
  assert.equal(comp.mistakesLogged[0].resolvedAt, undefined);
  assert.notEqual(comp.level, 'verified');
  assert.notEqual(comp.level, 'mastered');

  const ret = evaluateRetentionStatus(entry);
  assert.equal(ret.failedCount, 1);
  assert.equal(ret.passedCount, 2);
  assert.equal(ret.distinctDayCount, 2);
  assert.equal(ret.verified, true);
  assert.match(ret.reasonDe, /1 frühere Fehlversuche sichtbar/);
});

console.log(`\nALL ${passed}/${passed} Phase 4.4-B tests passed.`);
