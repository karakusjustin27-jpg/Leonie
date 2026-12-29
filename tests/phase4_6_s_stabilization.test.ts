/**
 * LEONIE – Phase 4.6-S: Gesamtsystem-Stabilisierung & Regressionstests
 *
 * Deterministische Tests für die in Phase 4.6-S behobenen Stabilitäts-,
 * Abbruch-, Sanitizing-, Cache- und Race-Condition-Fehler.
 */

import { strict as assert } from 'node:assert';
import type express from 'express';
import { makeLearnCacheKey } from '../src/services/brain/learningEngine.ts';
import { sanitizeKnowledgeEntry } from '../src/services/brain/knowledgeStore.ts';
import {
  parseImportedBackup,
  sanitizeMemories,
  sanitizeThreads,
} from '../src/utils/storage.ts';
import { createResearchCase, deleteResearchCase, getResearchCase, updateResearchCase } from '../src/services/brain/pseStore.ts';
import { conductCaseResearch } from '../src/services/brain/pseResearchEngine.ts';
import { handleBrainLearnRequest, handleChatRequest, parseSafeJsonObject } from '../server.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

function createMemoryStorageMock(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: unknown = null;
  let ended = false;
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  const res = {
    headersSent: false,
    writableEnded: false,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    flushHeaders() {},
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      jsonBody = payload;
      res.headersSent = true;
      res.writableEnded = true;
      ended = true;
      return res;
    },
    write() {
      return true;
    },
    end() {
      ended = true;
      res.writableEnded = true;
      return res;
    },
    on(ev: string, fn: (...args: unknown[]) => void) {
      const list = listeners.get(ev) ?? [];
      list.push(fn);
      listeners.set(ev, list);
      return res;
    },
    off(ev: string, fn: (...args: unknown[]) => void) {
      const list = listeners.get(ev) ?? [];
      listeners.set(
        ev,
        list.filter((f) => f !== fn)
      );
      return res;
    },
  };

  return {
    res: res as unknown as express.Response,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    isEnded: () => ended,
    emit(ev: string) {
      for (const fn of listeners.get(ev) ?? []) fn();
    },
  };
}

// 1. Learn cache key isolates fast mode from auto/search mode
await test('makeLearnCacheKey trennt fast-Modus sauber von auto/search-Modus', () => {
  const fastKey = makeLearnCacheKey('Physik', 'Aktuelle Fusionsrekorde 2026', 'fast');
  const autoKey = makeLearnCacheKey('Physik', 'Aktuelle Fusionsrekorde 2026', 'auto');
  const searchKey = makeLearnCacheKey('Physik', 'Aktuelle Fusionsrekorde 2026', 'search');

  assert.notEqual(fastKey, autoKey);
  assert.equal(autoKey, searchKey);
  assert.ok(fastKey.includes('::fast::'));
  assert.ok(autoKey.includes('::web::'));
});

// 2. parseSafeJsonObject parses markdown-fenced JSON and rejects arrays/non-objects
await test('parseSafeJsonObject verarbeitet Markdown-Fences und lehnt Arrays/Müll ab', () => {
  const plain = parseSafeJsonObject('{"question":"Warum?","expectedPoints":["A","B"]}');
  assert.equal(plain?.question, 'Warum?');

  const fenced = parseSafeJsonObject('```json\n{"prompt":"Aufgabe","expectedPoints":["P1"]}\n```');
  assert.equal(fenced?.prompt, 'Aufgabe');

  assert.equal(parseSafeJsonObject('[1,2,3]'), null);
  assert.equal(parseSafeJsonObject('keine daten'), null);
});

// 3. sanitizeKnowledgeEntry rejects array competence/scientificMeta and cleans nested lists
await test('sanitizeKnowledgeEntry weist Array-Strukturen bei competence/scientificMeta ab', () => {
  const sanitized = sanitizeKnowledgeEntry({
    id: 'k_test_1',
    domain: 'Physik',
    title: 'Energieerhaltung',
    content: 'In einem abgeschlossenen System bleibt die Gesamtenergie konstant.',
    category: 'fact',
    confidence: 88,
    status: 'verified',
    source: 'Lehrbuch Physik',
    competence: ['invalid-array'],
    scientificMeta: {
      epistemicTier: 'hypothesis',
      hypothesisTestStatus: 'supported',
      evidenceSources: [
        { title: 'Gültige Quelle', verified: false },
        'kaputter-eintrag',
        42,
      ],
      conflicts: [
        { topicDe: 'Test', summaryDe: 'Gültiger Konflikt', sourceUrls: [], detectedAt: '2026-01-01T00:00:00Z' },
        { broken: true },
      ],
    },
  });

  assert.ok(sanitized);
  assert.equal(sanitized.competence, undefined);
  assert.equal(sanitized.scientificMeta?.hypothesisTestStatus, 'supported');
  assert.equal(sanitized.scientificMeta?.evidenceSources.length, 1);
  assert.equal(sanitized.scientificMeta?.conflicts?.length, 1);

  const arraySciMeta = sanitizeKnowledgeEntry({
    domain: 'Physik',
    title: 'Test 2',
    content: 'Gültiger Inhalt mit mindestens etwas Text.',
    scientificMeta: ['not-an-object'],
  });
  assert.ok(arraySciMeta);
  assert.equal(arraySciMeta.scientificMeta, undefined);
});

// 4. sanitizeThreads, sanitizeMemories & parseImportedBackup harden localStorage & Backup-Import
await test('sanitizeThreads, sanitizeMemories und parseImportedBackup bereinigen defekte Daten', () => {
  const threads = sanitizeThreads([
    null,
    'broken',
    {
      id: 't1',
      title: '   ',
      messages: [
        null,
        { id: 'm1', role: 'assistant', content: 'Hallo', isStreaming: true },
        { id: 'm2', role: 'weird', content: 123 },
      ],
    },
  ]);
  assert.equal(threads.length, 1);
  assert.equal(threads[0].title, 'Gespräch');
  assert.equal(threads[0].messages.length, 2);
  assert.equal(threads[0].messages[0].isStreaming, false);
  assert.equal(threads[0].messages[1].role, 'user');
  assert.equal(threads[0].messages[1].content, '123');

  const memories = sanitizeMemories([
    null,
    { content: '   ' },
    { id: 'mem1', content: 'Fährt Fahrrad', category: 'Unbekannt', source: 'auto' },
  ]);
  assert.equal(memories.length, 1);
  assert.equal(memories[0].category, 'Sonstiges');

  const backupRaw = JSON.stringify({
    threads: [{ id: 'bt1', messages: [{ id: 'bm1', role: 'assistant', content: 'Hi', isStreaming: true }] }],
    memories: [{ id: 'bmem1', content: 'Mag Physik' }, { content: '' }],
    brain: {
      version: 6,
      knowledge: [
        'invalid-string',
        { id: 'bk1', title: 'Gravitation', content: 'Massen ziehen sich an.', domain: 'Physik', category: 'fact', confidence: 80, source: 'Newton' },
      ],
      pendingChatEvidences: [
        { bad: true },
        {
          id: 'pev1',
          timestamp: '2026-01-01T00:00:00Z',
          assignmentStatus: 'unassigned',
          eventType: 'comprehension',
          topicHint: 'Gravitation',
          summaryDe: 'Gute Erklärung',
          reasonDe: 'Kein eindeutiger Eintrag',
          dedupKey: 'k_1',
        },
        {
          id: 'pev2_dup',
          timestamp: '2026-01-01T00:00:00Z',
          assignmentStatus: 'unassigned',
          eventType: 'comprehension',
          topicHint: 'Gravitation',
          summaryDe: 'Duplikat',
          reasonDe: 'Dup',
          dedupKey: 'k_1',
        },
      ],
    },
  });

  const imported = parseImportedBackup(backupRaw);
  assert.ok(imported);
  assert.equal(imported.threads?.[0].messages[0].isStreaming, false);
  assert.equal(imported.memories?.length, 1);
  assert.equal(imported.brain?.knowledge.length, 1);
  assert.equal(imported.brain?.pendingChatEvidences?.length, 1);
});

// 5. conductCaseResearch preserves concurrent edits and does not resurrect deleted cases
await test('conductCaseResearch erhält parallele Änderungen und belebt gelöschte Fälle nicht wieder', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const storage = createMemoryStorageMock();
  (globalThis as { window: { localStorage: Storage } }).window = { localStorage: storage };

  try {
    const created = createResearchCase({
      title: 'Quantenmechanik',
      researchQuestion: 'Was sagt die Unschärferelation aus?',
      domain: 'Physik',
    });
    assert.ok(created);

    // 5a: Concurrent update to `title` during async fetcher must survive staging
    const resEdited = await conductCaseResearch(created!.id, {
      fetcher: async (q, d) => {
        updateResearchCase(created!.id, { title: 'Heisenbergsche Unschärferelation (editiert)' });
        return {
          domain: d,
          title: q,
          content: 'Ort und Impuls sind nicht gleichzeitig beliebig genau bestimmbar.',
          category: 'fact',
          confidence: 70,
          source: 'Modellwissen',
          uncertaintyNote: '',
          relatedHints: [],
          usedWebSearch: false,
        };
      },
    });
    assert.equal(resEdited.ok, true);
    assert.equal(resEdited.researchCase?.title, 'Heisenbergsche Unschärferelation (editiert)');
    assert.equal(getResearchCase(created!.id)?.title, 'Heisenbergsche Unschärferelation (editiert)');

    // 5b: Deleting case during async fetcher must NOT resurrect it
    const created2 = createResearchCase({
      title: 'Thermodynamik',
      researchQuestion: 'Was ist Entropie?',
      domain: 'Physik',
    });
    assert.ok(created2);
    const resDeleted = await conductCaseResearch(created2!.id, {
      fetcher: async (q, d) => {
        deleteResearchCase(created2!.id);
        return {
          domain: d,
          title: q,
          content: 'Maß für Unordnung bzw. Anzahl der Mikrozustände.',
          category: 'fact',
          confidence: 70,
          source: 'Modellwissen',
          uncertaintyNote: '',
          relatedHints: [],
          usedWebSearch: false,
        };
      },
    });
    assert.equal(resDeleted.ok, false);
    assert.equal(resDeleted.researchCase, null);
    assert.equal(getResearchCase(created2!.id), null);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

// 6. handleBrainLearnRequest tolerates markdown-fenced JSON from model provider
await test('handleBrainLearnRequest akzeptiert JSON in Markdown-Codeblöcken', async () => {
  const mock = makeMockRes();
  const req = {
    body: {
      question: 'Was beschreibt das Ohmsche Gesetz?',
      domain: 'Physik',
      verifyMode: 'fast',
    },
  } as unknown as express.Request;

  await handleBrainLearnRequest(req, mock.res, {
    bypassCache: true,
    isAiAvailable: () => true,
    aiClient: {
      interactions: {
        create: (async () => ({
          output_text:
            '```json\n' +
            JSON.stringify({
              domain: 'Physik',
              title: 'Ohmsches Gesetz',
              content: 'Spannung U ist proportional zur Stromstärke I bei konstantem Widerstand R (U = R * I).',
              category: 'fact',
              confidence: 85,
              source: 'Modellwissen',
              uncertaintyNote: '',
              relatedHints: ['Elektrischer Widerstand'],
            }) +
            '\n```',
        })) as any,
      },
    },
  });

  assert.equal(mock.getStatus(), 200);
  const json = mock.getJson() as { title?: string; groundingStatus?: string };
  assert.equal(json.title, 'Ohmsches Gesetz');
  assert.equal(json.groundingStatus, 'model-only');
});

// 7. handleChatRequest handles weather abort gracefully when client disconnects
await test('handleChatRequest bricht bei Client-Disconnect während Wetterabruf sauber ab', async () => {
  const mock = makeMockRes();
  const req = {
    body: {
      messages: [{ role: 'user', content: 'Wie ist das Wetter in Berlin?' }],
      webSearch: 'auto',
      stream: false,
    },
  } as unknown as express.Request;

  let signalWasAborted = false;
  await handleChatRequest(req, mock.res, {
    isAiAvailable: () => true,
    fetchWeather: async (_city, signal) => {
      mock.emit('close');
      signalWasAborted = Boolean(signal?.aborted);
      return null;
    },
    aiClient: {
      interactions: {
        create: async () => {
          throw new Error('Model darf nach Disconnect nicht mehr aufgerufen werden');
        },
      },
    },
  });

  assert.equal(signalWasAborted, true);
  assert.equal(mock.isEnded(), false);
});

console.log(`\nAlle ${passed} Phase-4.6-S-Stabilisierungstests erfolgreich abgeschlossen.`);
