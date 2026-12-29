/**
 * LEONIE – Phase 4.3.2-C: Online-Fallback-Regel Tests
 *
 * Prüft:
 * 1. Reale Rückgabewerte und Fehlerpfade von extractChatEvidenceOnline (mit stubbed fetch).
 * 2. Exakte Fallback-Entscheidung aus src/App.tsx (Fälle A, B, C, D + fehlendes degraded-Feld).
 * 3. Keine doppelte Verarbeitung derselben Evidence bei detected: true.
 */

import { strict as assert } from 'node:assert';
import {
  extractChatEvidenceOnline,
  normalizeOnlineEvidenceEvents,
  type OnlineChatEvidencePayload,
} from '../src/services/chatClient';
import {
  applyChatEvidenceBatchToKnowledge,
  extractLocalChatEvidences,
  type ChatEvidenceCandidate,
} from '../src/services/brain/chatEvidenceEngine';
import { ensureCompetenceRecord } from '../src/services/brain/competenceEngine';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore';

// Spiegelt die implementierte Entscheidung in src/App.tsx (runChatToBrainEvidencePipeline)
function evaluateFallback(
  allowOnline: boolean,
  onlineEv: OnlineChatEvidencePayload | null
): { shouldRunLocalFallback: boolean; usedLocalFallback: boolean; useOnlineEvents: boolean } {
  if (!allowOnline) {
    return { shouldRunLocalFallback: true, usedLocalFallback: false, useOnlineEvents: false };
  }
  if (onlineEv === null) {
    return { shouldRunLocalFallback: true, usedLocalFallback: true, useOnlineEvents: false };
  }
  if (onlineEv.detected === true) {
    return { shouldRunLocalFallback: false, usedLocalFallback: false, useOnlineEvents: true };
  }
  if (onlineEv.degraded === true) {
    return { shouldRunLocalFallback: true, usedLocalFallback: true, useOnlineEvents: false };
  }
  return { shouldRunLocalFallback: false, usedLocalFallback: false, useOnlineEvents: false };
}

async function withMockedWindowAndFetch<T>(
  fetchImpl: typeof fetch,
  fn: () => Promise<T>
): Promise<T> {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevFetch = globalThis.fetch;
  (globalThis as { window?: unknown }).window = {
    location: { origin: 'http://localhost:3000' },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
}

async function runTests() {
  console.log('=== Phase 4.3.2-C: Online-Fallback-Regel Testsuite ===\n');
  let passed = 0;

  const entry = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Zentripetalkraft bei Satellitenbahnen',
    content: 'Im Inertialsystem wirkt Gravitation als Zentripetalkraft auf Satelliten.',
    category: 'fact',
    confidence: 95,
    source: 'Mechanik',
  }).entry;

  const userMsg = 'Warum bleibt der Satellit im Orbit?';
  const replyMsg = 'Die Zentrifugalkraft hält den Satelliten dauerhaft im Inertialsystem im Gleichgewicht.';

  // TEST 1 (Fall C): detected: true mit Events -> Verarbeitung, KEIN lokaler Fallback, keine Doppelung
  {
    const onlinePayload: OnlineChatEvidencePayload = {
      detected: true,
      events: [
        {
          eventType: 'mistake',
          explicitEntryId: entry.id,
          topicHint: entry.title,
          summaryDe: 'Zentrifugalkraft fälschlich als reale Haltekraft',
          mistake: 'Zentrifugalkraft im Inertialsystem',
          errorOrigin: 'leonie-error',
          stage: 'validated',
          validationVerdict: 'invalid',
          validationMethod: 'online-llm',
        },
      ],
    };

    const resOnline = await withMockedWindowAndFetch(
      async () => new Response(JSON.stringify(onlinePayload), { status: 200 }),
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    const decision = evaluateFallback(true, resOnline);
    assert.equal(decision.useOnlineEvents, true);
    assert.equal(decision.shouldRunLocalFallback, false);
    assert.equal(decision.usedLocalFallback, false);

    const candidates: ChatEvidenceCandidate[] = normalizeOnlineEvidenceEvents(resOnline!).map((item) => ({
      detected: true,
      eventType: item.eventType,
      explicitEntryId: item.explicitEntryId,
      topicHint: item.topicHint || entry.title,
      summaryDe: item.summaryDe || 'Test',
      mistake: item.mistake,
      errorOrigin: item.errorOrigin,
      stage: item.stage,
      validationVerdict: item.validationVerdict,
      validationMethod: item.validationMethod,
      turnId: 't_432c_1',
    }));
    const batch = applyChatEvidenceBatchToKnowledge([entry], candidates);
    assert.equal(batch.appliedResults.length, 1);
    assert.equal(ensureCompetenceRecord(batch.entries[0]).mistakesLogged.length, 1);
    passed++;
    console.log('[PASS] 1. Fall C: detected=true verarbeitet nur Online-Events, kein lokaler Fallback, keine Doppelung.');
  }

  // TEST 2 (Fall B): detected: false, degraded: false -> KEIN lokaler Fallback
  {
    const resOnline = await withMockedWindowAndFetch(
      async () => new Response(JSON.stringify({ detected: false, degraded: false, events: [] }), { status: 200 }),
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    const decision = evaluateFallback(true, resOnline);
    assert.equal(decision.useOnlineEvents, false);
    assert.equal(decision.shouldRunLocalFallback, false);
    assert.equal(decision.usedLocalFallback, false);
    passed++;
    console.log('[PASS] 2. Fall B: detected=false, degraded=false respektiert bewusste Online-Ablehnung.');
  }

  // TEST 3 (Fall B – fehlendes degraded-Feld): detected: false ohne degraded -> KEIN lokaler Fallback
  {
    const resOnline = await withMockedWindowAndFetch(
      async () => new Response(JSON.stringify({ detected: false, events: [] }), { status: 200 }),
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    const decision = evaluateFallback(true, resOnline);
    assert.equal(decision.shouldRunLocalFallback, false);
    assert.equal(decision.usedLocalFallback, false);

    // Auch bei leerer Payload ohne detected/degraded kein pauschaler Fallback
    const missingBoth = evaluateFallback(true, {} as OnlineChatEvidencePayload);
    assert.equal(missingBoth.shouldRunLocalFallback, false);
    assert.equal(missingBoth.usedLocalFallback, false);
    passed++;
    console.log('[PASS] 3. Fehlendes degraded-Feld wird nicht als technischer Ausfall interpretiert.');
  }

  // TEST 4 (Fall A): detected: false, degraded: true -> lokaler Fallback erlaubt
  {
    const resOnline = await withMockedWindowAndFetch(
      async () => new Response(JSON.stringify({ detected: false, degraded: true, events: [] }), { status: 200 }),
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    const decision = evaluateFallback(true, resOnline);
    assert.equal(decision.shouldRunLocalFallback, true);
    assert.equal(decision.usedLocalFallback, true);

    const localCandidates = extractLocalChatEvidences(userMsg, replyMsg, [entry], {
      explicitEntryId: entry.id,
      turnId: 't_432c_degraded',
    });
    assert.equal(localCandidates.length, 1);
    assert.equal(localCandidates[0].eventType, 'mistake');
    assert.equal(localCandidates[0].errorOrigin, 'leonie-error');
    passed++;
    console.log('[PASS] 4. Fall A: detected=false, degraded=true erlaubt lokalen Fallback korrekt.');
  }

  // TEST 5 (Fall D): HTTP-500, Netzwerkfehler und null-Antwort -> degraded: true -> lokaler Fallback
  {
    const http500 = await withMockedWindowAndFetch(
      async () => new Response('Server error', { status: 500 }),
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    assert.equal(http500?.detected, false);
    assert.equal(http500?.degraded, true);
    assert.equal(evaluateFallback(true, http500).shouldRunLocalFallback, true);

    const netErr = await withMockedWindowAndFetch(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    assert.equal(netErr?.detected, false);
    assert.equal(netErr?.degraded, true);
    assert.equal(evaluateFallback(true, netErr).shouldRunLocalFallback, true);

    const nullBody = await withMockedWindowAndFetch(
      async () => new Response('null', { status: 200 }),
      () => extractChatEvidenceOnline(userMsg, replyMsg, [{ id: entry.id, title: entry.title, domain: entry.domain }])
    );
    assert.equal(nullBody?.detected, false);
    assert.equal(nullBody?.degraded, true);
    assert.equal(evaluateFallback(true, nullBody).shouldRunLocalFallback, true);

    const directNull = evaluateFallback(true, null);
    assert.equal(directNull.shouldRunLocalFallback, true);
    assert.equal(directNull.usedLocalFallback, true);
    passed++;
    console.log('[PASS] 5. Fall D: HTTP-Fehler, Netzwerkfehler und null-Antwort lösen Fallback kontrolliert aus.');
  }

  // TEST 6: detected: true mit leerem events[] -> kein stiller lokaler Fallback / keine Doppelung
  {
    const emptyDetected = evaluateFallback(true, { detected: true, events: [] });
    assert.equal(emptyDetected.useOnlineEvents, true);
    assert.equal(emptyDetected.shouldRunLocalFallback, false);
    assert.deepEqual(normalizeOnlineEvidenceEvents({ detected: true, events: [] }), []);

    // Offline-Modus (allowOnline=false): lokaler Pfad aktiv, nicht als Online-Degradation markiert
    const offline = evaluateFallback(false, null);
    assert.equal(offline.shouldRunLocalFallback, true);
    assert.equal(offline.usedLocalFallback, false);
    passed++;
    console.log('[PASS] 6. detected=true mit leerem events[] blockiert lokalen Fallback; Offline-Pfad bleibt intakt.');
  }

  console.log(`\nSUMME: ${passed}/6 Phase 4.3.2-C Online-Fallback-Tests bestanden.`);
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
