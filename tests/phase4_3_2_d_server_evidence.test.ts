/**
 * LEONIE 4.3.2-D – Server Evidence Validation & IModelProvider Integration Tests
 *
 * Directly exercises the productive server.ts functions:
 * - handleBrainEvidenceRequest (provider integration, availability, error, JSON & incomplete handling)
 * - normalizeBrainEvidenceEvent (conservative deterministic transfer validation, Option A: no LLM score)
 * - Gate-2 integration via applyChatEvidenceBatchToKnowledge (pending preservation)
 */

import { strict as assert } from 'node:assert';
import type express from 'express';
import {
  ModelProviderRegistry,
  type IModelProvider,
  type ModelGenerateOptions,
  type ModelGenerateResult,
} from '../src/services/ai/modelProvider.ts';
import {
  applyChatEvidenceBatchToKnowledge,
  type ChatEvidenceCandidate,
} from '../src/services/brain/chatEvidenceEngine.ts';
import { SEED_KNOWLEDGE } from '../src/services/brain/seedKnowledge.ts';
import {
  handleBrainEvidenceRequest,
  normalizeBrainEvidenceEvent,
} from '../server.ts';

class MockEvidenceProvider implements IModelProvider {
  public readonly providerName = 'mock-evidence-provider';
  public available: boolean;
  public calls: ModelGenerateOptions[] = [];
  private responder: (options: ModelGenerateOptions) => Promise<ModelGenerateResult>;

  constructor(
    available: boolean,
    responder: (options: ModelGenerateOptions) => Promise<ModelGenerateResult>
  ) {
    this.available = available;
    this.responder = responder;
  }

  isAvailable(): boolean {
    return this.available;
  }

  async generate(options: ModelGenerateOptions & { stream: true }): Promise<AsyncIterable<any>>;
  async generate(
    options: ModelGenerateOptions & { stream?: false | undefined }
  ): Promise<ModelGenerateResult>;
  async generate(options: ModelGenerateOptions): Promise<ModelGenerateResult | AsyncIterable<any>> {
    this.calls.push(options);
    return this.responder(options);
  }
}

async function invokeEvidenceEndpoint(body: Record<string, unknown>): Promise<Record<string, any>> {
  let payload: Record<string, any> | undefined;
  const req = { body } as express.Request;
  const res = {
    json(data: Record<string, any>) {
      payload = data;
      return res;
    },
    status() {
      return res;
    },
  } as unknown as express.Response;
  await handleBrainEvidenceRequest(req, res);
  assert.ok(payload, 'Response payload must be sent');
  return payload;
}

const VALID_CANDIDATES = [
  { id: 'seed_phys_angular_momentum', title: 'Drehimpulserhaltung', domain: 'Physik' },
  { id: 'seed_phys_gravity', title: 'Gravitation / Zentripetalkraft', domain: 'Physik' },
  { id: 'seed_chem_kinetics', title: 'Reaktionskinetik 1. Ordnung', domain: 'Chemie' },
];

const VALID_IDS = new Set(VALID_CANDIDATES.map((c) => c.id));

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    try {
      await fn();
      console.log(`[PASS] ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`[FAIL] ${name}`);
      throw err;
    }
  };

  console.log('=== Phase 4.3.2-D: Server Evidence Validation & IModelProvider Tests ===');

  // --- PROVIDER INTEGRATION ---

  await test('1. Provider verfügbar: nutzt ModelProviderRegistry direkt mit Schema & liest outputText', async () => {
    const mock = new MockEvidenceProvider(true, async (opts) => ({
      outputText: JSON.stringify({
        detected: true,
        eventType: 'comprehension',
        matchedEntryId: 'seed_phys_gravity',
        topicHint: 'Gravitation',
        summaryDe: 'Kausale Erklärung zur Gravitation im Orbit.',
        score: 74,
        events: [
          {
            eventType: 'comprehension',
            matchedEntryId: 'seed_phys_gravity',
            topicHint: 'Gravitation',
            summaryDe: 'Kausale Erklärung zur Gravitation im Orbit.',
            score: 74,
          },
        ],
      }),
      modelUsed: opts.model,
    }));
    ModelProviderRegistry.setProvider(mock);
    try {
      const res = await invokeEvidenceEndpoint({
        userMessage: 'Warum bleibt ein Satellit im Orbit?',
        assistantReply: 'Die Gravitation wirkt als Zentripetalkraft und krümmt die Bahn.',
        knowledgeCandidates: VALID_CANDIDATES,
      });
      assert.equal(mock.calls.length, 1);
      assert.equal(mock.calls[0].store, false);
      assert.equal(Boolean(mock.calls[0].systemInstruction), true);
      assert.equal(Boolean(mock.calls[0].responseFormat), true);
      assert.equal(typeof mock.calls[0].input, 'string');
      assert.equal(res.detected, true);
      assert.equal(res.degraded, undefined);
      assert.equal(res.events.length, 1);
      assert.equal(res.events[0].eventType, 'comprehension');
      assert.equal(res.events[0].explicitEntryId, 'seed_phys_gravity');
      assert.equal(res.events[0].score, 74);
      assert.equal(res.events[0].validationVerdict, 'valid');
    } finally {
      ModelProviderRegistry.resetToDefault();
    }
  });

  await test('2. Provider nicht verfügbar: liefert degraded: true ohne generate()-Aufruf', async () => {
    const mock = new MockEvidenceProvider(false, async () => {
      throw new Error('Must not be called when unavailable');
    });
    ModelProviderRegistry.setProvider(mock);
    try {
      const res = await invokeEvidenceEndpoint({
        userMessage: 'Erkläre Drehimpulserhaltung.',
        assistantReply: 'Der Drehimpuls bleibt bei fehlendem Drehmoment erhalten.',
        knowledgeCandidates: VALID_CANDIDATES,
      });
      assert.deepEqual(res, { detected: false, events: [], degraded: true });
      assert.equal(mock.calls.length, 0);
    } finally {
      ModelProviderRegistry.resetToDefault();
    }
  });

  await test('3. Modellfehler: generate() wirft Fehler -> degraded: true', async () => {
    const mock = new MockEvidenceProvider(true, async () => {
      throw new Error('Simulated provider outage');
    });
    ModelProviderRegistry.setProvider(mock);
    try {
      const res = await invokeEvidenceEndpoint({
        userMessage: 'Erkläre Gravitation.',
        assistantReply: 'Massen ziehen einander gemäß dem Gravitationsgesetz an.',
        knowledgeCandidates: VALID_CANDIDATES,
      });
      assert.equal(mock.calls.length, 1);
      assert.deepEqual(res, { detected: false, events: [], degraded: true });
    } finally {
      ModelProviderRegistry.resetToDefault();
    }
  });

  await test('4. Fehlerhafte JSON-Antwort -> detected: false, events: [] (nicht degraded)', async () => {
    const mock = new MockEvidenceProvider(true, async (opts) => ({
      outputText: '{broken-json',
      modelUsed: opts.model,
    }));
    ModelProviderRegistry.setProvider(mock);
    try {
      const res = await invokeEvidenceEndpoint({
        userMessage: 'Erkläre Gravitation.',
        assistantReply: 'Massen ziehen einander gemäß dem Gravitationsgesetz an.',
        knowledgeCandidates: VALID_CANDIDATES,
      });
      assert.deepEqual(res, { detected: false, events: [] });
      assert.equal('degraded' in res, false);
    } finally {
      ModelProviderRegistry.resetToDefault();
    }
  });

  await test('5. Unvollständige JSON-Antwort (detected: true ohne gültiges Event) -> detected: false, events: []', async () => {
    const mock = new MockEvidenceProvider(true, async (opts) => ({
      outputText: JSON.stringify({
        detected: true,
        eventType: 'none',
        matchedEntryId: '',
        topicHint: '',
        summaryDe: '',
        events: [],
      }),
      modelUsed: opts.model,
    }));
    ModelProviderRegistry.setProvider(mock);
    try {
      const res = await invokeEvidenceEndpoint({
        userMessage: 'Erkläre Gravitation.',
        assistantReply: 'Massen ziehen einander gemäß dem Gravitationsgesetz an.',
        knowledgeCandidates: VALID_CANDIDATES,
      });
      assert.deepEqual(res, { detected: false, events: [] });
    } finally {
      ModelProviderRegistry.resetToDefault();
    }
  });

  // --- CONSERVATIVE TRANSFER VALIDATION (OPTION A) ---

  await test('6. Deterministisch bestätigter Transfer: pass/valid/validated, aber KEIN LLM-Score (Option A)', async () => {
    const userMessage =
      'Kann man die Drehimpulserhaltung auf eine Ellipsenbahn und das Perigäum übertragen?';
    const assistantReply =
      'Ja, genauso wie ein Eiskunstläufer bleibt der Drehimpuls auf der Ellipsenbahn erhalten: Im Perigäum führt ein kleinerer Radius dazu, dass die Bahngeschwindigkeit steigt.';
    const mock = new MockEvidenceProvider(true, async (opts) => ({
      outputText: JSON.stringify({
        detected: true,
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_angular_momentum',
        topicHint: 'Drehimpulserhaltung',
        summaryDe: 'Übertragung der Drehimpulserhaltung auf die Ellipsenbahn.',
        score: 91,
        sourcePrinciple: 'Drehimpulserhaltung',
        targetSystem: 'Planeten-/Ellipsenbahn',
        mappingClause:
          'Im Perigäum führt ein kleinerer Radius bei konstantem Drehimpuls dazu, dass die Geschwindigkeit steigt.',
        events: [
          {
            eventType: 'transfer',
            matchedEntryId: 'seed_phys_angular_momentum',
            topicHint: 'Drehimpulserhaltung',
            summaryDe: 'Übertragung der Drehimpulserhaltung auf die Ellipsenbahn.',
            score: 91,
            sourcePrinciple: 'Drehimpulserhaltung',
            targetSystem: 'Planeten-/Ellipsenbahn',
            mappingClause:
              'Im Perigäum führt ein kleinerer Radius bei konstantem Drehimpuls dazu, dass die Geschwindigkeit steigt.',
          },
        ],
      }),
      modelUsed: opts.model,
    }));
    ModelProviderRegistry.setProvider(mock);
    try {
      const res = await invokeEvidenceEndpoint({
        userMessage,
        assistantReply,
        knowledgeCandidates: VALID_CANDIDATES,
      });
      assert.equal(res.detected, true);
      const ev = res.events[0];
      assert.equal(ev.eventType, 'transfer');
      assert.equal(ev.validationMethod, 'transfer-relation');
      assert.equal(ev.validationVerdict, 'valid');
      assert.equal(ev.stage, 'validated');
      assert.equal(ev.transferRelation?.consistencyVerdict, 'pass');
      assert.equal('score' in ev, false, 'LLM score must NEVER be copied on transfer (Option A)');

      // Gate-2 check: without score, even a confirmed transfer lands safely in pending, not mutating competence scores
      const batch = applyChatEvidenceBatchToKnowledge(SEED_KNOWLEDGE, [
        { detected: true, ...ev } as ChatEvidenceCandidate,
      ]);
      assert.equal(batch.appliedResults.length, 0);
      assert.equal(batch.rejectedResults.length, 1);
      const pending = batch.rejectedResults[0].pendingCandidate;
      assert.ok(pending, 'Confirmed transfer without score must be preserved as pendingCandidate');
      assert.equal(pending.eventType, 'transfer');
      assert.equal(pending.score, undefined);
    } finally {
      ModelProviderRegistry.resetToDefault();
    }
  });

  await test('7. Drei bloß ausgefüllte Textfelder ohne deterministische Evidenz -> unverifiable/incomplete/detected + pending', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_gravity',
        topicHint: 'Quantenfeld',
        summaryDe: 'Unbelegte Analogie behauptet.',
        score: 88,
        sourcePrinciple: 'Prinzip Alpha',
        targetSystem: 'System Beta',
        mappingClause: 'Prinzip Alpha führt in System Beta zu einem ähnlichen Effekt.',
      },
      {
        userMessage: 'Gilt Prinzip Alpha auch bei System Beta?',
        assistantReply: 'Ja, das passt irgendwie gut zusammen.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'transfer');
    assert.equal(ev.validationMethod, 'transfer-relation');
    assert.equal(ev.validationVerdict, 'incomplete');
    assert.equal(ev.stage, 'detected');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'unverifiable');
    assert.equal('score' in ev, false);

    // Gate-2 check -> lands in pendingChatEvidences
    const batch = applyChatEvidenceBatchToKnowledge(SEED_KNOWLEDGE, [
      { detected: true, ...ev } as ChatEvidenceCandidate,
    ]);
    assert.equal(batch.appliedResults.length, 0);
    assert.equal(batch.rejectedResults.length, 1);
    const pending = batch.rejectedResults[0].pendingCandidate;
    assert.ok(pending, 'Unverified transfer must be preserved as pendingCandidate');
    assert.equal(pending.stage, 'detected');
    assert.equal(pending.validationVerdict, 'incomplete');
    assert.equal(pending.transferRelation?.consistencyVerdict, 'unverifiable');
  });

  await test('8. Fehlende Felder -> unverifiable/incomplete/detected, selbst wenn Reply gültigen Transfer enthält', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_angular_momentum',
        topicHint: 'Drehimpulserhaltung',
        summaryDe: 'Transfer ohne sourcePrinciple.',
        score: 80,
        sourcePrinciple: '',
        targetSystem: 'Planeten-/Ellipsenbahn',
        mappingClause: 'Im Perigäum steigt die Geschwindigkeit bei kleinerem Radius.',
      },
      {
        userMessage: 'Übertrage Drehimpulserhaltung auf eine Ellipsenbahn.',
        assistantReply:
          'Genauso wie ein Eiskunstläufer bleibt der Drehimpuls erhalten: Im Perigäum steigt die Geschwindigkeit.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'transfer');
    assert.equal(ev.validationVerdict, 'incomplete');
    assert.equal(ev.stage, 'detected');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'unverifiable');
    assert.equal('score' in ev, false);
  });

  await test('9. Teilstring-Duplikat (Drehimpuls vs. Drehimpulserhaltung) -> unverifiable/incomplete/detected', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_angular_momentum',
        topicHint: 'Drehimpulserhaltung',
        summaryDe: 'Scheintransfer mit Teilstring-Duplikat.',
        score: 85,
        sourcePrinciple: 'Drehimpuls',
        targetSystem: 'Drehimpulserhaltung',
        mappingClause: 'Bei kleinerem Radius steigt die Geschwindigkeit wegen Erhaltung.',
      },
      {
        userMessage: 'Übertrage Drehimpulserhaltung auf eine Ellipsenbahn.',
        assistantReply:
          'Genauso wie ein Eiskunstläufer bleibt der Drehimpuls erhalten: Im Perigäum steigt die Geschwindigkeit.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'transfer');
    assert.equal(ev.validationVerdict, 'incomplete');
    assert.equal(ev.stage, 'detected');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'unverifiable');
    assert.equal('score' in ev, false);
  });

  await test('10. Selbst-Paraphrase -> fail/invalid, kein Score, kein fälschlicher mistake', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_chem_kinetics',
        topicHint: 'Reaktionskinetik',
        summaryDe: 'Gleiches System umformuliert.',
        score: 79,
        sourcePrinciple: 'Reaktionskinetik 1. Ordnung',
        targetSystem: 'Reaktion erster Ordnung',
        mappingClause: 'Reaktion 1. Ordnung funktioniert analog wie Reaktion 1. Ordnung.',
      },
      {
        userMessage: 'Ist das ein Transfer bei der Reaktionskinetik 1. Ordnung?',
        assistantReply: 'Reaktion 1. Ordnung funktioniert analog wie Reaktion 1. Ordnung.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'transfer');
    assert.equal(ev.validationVerdict, 'invalid');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'fail');
    assert.equal('score' in ev, false);
  });

  await test('11a. Widersprüchlicher Transfer (umgekehrte Drehimpulserhaltung) -> mistake mit leonie-error', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_angular_momentum',
        topicHint: 'Drehimpulserhaltung',
        summaryDe: 'Falsche Transferbehauptung zum Perigäum.',
        score: 90,
        sourcePrinciple: 'Drehimpulserhaltung',
        targetSystem: 'Planeten-/Ellipsenbahn',
        mappingClause: 'Im Perigäum wird der Planet langsamer.',
      },
      {
        userMessage: 'Übertrage Drehimpulserhaltung auf das Perigäum einer Ellipsenbahn.',
        assistantReply:
          'Analog zum Eiskunstläufer gilt: Im Perigäum wird der Planet bei kleinerem Radius langsamer.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'mistake');
    assert.equal(ev.errorOrigin, 'leonie-error');
    assert.equal(ev.validationMethod, 'transfer-relation');
    assert.equal(ev.validationVerdict, 'invalid');
    assert.equal(ev.stage, 'validated');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'fail');
    assert.equal('score' in ev, false);
  });

  await test('11b. Widersprüchlicher Transfer (Zentrifugalkraft als reale Haltekraft) -> mistake mit leonie-error', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_gravity',
        topicHint: 'Satellitenorbit',
        summaryDe: 'Zentrifugalkraft fälschlich als reale Kraft dargestellt.',
        score: 86,
        sourcePrinciple: 'Gravitation / Zentripetalkraft',
        targetSystem: 'Satellitenorbit',
        mappingClause: 'Die Zentrifugalkraft hält den Satelliten als reale Kraft im Gleichgewicht.',
      },
      {
        userMessage: 'Übertrage das Prinzip auf einen Satellitenorbit.',
        assistantReply:
          'Im Satellitenorbit gilt analog: Die Zentrifugalkraft hält den Satelliten als reale Kraft im Gleichgewicht.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'mistake');
    assert.equal(ev.errorOrigin, 'leonie-error');
    assert.equal(ev.validationVerdict, 'invalid');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'fail');
    assert.equal('score' in ev, false);
  });

  await test('12. Schwaches/nicht-substanzielles Mapping -> unverifiable/incomplete/detected', () => {
    const ev = normalizeBrainEvidenceEvent(
      {
        eventType: 'transfer',
        matchedEntryId: 'seed_phys_angular_momentum',
        topicHint: 'Drehimpulserhaltung',
        summaryDe: 'Kurzes nicht-substanzielles Mapping.',
        score: 77,
        sourcePrinciple: 'Drehimpulserhaltung',
        targetSystem: 'Planeten-/Ellipsenbahn',
        mappingClause: 'übertragen',
      },
      {
        userMessage: 'Übertrage Drehimpulserhaltung auf eine Ellipsenbahn.',
        assistantReply:
          'Genauso wie ein Eiskunstläufer bleibt der Drehimpuls erhalten: Im Perigäum steigt die Geschwindigkeit.',
        validCandidateIds: VALID_IDS,
      }
    );
    assert.ok(ev);
    assert.equal(ev.eventType, 'transfer');
    assert.equal(ev.validationVerdict, 'incomplete');
    assert.equal(ev.stage, 'detected');
    assert.equal(ev.transferRelation?.consistencyVerdict, 'unverifiable');
    assert.equal('score' in ev, false);
  });

  console.log(`SUMME: ${passed}/13 Phase 4.3.2-D Tests bestanden.`);
}

runTests().catch((err) => {
  console.error('Phase 4.3.2-D tests failed:', err);
  process.exit(1);
});
