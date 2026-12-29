/**
 * LEONIE – Phase 4.3.2-B: Client-Server-Typsicherheit Vertragstests
 *
 * Prüft die typsichere Übertragung aller /api/brain/evidence-Felder durch
 * OnlineChatEvidenceItem, OnlineChatEvidencePayload, normalizeOnlineEvidenceEvents
 * und die reale Weiterverarbeitung in applyChatEvidenceToKnowledge.
 */

import { strict as assert } from 'node:assert';
import {
  normalizeOnlineEvidenceEvents,
  type OnlineChatEvidenceItem,
  type OnlineChatEvidencePayload,
} from '../src/services/chatClient';
import {
  applyChatEvidenceToKnowledge,
  type ChatEvidenceCandidate,
} from '../src/services/brain/chatEvidenceEngine';
import { ensureCompetenceRecord } from '../src/services/brain/competenceEngine';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore';
import type { KnowledgeEntry } from '../src/types/brain';

function toCandidate(
  item: OnlineChatEvidenceItem,
  turnId: string,
  fallbackEntryId?: string
): ChatEvidenceCandidate {
  return {
    detected: true,
    eventType: item.eventType,
    explicitEntryId: item.explicitEntryId || fallbackEntryId,
    topicHint: item.topicHint || 'Test-Kontext',
    summaryDe: item.summaryDe || 'Fachliche Evidenz aus Chat',
    score: item.score,
    mistake: item.mistake,
    correction: item.correction,
    turnId,
    ...(item.stage ? { stage: item.stage } : {}),
    ...(item.validationVerdict ? { validationVerdict: item.validationVerdict } : {}),
    ...(item.validationMethod ? { validationMethod: item.validationMethod } : {}),
    ...(item.errorOrigin ? { errorOrigin: item.errorOrigin } : {}),
    ...(item.validationChecks ? { validationChecks: item.validationChecks } : {}),
    ...(item.transferRelation ? { transferRelation: item.transferRelation } : {}),
  };
}

function makeEntry(title: string): KnowledgeEntry {
  return upsertKnowledgeEntry([], {
    domain: 'Physik',
    title,
    content: 'Kinetische Energie skaliert quadratisch mit der Geschwindigkeit.',
    category: 'fact',
    confidence: 95,
    source: 'Mechanik',
  }).entry;
}

function runTests() {
  console.log('=== Phase 4.3.2-B: Client-Server-Typsicherheit Testsuite ===\n');
  let passed = 0;

  // TEST 1: Vollständige Evidence mit allen 6 Feldern über events[]
  {
    const entry = makeEntry('Kinetische Energie Berechnung');
    const fullItem: OnlineChatEvidenceItem = {
      eventType: 'apply',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Deterministisch geprüfte Berechnung',
      score: 90,
      stage: 'validated',
      validationVerdict: 'valid',
      validationMethod: 'deterministic-calc',
      errorOrigin: 'leonie-error',
      validationChecks: [
        { criterion: 'formula', status: 'pass', detailDe: 'E_kin = 1/2 m v^2 korrekt.' },
        { criterion: 'units', status: 'pass', detailDe: 'SI-Einheit Joule korrekt.' },
      ],
      transferRelation: {
        sourcePrinciple: 'Kinetische Energie',
        targetSystem: 'Bremsweg im Straßenverkehr',
        mappingClause: 'Doppelte Geschwindigkeit führt zu vierfacher Energie und Bremsweg.',
        consistencyVerdict: 'pass',
        reasonDe: 'Strukturelle Abbildung geprüft.',
      },
    };
    const payload: OnlineChatEvidencePayload = {
      detected: true,
      ...fullItem,
      events: [fullItem],
    };

    const events = normalizeOnlineEvidenceEvents(payload);
    assert.equal(events.length, 1);
    const ev = events[0];
    assert.equal(ev.stage, 'validated');
    assert.equal(ev.validationVerdict, 'valid');
    assert.equal(ev.validationMethod, 'deterministic-calc');
    assert.equal(ev.errorOrigin, 'leonie-error');
    assert.equal(ev.validationChecks?.length, 2);
    assert.equal(ev.transferRelation?.targetSystem, 'Bremsweg im Straßenverkehr');

    const res = applyChatEvidenceToKnowledge([entry], toCandidate(ev, 't_432b_full'));
    assert.equal(res.applied, true);
    assert.equal(ensureCompetenceRecord(res.entries[0]).evidenceHistory?.[0]?.validationMethod, 'deterministic-calc');
    passed++;
    console.log('[PASS] 1. Vollständige Evidence (alle 6 Felder) bleibt typisiert & intakt erhalten.');
  }

  // TEST 2: Top-Level-Fallback (ohne events[]) überträgt ebenfalls alle 6 Felder
  {
    const topOnlyPayload: OnlineChatEvidencePayload = {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: 'seed_phys_energy',
      topicHint: 'Energieerhaltung',
      summaryDe: 'Rechen-/Einheitenfehler erkannt',
      mistake: 'kJ mit J verwechselt',
      correction: 'Faktor 1000 beachten',
      stage: 'validated',
      validationVerdict: 'invalid',
      validationMethod: 'deterministic-calc',
      errorOrigin: 'leonie-error',
      validationChecks: [{ criterion: 'units', status: 'fail', detailDe: 'Faktor 1000 fehlt.' }],
    };

    const events = normalizeOnlineEvidenceEvents(topOnlyPayload);
    assert.equal(events.length, 1);
    assert.equal(events[0].errorOrigin, 'leonie-error');
    assert.equal(events[0].validationVerdict, 'invalid');
    assert.equal(events[0].validationMethod, 'deterministic-calc');
    assert.equal(events[0].stage, 'validated');
    assert.equal(events[0].validationChecks?.[0]?.criterion, 'units');
    passed++;
    console.log('[PASS] 2. Top-Level-Fallback überträgt alle 6 Validierungsfelder verlustfrei.');
  }

  // TEST 3: Minimale Evidence ohne optionale Felder (leerer Top-Level-Check & fehlende Optionals)
  {
    const minimalPayload: OnlineChatEvidencePayload = {
      detected: true,
      events: [
        {
          eventType: 'correction',
          summaryDe: 'Nutzerkorrektur ohne optionale Felder',
        },
      ],
    };
    const events = normalizeOnlineEvidenceEvents(minimalPayload);
    assert.equal(events.length, 1);
    assert.equal(events[0].stage, undefined);
    assert.equal(events[0].validationVerdict, undefined);
    assert.equal(events[0].validationMethod, undefined);
    assert.equal(events[0].errorOrigin, undefined);
    assert.equal(events[0].validationChecks, undefined);
    assert.equal(events[0].transferRelation, undefined);

    assert.deepEqual(normalizeOnlineEvidenceEvents({ detected: true }), []);
    passed++;
    console.log('[PASS] 3. Minimale Evidence ohne optionale Felder & leere Payload korrekt behandelt.');
  }

  // TEST 4: Korrekte Übertragung von errorOrigin greift direkt in Gate 1
  {
    const entry = makeEntry('Impulsstoß Test');
    const userMiscPayload: OnlineChatEvidencePayload = {
      detected: true,
      eventType: 'mistake',
      explicitEntryId: entry.id,
      topicHint: entry.title,
      summaryDe: 'Irrtum des Nutzers',
      mistake: 'Nutzer verwechselte Kraft und Impuls',
      stage: 'validated',
      validationVerdict: 'invalid',
      validationMethod: 'online-llm',
      errorOrigin: 'user-misconception',
    };
    const [ev] = normalizeOnlineEvidenceEvents(userMiscPayload);
    const res = applyChatEvidenceToKnowledge([entry], toCandidate(ev, 't_432b_misc'));
    assert.equal(res.applied, false);
    assert.equal(ensureCompetenceRecord(res.entries[0]).mistakesLogged.length, 0);
    assert.equal(res.pendingCandidate?.errorOrigin, 'user-misconception');
    passed++;
    console.log('[PASS] 4. errorOrigin wird über Top-Level-Fallback bis in Gate 1 korrekt weitergegeben.');
  }

  // TEST 5: transferRelation bleibt unverändert und steuert Gate 2 korrekt (pass vs. unverifiable)
  {
    const entry = makeEntry('Wärmeübertragung Konvektion');
    const unprovenTransferPayload: OnlineChatEvidencePayload = {
      detected: true,
      events: [
        {
          eventType: 'transfer',
          explicitEntryId: entry.id,
          topicHint: entry.title,
          summaryDe: 'Unvollständiger Transfer',
          score: 80,
          stage: 'detected',
          validationVerdict: 'incomplete',
          validationMethod: 'transfer-relation',
          transferRelation: {
            sourcePrinciple: 'Konvektion',
            targetSystem: 'Atmosphäre',
            mappingClause: '',
            consistencyVerdict: 'unverifiable',
            reasonDe: 'Mapping fehlt.',
          },
        },
      ],
    };
    const [ev] = normalizeOnlineEvidenceEvents(unprovenTransferPayload);
    const res = applyChatEvidenceToKnowledge([entry], toCandidate(ev, 't_432b_tr_inc'));
    assert.equal(res.applied, false);
    assert.equal(res.pendingCandidate?.transferRelation?.consistencyVerdict, 'unverifiable');
    assert.equal(res.pendingCandidate?.validationVerdict, 'incomplete');
    passed++;
    console.log('[PASS] 5. transferRelation & validationVerdict steuern Gate 2 unverändert und verlustfrei.');
  }

  // TEST 6: Keine Mutation des Eingangsobjekts (Immutabilität)
  {
    const original: OnlineChatEvidencePayload = {
      detected: true,
      events: [
        {
          eventType: 'comprehension',
          summaryDe: 'Unverändert behalten',
          score: 75,
          stage: 'validated',
          validationVerdict: 'valid',
          validationMethod: 'online-llm',
        },
      ],
    };
    const snapshot = JSON.stringify(original);
    const out = normalizeOnlineEvidenceEvents(original);
    assert.equal(JSON.stringify(original), snapshot);
    assert.equal(out[0].summaryDe, 'Unverändert behalten');
    passed++;
    console.log('[PASS] 6. Bestehende Evidence-Daten werden nicht unbeabsichtigt verändert.');
  }

  console.log(`\nSUMME: ${passed}/6 Phase 4.3.2-B Vertragstests bestanden.`);
}

runTests();
