/**
 * LEONIE – Phase 4.3.2-A: Chat-to-Brain Gate-1-Härtung Tests
 *
 * Verifiziert fail-closed errorOrigin-Isolation in applyChatEvidenceToKnowledge
 * und Erhalt der Pending-, Deduplizierungs- und Event-Pfade.
 */

import { strict as assert } from 'node:assert';
import {
  appendPendingChatEvidences,
  applyChatEvidenceBatchToKnowledge,
  applyChatEvidenceToKnowledge,
  extractLocalChatEvidence,
  type ChatEvidenceCandidate,
} from '../src/services/brain/chatEvidenceEngine';
import { ensureCompetenceRecord } from '../src/services/brain/competenceEngine';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore';
import type { KnowledgeEntry } from '../src/types/brain';

function makeEntry(): KnowledgeEntry {
  return upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Zentripetalkraft bei Satellitenbahnen',
    content: 'Im Inertialsystem wirkt Gravitation als Zentripetalkraft auf Satelliten.',
    category: 'fact',
    confidence: 95,
    source: 'Mechanik',
  }).entry;
}

function runTests() {
  console.log('=== Phase 4.3.2-A: Gate-1-Härtung Testsuite ===\n');
  let passed = 0;

  // TEST 1: errorOrigin === 'leonie-error' wird weiterhin verarbeitet
  {
    const entry = makeEntry();
    const res = applyChatEvidenceToKnowledge([entry], {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Leonie verwechselte Zentripetal- und Zentrifugalkraft',
      mistake: 'Zentrifugalkraft als reale Haltekraft im Inertialsystem bezeichnet',
      correction: 'Nur die Gravitation wirkt als Zentripetalkraft.',
      errorOrigin: 'leonie-error',
      turnId: 't_432a_ok',
    });
    const comp = ensureCompetenceRecord(res.entries[0]);
    assert.equal(res.applied, true);
    assert.equal(res.assignmentStatus, 'matched');
    assert.equal(comp.mistakesLogged.length, 1);
    assert.equal(res.pendingCandidate, undefined);
    passed++;
    console.log('[PASS] 1. errorOrigin="leonie-error" wird weiterhin in mistakesLogged gespeichert.');
  }

  // TEST 2: errorOrigin === undefined wird NICHT als Leonie-Fehler gespeichert und landet in pendingCandidate
  {
    const entry = makeEntry();
    const res = applyChatEvidenceToKnowledge([entry], {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Fehler ohne deklarierte Ursache',
      mistake: 'Unklare Fehlerquelle bei Bahnbeschreibung',
      errorOrigin: undefined,
      turnId: 't_432a_undef',
    });
    const comp = ensureCompetenceRecord(res.entries[0]);
    assert.equal(res.applied, false);
    assert.equal(comp.mistakesLogged.length, 0);
    assert.ok(res.pendingCandidate, 'Zurückgestelltes Ereignis muss in pendingCandidate erhalten bleiben');
    assert.equal(res.pendingCandidate.eventType, 'mistake');
    assert.equal(res.pendingCandidate.stage, 'detected');
    passed++;
    console.log('[PASS] 2. errorOrigin=undefined wird abgewiesen und sicher zurückgestellt (stage=detected).');
  }

  // TEST 3: errorOrigin === null (Laufzeitwert) wird NICHT als Leonie-Fehler gespeichert
  {
    const entry = makeEntry();
    const nullOriginCandidate = {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Fehler mit null als Ursache',
      mistake: 'Fehlerquelle null',
      errorOrigin: null,
      turnId: 't_432a_null',
    } as unknown as ChatEvidenceCandidate;

    const res = applyChatEvidenceToKnowledge([entry], nullOriginCandidate);
    const comp = ensureCompetenceRecord(res.entries[0]);
    assert.equal(res.applied, false);
    assert.equal(comp.mistakesLogged.length, 0);
    assert.ok(res.pendingCandidate, 'Null-Origin-Ereignis muss als pendingCandidate erhalten bleiben');
    assert.equal(res.pendingCandidate.stage, 'detected');
    assert.equal(res.pendingCandidate.errorOrigin, undefined);
    passed++;
    console.log('[PASS] 3. errorOrigin=null wird abgewiesen und sicher zurückgestellt.');
  }

  // TEST 4: errorOrigin === 'user-error' (fremder Stringwert zur Laufzeit) wird NICHT als Leonie-Fehler gespeichert
  {
    const entry = makeEntry();
    const userErrCandidate = {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Nutzerfehler darf kein Leonie-Fehler werden',
      mistake: 'Nutzer verwechselte Kraft und Energie',
      errorOrigin: 'user-error',
      turnId: 't_432a_user_err',
    } as unknown as ChatEvidenceCandidate;

    const res = applyChatEvidenceToKnowledge([entry], userErrCandidate);
    const comp = ensureCompetenceRecord(res.entries[0]);
    assert.equal(res.applied, false);
    assert.equal(comp.mistakesLogged.length, 0);
    assert.ok(res.pendingCandidate);
    assert.equal(res.pendingCandidate.stage, 'validated');
    assert.equal(res.reasonDe.includes('user-error'), true);
    passed++;
    console.log('[PASS] 4. errorOrigin="user-error" wird abgewiesen und sicher zurückgestellt.');
  }

  // TEST 5: errorOrigin === 'user-misconception' wird ebenfalls abgewiesen & zurückgestellt
  {
    const entry = makeEntry();
    const res = applyChatEvidenceToKnowledge([entry], {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Fehlannahme des Nutzers',
      mistake: 'Nutzer dachte Zentrifugalkraft sei reale Kraft im Inertialsystem',
      errorOrigin: 'user-misconception',
      turnId: 't_432a_user_misc',
    });
    const comp = ensureCompetenceRecord(res.entries[0]);
    assert.equal(res.applied, false);
    assert.equal(comp.mistakesLogged.length, 0);
    assert.ok(res.pendingCandidate);
    assert.equal(res.pendingCandidate.errorOrigin, 'user-misconception');
    passed++;
    console.log('[PASS] 5. errorOrigin="user-misconception" wird niemals als Leonie-Fehler verbucht.');
  }

  // TEST 6: Zurückgestellte Ereignisse gehen in Batch + appendPendingChatEvidences nicht verloren & sind dedupliziert
  {
    const entry = makeEntry();
    const c1: ChatEvidenceCandidate = {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Ohne Origin gespeichert',
      mistake: 'Fehlende Origin',
      turnId: 't_432a_pending_1',
    };
    const batch1 = applyChatEvidenceBatchToKnowledge([entry], [c1]);
    assert.equal(batch1.appliedResults.length, 0);
    assert.equal(batch1.rejectedResults.length, 1);
    const pending1 = batch1.rejectedResults.map((r) => r.pendingCandidate!).filter(Boolean);
    const merged1 = appendPendingChatEvidences([], pending1);
    assert.equal(merged1.items.length, 1);
    assert.equal(merged1.added.length, 1);

    // Identischer Retry wird per dedupKey nicht doppelt angehängt
    const batch2 = applyChatEvidenceBatchToKnowledge([entry], [c1]);
    const pending2 = batch2.rejectedResults.map((r) => r.pendingCandidate!).filter(Boolean);
    const merged2 = appendPendingChatEvidences(merged1.items, pending2);
    assert.equal(merged2.items.length, 1);
    assert.equal(merged2.added.length, 0);
    passed++;
    console.log('[PASS] 6. Zurückgestellte Ereignisse bleiben erhalten und sind per dedupKey dedupliziert.');
  }

  // TEST 7: Duplikatschutz für gültige leonie-error Mistakes bleibt intakt
  {
    const entry = makeEntry();
    const validMistake: ChatEvidenceCandidate = {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Zentrifugalkraft-Fehler',
      mistake: 'Zentrifugalkraft als reale Kraft behauptet',
      errorOrigin: 'leonie-error',
      turnId: 't_432a_dup_ok',
    };
    const first = applyChatEvidenceToKnowledge([entry], validMistake);
    const second = applyChatEvidenceToKnowledge(first.entries, validMistake);
    assert.equal(first.applied, true);
    assert.equal(second.applied, false);
    assert.equal(second.duplicateSkipped, true);
    assert.equal(ensureCompetenceRecord(second.entries[0]).mistakesLogged.length, 1);
    passed++;
    console.log('[PASS] 7. Duplikatschutz für gültige leonie-error Mistakes funktioniert weiterhin.');
  }

  // TEST 8: End-to-End lokaler Pfad (Mistake -> Nutzerkorrektur) und andere Event-Typen bleiben funktionsfähig
  {
    const entry = makeEntry();
    const mistakeEv = extractLocalChatEvidence(
      'Warum bleibt der Satellit im Orbit?',
      'Die Zentrifugalkraft hält den Satelliten dauerhaft im Inertialsystem im Gleichgewicht.',
      [entry],
      { explicitEntryId: entry.id, turnId: 't_432a_e2e_1' }
    );
    assert.equal(mistakeEv.errorOrigin, 'leonie-error');
    const afterMistake = applyChatEvidenceToKnowledge([entry], mistakeEv);
    assert.equal(afterMistake.applied, true);

    const corrEv = extractLocalChatEvidence(
      'Das stimmt nicht, im Inertialsystem wirkt nur die Gravitation als Zentripetalkraft!',
      'Stimmt, danke für die Richtigstellung.',
      afterMistake.entries,
      { explicitEntryId: entry.id, turnId: 't_432a_e2e_2' }
    );
    const afterCorr = applyChatEvidenceToKnowledge(afterMistake.entries, corrEv);
    assert.equal(afterCorr.applied, true);
    const mistakes = ensureCompetenceRecord(afterCorr.entries[0]).mistakesLogged;
    assert.equal(mistakes.length, 1);
    assert.equal(Boolean(mistakes[0].resolvedAt), true);

    // Validierter comprehension-Event (ohne errorOrigin) bleibt weiterhin funktionsfähig
    const compRes = applyChatEvidenceToKnowledge(afterCorr.entries, {
      detected: true,
      eventType: 'comprehension',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Korrekte kausale Erklärung der Zentripetalkraft',
      score: 82,
      validationVerdict: 'valid',
      turnId: 't_432a_comp_ok',
    });
    assert.equal(compRes.applied, true);
    assert.equal(ensureCompetenceRecord(compRes.entries[0]).understandingProfile?.explainScore, 82);
    passed++;
    console.log('[PASS] 8. Lokaler Mistake→Correction-Pfad und andere Event-Typen (comprehension) bleiben intakt.');
  }

  console.log(`\nSUMME: ${passed}/8 Phase 4.3.2-A Gate-1-Tests bestanden.`);
}

runTests();
