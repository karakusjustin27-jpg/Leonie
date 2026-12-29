/**
 * LEONIE – Phase 4.7-G: Frontend Tool Activation & End-to-End Handshake Tests
 *
 * Explicitly tests:
 * A. webSearchMode = auto -> enableTools is true
 * B. webSearchMode = on -> enableTools is true
 * C. webSearchMode = off -> enableTools is false
 * D. chatClient / buildPayload transmits enableTools correctly over the wire
 * E. server.ts handleChatRequest activates tool mode when enableTools: true is sent
 * F. server.ts handleChatRequest skips tool mode when enableTools: false is sent
 */

import { strict as assert } from 'node:assert';
import type express from 'express';
import { handleChatRequest } from '../server.ts';
import {
  buildPayload,
  resolveEnableTools,
  streamChatWithLeonie,
  type StreamChatOptions,
} from '../src/services/ai/../chatClient.ts';
import type { PersonalitySettings } from '../src/types/leonie.ts';

if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = globalThis;
}
(globalThis as any).window.matchMedia ??= () => ({ matches: false });

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const mockPersonality: PersonalitySettings = {
  arrogance: 35,
  warmth: 85,
  sarcasm: 20,
  playfulness: 45,
  initiative: 60,
  replyLength: 'normal',
  autoMemory: true,
  autoStarter: true,
  webSearchMode: 'auto',
};

function makeMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: unknown = null;
  const writtenChunks: string[] = [];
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
    write(chunk: unknown) {
      writtenChunks.push(String(chunk));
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
    emit(ev: string, ...args: unknown[]) {
      const list = listeners.get(ev) ?? [];
      for (const fn of list) {
        fn(...args);
      }
    },
    getStatus() {
      return statusCode;
    },
    getJson() {
      return jsonBody;
    },
    getWritten() {
      return writtenChunks.join('');
    },
    isEnded() {
      return ended;
    },
  };

  return { res, getStatus: () => statusCode, getJson: () => jsonBody, getWritten: () => writtenChunks.join(''), emit: res.emit };
}

// ============================================================================
// TEST A: webSearchMode = auto -> enableTools is true
// ============================================================================
await test('A. webSearchMode = auto: resolveEnableTools liefert true', async () => {
  const mode = 'auto';
  const enableTools = resolveEnableTools(mode);
  assert.equal(enableTools, true, 'resolveEnableTools("auto") muss true sein');
});

// ============================================================================
// TEST B: webSearchMode = on -> enableTools is true
// ============================================================================
await test('B. webSearchMode = on: resolveEnableTools liefert true', async () => {
  const mode = 'on';
  const enableTools = resolveEnableTools(mode);
  assert.equal(enableTools, true, 'resolveEnableTools("on") muss true sein');
});

// ============================================================================
// TEST C: webSearchMode = off -> enableTools is false
// ============================================================================
await test('C. webSearchMode = off: resolveEnableTools liefert false', async () => {
  const mode = 'off';
  const enableTools = resolveEnableTools(mode);
  assert.equal(enableTools, false, 'resolveEnableTools("off") muss false sein');
});

// ============================================================================
// TEST D: chatClient / buildPayload überträgt enableTools korrekt
// ============================================================================
await test('D1. chatClient buildPayload überträgt enableTools: true bei auto', async () => {
  const opts: StreamChatOptions = {
    messages: [{ role: 'user', content: 'Erkläre Entropie.' }],
    memories: [],
    personality: { ...mockPersonality, webSearchMode: 'auto' },
    recentOpeners: [],
    webSearch: 'auto',
    enableTools: resolveEnableTools('auto'),
    signal: new AbortController().signal,
    onDelta: () => {},
  };

  const payload = buildPayload(opts, true, 18000, true);
  assert.equal(payload.enableTools, true, 'payload.enableTools muss true sein');
  assert.equal(payload.webSearch, 'auto');
});

await test('D2. chatClient buildPayload überträgt enableTools: true bei on', async () => {
  const opts: StreamChatOptions = {
    messages: [{ role: 'user', content: 'Recherchiere aktuelle NASA-Missionen.' }],
    memories: [],
    personality: { ...mockPersonality, webSearchMode: 'on' },
    recentOpeners: [],
    webSearch: 'on',
    enableTools: resolveEnableTools('on'),
    signal: new AbortController().signal,
    onDelta: () => {},
  };

  const payload = buildPayload(opts, true, 22000, true);
  assert.equal(payload.enableTools, true, 'payload.enableTools muss true sein');
  assert.equal(payload.webSearch, 'on');
});

await test('D3. chatClient buildPayload überträgt enableTools: false bei off', async () => {
  const opts: StreamChatOptions = {
    messages: [{ role: 'user', content: 'Rechne 5 + 7.' }],
    memories: [],
    personality: { ...mockPersonality, webSearchMode: 'off' },
    recentOpeners: [],
    webSearch: 'off',
    enableTools: resolveEnableTools('off'),
    signal: new AbortController().signal,
    onDelta: () => {},
  };

  const payload = buildPayload(opts, true, 14000, true);
  assert.equal(payload.enableTools, false, 'payload.enableTools muss false sein');
  assert.equal(payload.webSearch, 'off');
});

await test('D4. streamChatWithLeonie sendet enableTools tatsächlich im HTTP-Request-Body', async () => {
  const originalFetch = globalThis.fetch;
  let interceptedBody: string | null = null;

  try {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      interceptedBody = init?.body as string;
      // Return a minimal valid SSE stream
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"type":"delta","text":"Hallo!"}\n\n'));
          controller.enqueue(new TextEncoder().encode('data: {"type":"done"}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as any;

    const opts: StreamChatOptions = {
      messages: [{ role: 'user', content: 'Hallo Leonie' }],
      memories: [],
      personality: { ...mockPersonality, webSearchMode: 'auto' },
      recentOpeners: [],
      webSearch: 'auto',
      enableTools: resolveEnableTools('auto'),
      signal: new AbortController().signal,
      onDelta: () => {},
    };

    const result = await streamChatWithLeonie(opts);
    assert.equal(result.fullText, 'Hallo!');
    assert.ok(interceptedBody, 'HTTP-Request-Body muss gesendet worden sein');
    const parsed = JSON.parse(interceptedBody!);
    assert.equal(parsed.enableTools, true, 'Wire-Body muss enableTools: true enthalten');
    assert.equal(parsed.webSearch, 'auto');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ============================================================================
// TEST E: server.ts handleChatRequest aktiviert Tool-Modus wenn enableTools: true
// ============================================================================
await test('E. server.ts handleChatRequest aktiviert Tool-Modus (enableTools: true an activeAi.interactions.create)', async () => {
  const mock = makeMockRes();
  const req = {
    body: {
      messages: [{ role: 'user', content: 'Recherchiere die Schwarzschild-Metrik.' }],
      webSearch: 'auto',
      enableTools: true,
      stream: false,
    },
  } as unknown as express.Request;

  let toolModeActiveInModel = false;
  let receivedEnableToolsProp: boolean | undefined;

  await handleChatRequest(req, mock.res as any, {
    isAiAvailable: () => true,
    aiClient: {
      interactions: {
        create: (async (payload: any) => {
          receivedEnableToolsProp = payload.enableTools;
          toolModeActiveInModel = payload.enableTools === true;
          return {
            output_text: 'Die Schwarzschild-Metrik beschreibt die Raumzeit um eine statische sphärische Masse.',
            steps: [
              {
                type: 'function_call',
                id: 'call_schwarz_1',
                name: 'search_scientific_web',
                arguments: { query: 'Schwarzschild Metrik Einsteinsche Feldgleichungen' },
              },
              {
                type: 'function_result',
                call_id: 'call_schwarz_1',
                name: 'search_scientific_web',
                result: {
                  sources: [
                    { title: 'Schwarzschild Metric - Physics Review', url: 'https://example.org/schwarzschild' },
                  ],
                },
              },
            ],
          };
        }) as any,
      },
    },
  });

  assert.equal(mock.getStatus(), 200);
  assert.equal(receivedEnableToolsProp, true, 'activeAi.interactions.create muss enableTools: true empfangen');
  assert.equal(toolModeActiveInModel, true, 'Tool-Modus muss im Modell aktiv sein');

  const json = mock.getJson() as { text?: string; usedWebSearch?: boolean; sources?: Array<{ url: string }> };
  assert.ok(json.text?.includes('Schwarzschild-Metrik'));
  assert.equal(json.usedWebSearch, true);
  assert.equal(json.sources?.[0]?.url, 'https://example.org/schwarzschild');
});

// ============================================================================
// TEST F: server.ts handleChatRequest übergeht Tool-Modus wenn enableTools: false
// ============================================================================
await test('F. server.ts handleChatRequest übergeht den Tool-Modus bei enableTools: false', async () => {
  const mock = makeMockRes();
  const req = {
    body: {
      messages: [{ role: 'user', content: 'Erkläre mir bitte kurz die Definition eines Vektorraums.' }],
      webSearch: 'off',
      enableTools: false,
      stream: false,
    },
  } as unknown as express.Request;

  let receivedEnableToolsProp: boolean | undefined = undefined;

  await handleChatRequest(req, mock.res as any, {
    isAiAvailable: () => true,
    aiClient: {
      interactions: {
        create: (async (payload: any) => {
          receivedEnableToolsProp = payload.enableTools;
          return {
            output_text: 'Ein Vektorraum ist eine algebraische Struktur über einem Körper K mit Vektoraddition und Skalarmultiplikation.',
            steps: [],
          };
        }) as any,
      },
    },
  });

  assert.equal(mock.getStatus(), 200);
  assert.equal(receivedEnableToolsProp, undefined, 'Ohne enableTools darf kein enableTools an create übergeben werden');

  const json = mock.getJson() as { text?: string; usedWebSearch?: boolean; sources?: unknown[] };
  assert.ok(json.text?.includes('Vektorraum'));
  assert.equal(json.usedWebSearch, false);
  assert.equal(json.sources?.length, 0);
});

console.log(`\nAlle ${passed} Phase-4.7-G Frontend-Tool-Aktivierungstests erfolgreich bestanden!`);
