/**
 * LEONIE 4.3.2-E – Pending Evidence Resolution & Brain Integration Tests
 *
 * Exercises the productive domain, persistence, and snapshot functions directly:
 * - resolvePendingEvidenceAssignment
 * - dismissPendingEvidence
 * - restorePendingEvidence
 * - evaluatePendingAssignmentCompatibility
 * - evaluatePendingCompetenceEligibility
 * - appendPendingChatEvidences (+ buildBlockedPendingDedupKeys)
 * - sanitizePendingEvidenceResolutions / loadBrainMeta / saveBrainMeta
 * - createBrainSnapshot / listSnapshots backwards compatibility
 */

import { strict as assert } from 'node:assert';
import type { KnowledgeEntry } from '../src/types/brain.ts';
import type {
  PendingChatEvidence,
  PendingEvidenceResolution,
} from '../src/types/competence.ts';
import {
  appendPendingChatEvidences,
  applyChatEvidenceToKnowledge,
  buildBlockedPendingDedupKeys,
  dismissPendingEvidence,
  evaluatePendingAssignmentCompatibility,
  resolvePendingEvidenceAssignment,
  restorePendingEvidence,
} from '../src/services/brain/chatEvidenceEngine.ts';
import { ensureCompetenceRecord } from '../src/services/brain/competenceEngine.ts';
import {
  BRAIN_META_STORAGE_KEY,
  loadBrainMeta,
  saveBrainMeta,
  sanitizePendingEvidenceResolutions,
} from '../src/services/brain/learningEngine.ts';
import {
  BRAIN_SNAPSHOTS_STORAGE_KEY,
  createBrainSnapshot,
  listSnapshots,
} from '../src/services/brain/safetyGuard.ts';
import { DEFAULT_PERSONALITY } from '../src/utils/storage.ts';

function makeEntry(overrides: Partial<KnowledgeEntry> = {}): KnowledgeEntry {
  return {
    id: 'k_gravitation',
    domain: 'Physik',
    title: 'Gravitation und Zentripetalkraft',
    content: 'Die Gravitationskraft wirkt auf Satelliten als Zentripetalkraft.',
    category: 'fact',
    status: 'verified',
    origin: 'seed',
    confidence: 70,
    source: 'Lehrbuch',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    relatedIds: [],
    ...overrides,
  };
}

function makePending(overrides: Partial<PendingChatEvidence> = {}): PendingChatEvidence {
  return {
    id: 'pev_test_1',
    timestamp: '2026-12-29T00:00:00.000Z',
    assignmentStatus: 'ambiguous',
    eventType: 'comprehension',
    topicHint: 'Gravitation und Zentripetalkraft',
    summaryDe: 'Kausale Erklärung zur Gravitation im Satellitenorbit.',
    reasonDe: 'Mehrdeutige Zuordnung im Chat.',
    dedupKey: 'pending::chat::comprehension::abc123',
    stage: 'validated',
    validationVerdict: 'valid',
    validationMethod: 'causal-heuristic',
    score: 82,
    ...overrides,
  };
}

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
  return {
    store,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    },
  };
}

function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    try {
      fn();
      console.log(`[PASS] ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`[FAIL] ${name}`);
      throw err;
    }
  };

  console.log('=== Phase 4.3.2-E: Pending Evidence Resolution & Brain Integration Tests ===');

  const grav = makeEntry();
  const biology = makeEntry({
    id: 'k_photosynthese',
    domain: 'Biologie',
    title: 'Photosynthese in Chloroplasten',
    content: 'Lichtabhängige Reaktion wandelt Sonnenenergie in ATP um.',
  });
  const refuted = makeEntry({
    id: 'k_aether',
    domain: 'Physik',
    title: 'Äthertheorie der Gravitation',
    content: 'Widerlegte historische Annahme eines Lichtäthers.',
    category: 'refuted',
    status: 'refuted',
  });
  const baseKnowledge = [grav, biology, refuted];

  test('1. Validierte Evidence (comprehension + valid + score) -> validated-applied & protokolliert', () => {
    const pev = makePending();
    const res = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: grav.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'validated-applied');
    assert.equal(res.pendingChatEvidences.length, 0);
    assert.equal(res.pendingEvidenceResolutions.length, 1);
    assert.equal(res.pendingEvidenceResolutions[0].status, 'assigned');
    assert.equal(res.pendingEvidenceResolutions[0].targetEntryId, grav.id);
    assert.ok(res.pendingEvidenceResolutions[0].evidenceId);
    const updatedGrav = res.entries.find((e) => e.id === grav.id)!;
    const comp = ensureCompetenceRecord(updatedGrav);
    assert.equal(comp.understandingProfile?.explainScore, 82);
    assert.equal(comp.evidenceHistory?.length, 1);
  });

  test('2. Validierter mistake (errorOrigin: leonie-error) -> validated-applied in mistakesLogged', () => {
    const pev = makePending({
      id: 'pev_mistake_valid',
      dedupKey: 'pending::chat::mistake::valid1',
      eventType: 'mistake',
      errorOrigin: 'leonie-error',
      validationVerdict: 'invalid',
      mistake: 'Falsches Vorzeichen bei der Zentripetalkraft.',
      correction: 'Kraft zeigt radial nach innen.',
      score: undefined,
    });
    const res = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: grav.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'validated-applied');
    const updatedGrav = res.entries.find((e) => e.id === grav.id)!;
    assert.equal(ensureCompetenceRecord(updatedGrav).mistakesLogged.length, 1);
  });

  test('3. Unvalidierter mistake ohne leonie-error -> linked-only (Gate 1 bleibt wirksam)', () => {
    const pev = makePending({
      id: 'pev_mistake_user',
      dedupKey: 'pending::chat::mistake::user1',
      eventType: 'mistake',
      errorOrigin: 'user-misconception',
      validationVerdict: 'invalid',
      mistake: 'Nutzer-Irrtum zur Schwerkraft.',
      score: undefined,
    });
    const res = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: grav.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'linked-only');
    assert.equal(res.entries, baseKnowledge, 'Knowledge array reference must remain untouched');
    assert.equal(ensureCompetenceRecord(grav).mistakesLogged.length, 0);
  });

  test('4. Unbepunkteter Transfer (Option A) -> linked-only, Kompetenzwerte unverändert', () => {
    const pev = makePending({
      id: 'pev_transfer_noscore',
      dedupKey: 'pending::chat::transfer::noscore1',
      eventType: 'transfer',
      stage: 'detected',
      validationVerdict: 'incomplete',
      validationMethod: 'transfer-relation',
      score: undefined,
      transferRelation: {
        sourcePrinciple: 'Gravitation',
        targetSystem: 'Mars-Orbit',
        mappingClause: 'Auch im Mars-Orbit krümmt Gravitation die Bahn.',
        consistencyVerdict: 'unverifiable',
        reasonDe: 'Nicht deterministisch bestätigt.',
      },
    });
    const before = ensureCompetenceRecord(grav);
    const res = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: grav.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'linked-only');
    assert.equal(res.entries, baseKnowledge);
    const after = ensureCompetenceRecord(res.entries[0]);
    assert.equal(after.level, before.level);
    assert.equal(after.confidenceGrade, before.confidenceGrade);
    assert.equal(after.reviewCount, before.reviewCount);
    assert.equal(after.understandingProfile?.transferScore ?? null, null);
  });

  test('5. Ungeprüfte correction löst KEINE Kompetenzsteigerung oder Fehlerauflösung aus (linked-only)', () => {
    // Seed an unresolved mistake on grav first
    const withMistake = applyChatEvidenceToKnowledge(baseKnowledge, {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: grav.id,
      topicHint: grav.title,
      summaryDe: 'Vorzeichenfehler',
      mistake: 'Falsches Vorzeichen',
      correction: 'Korrigieren',
      errorOrigin: 'leonie-error',
    });
    assert.equal(withMistake.applied, true);
    const gravWithErr = withMistake.entries.find((e) => e.id === grav.id)!;
    const before = ensureCompetenceRecord(gravWithErr);
    assert.equal(before.mistakesLogged.filter((m) => !m.resolvedAt).length, 1);

    const pev = makePending({
      id: 'pev_corr_unverified',
      dedupKey: 'pending::chat::correction::unv1',
      eventType: 'correction',
      stage: 'detected',
      validationVerdict: 'incomplete',
      correction: 'Nutzer korrigierte Vorzeichen.',
      score: undefined,
    });
    const res = resolvePendingEvidenceAssignment({
      knowledge: withMistake.entries,
      pendingId: pev.id,
      targetEntryId: grav.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'linked-only');
    assert.equal(res.entries, withMistake.entries);
    const after = ensureCompetenceRecord(res.entries.find((e) => e.id === grav.id)!);
    assert.equal(after.level, before.level);
    assert.equal(after.confidenceGrade, before.confidenceGrade);
    assert.equal(after.reviewCount, before.reviewCount);
    assert.equal(after.mistakesLogged.filter((m) => !m.resolvedAt).length, 1);
  });

  test('6. Widerlegter Eintrag (refuted) ist als positives Ziel gesperrt', () => {
    const pev = makePending({
      id: 'pev_refuted_target',
      dedupKey: 'pending::chat::comprehension::ref1',
    });
    const compat = evaluatePendingAssignmentCompatibility(pev, refuted);
    assert.equal(compat.status, 'blocked');
    const res = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: refuted.id,
      pendingList: [pev],
      resolutions: [],
      allowWeakMatch: true,
    });
    assert.equal(res.ok, false);
    assert.equal(res.compatibility?.status, 'blocked');
    assert.equal(res.pendingChatEvidences.length, 1);
  });

  test('7. Unpassender Eintrag (weak) erfordert ausdrückliche Bestätigung (allowWeakMatch)', () => {
    const pev = makePending({
      id: 'pev_weak_target',
      dedupKey: 'pending::chat::comprehension::weak1',
    });
    const blocked = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: biology.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.requiresConfirmation, true);
    assert.equal(blocked.pendingChatEvidences.length, 1);

    const confirmed = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: biology.id,
      pendingList: [pev],
      resolutions: [],
      allowWeakMatch: true,
    });
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.pendingChatEvidences.length, 0);
  });

  test('8. Verwerfen entfernt nur den einen Eintrag und verhindert erneutes Auftauchen via dedupKey', () => {
    const pevA = makePending({ id: 'pev_a', dedupKey: 'pending::chat::comprehension::aaa' });
    const pevB = makePending({ id: 'pev_b', dedupKey: 'pending::chat::comprehension::bbb' });
    const dismissed = dismissPendingEvidence({
      pendingId: pevA.id,
      pendingList: [pevA, pevB],
      resolutions: [],
      reasonDe: 'Irrelevante Doppelantwort.',
    });
    assert.equal(dismissed.ok, true);
    assert.deepEqual(
      dismissed.pendingChatEvidences.map((p) => p.id),
      [pevB.id]
    );
    assert.equal(dismissed.pendingEvidenceResolutions.length, 1);
    assert.equal(dismissed.pendingEvidenceResolutions[0].outcome, 'dismissed');

    // Re-extraction with identical dedupKey must be blocked!
    const blockedKeys = buildBlockedPendingDedupKeys(dismissed.pendingEvidenceResolutions);
    const readded = appendPendingChatEvidences(
      dismissed.pendingChatEvidences,
      [makePending({ id: 'pev_a_new_id', dedupKey: pevA.dedupKey })],
      40,
      blockedKeys
    );
    assert.equal(readded.added.length, 0);
    assert.deepEqual(
      readded.items.map((p) => p.id),
      [pevB.id]
    );
  });

  test('9. Doppelte Zuordnung wird sowohl über resolutions als auch evidenceHistory verhindert', () => {
    const pev = makePending({ id: 'pev_dup', dedupKey: 'pending::chat::comprehension::dup9' });
    const first = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pev.id,
      targetEntryId: grav.id,
      pendingList: [pev],
      resolutions: [],
    });
    assert.equal(first.ok, true);

    // Try assigning a second pending item with the same dedupKey
    const dupPev = makePending({ id: 'pev_dup_2', dedupKey: pev.dedupKey });
    const second = resolvePendingEvidenceAssignment({
      knowledge: first.entries,
      pendingId: dupPev.id,
      targetEntryId: grav.id,
      pendingList: [dupPev],
      resolutions: first.pendingEvidenceResolutions,
    });
    assert.equal(second.ok, false);
    assert.equal(second.duplicate, true);
  });

  test('10. Restore stellt dismissed & linked-only wieder her, blockiert validated-applied', () => {
    const pevD = makePending({ id: 'pev_d', dedupKey: 'pending::chat::comprehension::ddd' });
    const dis = dismissPendingEvidence({
      pendingId: pevD.id,
      pendingList: [pevD],
      resolutions: [],
    });
    const restoredD = restorePendingEvidence({
      resolutionId: dis.resolution!.id,
      pendingList: dis.pendingChatEvidences,
      resolutions: dis.pendingEvidenceResolutions,
    });
    assert.equal(restoredD.ok, true);
    assert.equal(restoredD.pendingChatEvidences.length, 1);
    assert.equal(restoredD.pendingEvidenceResolutions.length, 0);

    const pevV = makePending({ id: 'pev_v', dedupKey: 'pending::chat::comprehension::vvv' });
    const applied = resolvePendingEvidenceAssignment({
      knowledge: baseKnowledge,
      pendingId: pevV.id,
      targetEntryId: grav.id,
      pendingList: [pevV],
      resolutions: [],
    });
    const blockedRestore = restorePendingEvidence({
      resolutionId: applied.resolution!.id,
      pendingList: applied.pendingChatEvidences,
      resolutions: applied.pendingEvidenceResolutions,
    });
    assert.equal(blockedRestore.ok, false);
    assert.equal(blockedRestore.pendingEvidenceResolutions.length, 1);
    assert.ok(blockedRestore.reasonDe.includes('Schnappschuss'));
  });

  test('11. Persistenz-Roundtrip (loadBrainMeta/saveBrainMeta) & Snapshot-Abwärtskompatibilität', () => {
    const ls = installMockLocalStorage();
    try {
      const pev = makePending({ id: 'pev_p', dedupKey: 'pending::chat::comprehension::ppp' });
      const dis = dismissPendingEvidence({
        pendingId: pev.id,
        pendingList: [pev],
        resolutions: [],
        reasonDe: 'Persistenztest',
      });
      const meta = loadBrainMeta();
      meta.pendingChatEvidences = dis.pendingChatEvidences;
      meta.pendingEvidenceResolutions = dis.pendingEvidenceResolutions;
      assert.equal(saveBrainMeta(meta), true);
      assert.ok(ls.store.has(BRAIN_META_STORAGE_KEY));

      const reloaded = loadBrainMeta();
      assert.equal(reloaded.pendingEvidenceResolutions?.length, 1);
      assert.equal(reloaded.pendingEvidenceResolutions?.[0].dedupKey, pev.dedupKey);
      assert.equal(reloaded.pendingEvidenceResolutions?.[0].original.id, pev.id);

      // Snapshot containing pendingEvidenceResolutions
      const snapRes = createBrainSnapshot(
        'Test E',
        baseKnowledge,
        [],
        [],
        [],
        [],
        DEFAULT_PERSONALITY,
        {
          pendingChatEvidences: [],
          pendingEvidenceResolutions: reloaded.pendingEvidenceResolutions,
        }
      );
      assert.equal(snapRes.snapshot.pendingEvidenceResolutions?.length, 1);

      // Old legacy snapshot without pendingEvidenceResolutions must remain readable
      const legacySnap = { ...snapRes.snapshot };
      delete (legacySnap as { pendingEvidenceResolutions?: PendingEvidenceResolution[] })
        .pendingEvidenceResolutions;
      ls.store.set(BRAIN_SNAPSHOTS_STORAGE_KEY, JSON.stringify([legacySnap]));
      const listed = listSnapshots();
      assert.equal(listed.length, 1);
      assert.equal(listed[0].pendingEvidenceResolutions, undefined);

      // Sanitizer drops malformed items safely
      const sanitized = sanitizePendingEvidenceResolutions([
        null,
        { id: 'broken' },
        dis.resolution,
      ]);
      assert.equal(sanitized.length, 1);
    } finally {
      ls.restore();
    }
  });

  console.log(`SUMME: ${passed}/11 Phase 4.3.2-E Tests bestanden.`);
}

runTests();
