import type {
  ConnectionDiagnostic,
  MemoryCategory,
  MemoryItem,
  PersonalitySettings,
  SourceCitation,
} from '../types/leonie';
import { appendDiagnostic, createId } from '../utils/storage';

export interface StreamChatOptions {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  memories: MemoryItem[];
  personality: PersonalitySettings;
  recentOpeners: string[];
  webSearch: 'auto' | 'on' | 'off';
  voiceMode?: boolean;
  brainContext?: string;
  signal: AbortSignal;
  onStatus?: (status: { mode: string; text: string }) => void;
  onDelta: (chunk: string) => void;
  onSources?: (sources: SourceCitation[]) => void;
}

export interface StreamChatResult {
  fullText: string;
  usedWebSearch: boolean;
  sources: SourceCitation[];
  modeUsed: 'sse' | 'json-fallback';
}

export function resolveApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${normalized}`;
  }
  return normalized;
}

function getRuntimeFlags() {
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);
  const onlineFlag = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const swControlled =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);
  return { isStandalone, onlineFlag, swControlled };
}

function recordDiagnostic(
  mode: ConnectionDiagnostic['mode'],
  endpoint: string,
  ok: boolean,
  elapsedMs: number,
  detail: string,
  httpStatus?: number
): void {
  const flags = getRuntimeFlags();
  appendDiagnostic({
    id: createId('diag'),
    timestamp: new Date().toISOString(),
    mode,
    endpoint,
    ok,
    httpStatus,
    elapsedMs: Math.max(0, Math.round(elapsedMs)),
    isStandalone: flags.isStandalone,
    onlineFlag: flags.onlineFlag,
    swControlled: flags.swControlled,
    detail: detail.slice(0, 220),
  });
}

function buildPayload(options: StreamChatOptions, stream: boolean) {
  return {
    stream,
    messages: options.messages,
    memories: options.memories.map((m) => ({
      content: m.content,
      category: m.category,
    })),
    personality: {
      arrogance: options.personality.arrogance,
      warmth: options.personality.warmth,
      sarcasm: options.personality.sarcasm,
      playfulness: options.personality.playfulness,
      initiative: options.personality.initiative,
      replyLength: options.personality.replyLength,
    },
    recentOpeners: options.recentOpeners,
    webSearch: options.webSearch,
    voiceMode: Boolean(options.voiceMode),
    ...(options.brainContext ? { brainContext: options.brainContext.slice(0, 2200) } : {}),
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504 || status === 408;
}

// Fresh independent timeout for JSON fallback (never starved by a stalled SSE attempt).
async function fetchUnaryFallback(
  options: StreamChatOptions,
  outerSignal: AbortSignal
): Promise<StreamChatResult> {
  const endpoint = resolveApiUrl('/api/chat');
  options.onStatus?.({ mode: 'chat', text: 'Leonie antwortet …' });

  for (let attempt = 0; attempt < 2; attempt++) {
    if (outerSignal.aborted) {
      throw new DOMException('Abgebrochen', 'AbortError');
    }

    const startedAt = Date.now();
    const ctrl = new AbortController();
    const onOuterAbort = () => ctrl.abort();
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    const timer = window.setTimeout(() => ctrl.abort(), 28000);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
        body: JSON.stringify(buildPayload(options, false)),
        signal: ctrl.signal,
      });

      const elapsed = Date.now() - startedAt;

      if (!res.ok) {
        let errMsg = `Der Server hat mit HTTP ${res.status} geantwortet.`;
        try {
          const json = (await res.json()) as { error?: string };
          if (json?.error) errMsg = json.error;
        } catch {
          // behalten
        }
        recordDiagnostic('json-fallback', '/api/chat', false, elapsed, errMsg, res.status);
        if (attempt === 0 && isRetryableStatus(res.status)) {
          await new Promise((r) => window.setTimeout(r, 600));
          continue;
        }
        throw new Error(errMsg);
      }

      const data = (await res.json()) as {
        text?: string;
        usedWebSearch?: boolean;
        sources?: SourceCitation[];
        error?: string;
      };

      if (data?.error) {
        recordDiagnostic('json-fallback', '/api/chat', false, elapsed, data.error, res.status);
        throw new Error(data.error);
      }

      const text = typeof data?.text === 'string' ? data.text.trim() : '';
      if (!text) {
        const msg = 'Leonie hat gerade keine Antwort zurückgegeben. Versuch es noch einmal.';
        recordDiagnostic('json-fallback', '/api/chat', false, elapsed, 'Leere Antwort erhalten', res.status);
        throw new Error(msg);
      }

      const sources = Array.isArray(data.sources) ? data.sources : [];
      if (sources.length > 0) {
        options.onSources?.(sources);
      }
      options.onDelta(text);
      recordDiagnostic('json-fallback', '/api/chat', true, elapsed, 'Antwort über JSON-Fallback erhalten', res.status);

      return {
        fullText: text,
        usedWebSearch: Boolean(data.usedWebSearch),
        sources,
        modeUsed: 'json-fallback',
      };
    } catch (err) {
      const elapsed = Date.now() - startedAt;
      if (outerSignal.aborted) {
        throw new DOMException('Abgebrochen', 'AbortError');
      }
      const isTimeout = ctrl.signal.aborted;
      const isNetwork = err instanceof TypeError;
      if (attempt === 0 && (isNetwork || isTimeout)) {
        recordDiagnostic(
          'json-fallback',
          '/api/chat',
          false,
          elapsed,
          isTimeout ? 'Timeout im ersten JSON-Versuch — wiederhole …' : 'Netzwerkfehler — wiederhole …'
        );
        await new Promise((r) => window.setTimeout(r, 600));
        continue;
      }
      const finalMsg = isTimeout
        ? 'Zeitüberschreitung: Der Server hat auch beim zweiten Versuch nicht rechtzeitig geantwortet. Bitte prüfe deine Verbindung oder öffne „Offline & iOS → Diagnose“.'
        : isNetwork
          ? 'Keine Verbindung zum Server. Prüfe deine Internetverbindung.'
          : err instanceof Error
            ? err.message
            : 'Unbekannter Verbindungsfehler.';
      recordDiagnostic('json-fallback', '/api/chat', false, elapsed, finalMsg);
      throw new Error(finalMsg);
    } finally {
      window.clearTimeout(timer);
      outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }

  throw new Error('Verbindung konnte nicht aufgebaut werden.');
}

export async function streamChatWithLeonie(
  options: StreamChatOptions
): Promise<StreamChatResult> {
  const endpoint = resolveApiUrl('/api/chat');
  const startedAt = Date.now();
  const sseController = new AbortController();

  let firstTokenReceived = false;
  let stallTriggered = false;
  let wentBackground = false;

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      wentBackground = true;
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  // Give server-side primary + fallback enough time before switching client-side to JSON fallback.
  const stallTimer = window.setTimeout(() => {
    if (!firstTokenReceived && !options.signal.aborted) {
      stallTriggered = true;
      sseController.abort();
    }
  }, 16000);

  // Overall ceiling if deltas started arriving and then froze mid-stream.
  const hardTimer = window.setTimeout(() => {
    sseController.abort();
  }, 45000);

  const forwardAbort = () => sseController.abort();
  options.signal.addEventListener('abort', forwardAbort);

  let fullText = '';
  let usedWebSearch = false;
  let sources: SourceCitation[] = [];
  let explicitServerError: string | null = null;
  let lastHttpStatus: number | undefined;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify(buildPayload(options, true)),
      signal: sseController.signal,
    });

    lastHttpStatus = response.status;

    if (!response.ok) {
      let errMsg = `Der Server hat mit HTTP ${response.status} geantwortet.`;
      try {
        const json = (await response.json()) as { error?: string };
        if (json?.error) errMsg = json.error;
      } catch {
        // Fallback-Text behalten
      }
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, errMsg, response.status);
      if (isRetryableStatus(response.status)) {
        return await fetchUnaryFallback(options, options.signal);
      }
      throw new Error(errMsg);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    // If a proxy or server responded with JSON directly, render it immediately.
    if (contentType.includes('application/json')) {
      const data = (await response.json()) as {
        text?: string;
        usedWebSearch?: boolean;
        sources?: SourceCitation[];
        error?: string;
      };
      if (data?.error) throw new Error(data.error);
      const text = typeof data?.text === 'string' ? data.text.trim() : '';
      if (!text) {
        throw new Error('Leonie hat gerade keine Antwort zurückgegeben.');
      }
      const jsonSources = Array.isArray(data.sources) ? data.sources : [];
      if (jsonSources.length > 0) options.onSources?.(jsonSources);
      options.onDelta(text);
      recordDiagnostic('json-fallback', '/api/chat', true, Date.now() - startedAt, 'Direkte JSON-Antwort erhalten', response.status);
      return {
        fullText: text,
        usedWebSearch: Boolean(data.usedWebSearch),
        sources: jsonSources,
        modeUsed: 'json-fallback',
      };
    }

    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      const processBlock = (block: string) => {
        const lines = block.split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          // Ignore SSE keep-alive comments (": ping")
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (!trimmed.startsWith('data:')) continue;
          const jsonText = trimmed.slice(5).trim();
          if (!jsonText) continue;

          let event: Record<string, unknown>;
          try {
            event = JSON.parse(jsonText) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (event.type === 'status' && typeof event.text === 'string') {
            options.onStatus?.({
              mode: typeof event.mode === 'string' ? event.mode : 'chat',
              text: event.text,
            });
          } else if (event.type === 'delta' && typeof event.text === 'string' && event.text.length > 0) {
            if (!firstTokenReceived) {
              firstTokenReceived = true;
              window.clearTimeout(stallTimer);
            }
            fullText += event.text;
            options.onDelta(event.text);
          } else if (event.type === 'sources' && Array.isArray(event.sources)) {
            sources = event.sources as SourceCitation[];
            options.onSources?.(sources);
          } else if (event.type === 'done') {
            usedWebSearch = Boolean(event.usedWebSearch);
          } else if (event.type === 'error' && typeof event.message === 'string') {
            explicitServerError = event.message;
          }
        }
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          const parts = buffer.split('\n\n');
          buffer = parts.pop() ?? '';

          for (const block of parts) {
            processBlock(block);
          }
        }
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) {
          processBlock(buffer);
        }
      } catch (streamErr) {
        if (options.signal.aborted) {
          throw new DOMException('Abgebrochen', 'AbortError');
        }
        // If SSE stalled or broke before emitting text, seamlessly run the fresh JSON fallback!
        if (!fullText.trim()) {
          recordDiagnostic(
            'sse',
            '/api/chat',
            false,
            Date.now() - startedAt,
            stallTriggered
              ? 'SSE ohne erste Antwort nach 14 s — starte JSON-Fallback'
              : wentBackground
                ? 'App wechselte in den Hintergrund — starte JSON-Fallback'
                : 'SSE-Stream unterbrochen — starte JSON-Fallback',
            lastHttpStatus
          );
          return await fetchUnaryFallback(options, options.signal);
        }
        // Partial text already arrived; preserve it honestly instead of failing silently.
        recordDiagnostic('sse', '/api/chat', true, Date.now() - startedAt, 'Teilantwort empfangen, Stream endete vorzeitig', lastHttpStatus);
        return { fullText, usedWebSearch, sources, modeUsed: 'sse' };
      }
    }

    if (explicitServerError && !fullText.trim()) {
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, explicitServerError, lastHttpStatus);
      throw new Error(explicitServerError);
    }

    // Automatic non-streaming JSON fallback only if SSE ended silently with no explicit error
    if (!fullText.trim()) {
      if (options.signal.aborted) {
        throw new DOMException('Abgebrochen', 'AbortError');
      }
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, 'SSE leer beendet — starte JSON-Fallback', lastHttpStatus);
      return await fetchUnaryFallback(options, options.signal);
    }

    recordDiagnostic('sse', '/api/chat', true, Date.now() - startedAt, 'Stream erfolgreich abgeschlossen', lastHttpStatus);
    return { fullText, usedWebSearch, sources, modeUsed: 'sse' };
  } catch (err) {
    if (options.signal.aborted) {
      throw new DOMException('Abgebrochen', 'AbortError');
    }
    if (explicitServerError && !fullText.trim()) {
      throw new Error(explicitServerError);
    }
    if (stallTriggered && !fullText.trim()) {
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, 'SSE-Start verzögert (16 s) — wechsle auf JSON-Fallback', lastHttpStatus);
      return await fetchUnaryFallback(options, options.signal);
    }
    if (sseController.signal.aborted && !fullText.trim()) {
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, 'SSE-Zeitüberschreitung — wechsle auf JSON-Fallback', lastHttpStatus);
      return await fetchUnaryFallback(options, options.signal);
    }
    if (err instanceof TypeError) {
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, 'Netzwerkfehler — versuche JSON-Fallback', lastHttpStatus);
      return await fetchUnaryFallback(options, options.signal);
    }
    throw err instanceof Error ? err : new Error('Unbekannter Verbindungsfehler.');
  } finally {
    window.clearTimeout(stallTimer);
    window.clearTimeout(hardTimer);
    options.signal.removeEventListener('abort', forwardAbort);
    document.removeEventListener('visibilitychange', onVisibility);
  }
}

export async function runHealthDiagnostic(): Promise<{
  ok: boolean;
  httpStatus?: number;
  elapsedMs: number;
  model?: string;
  primaryCooldownActive?: boolean;
  primaryCooldownMinutes?: number;
  serverAudioAvailable?: boolean;
  onlineConfigured?: boolean;
  detail: string;
}> {
  const endpoint = resolveApiUrl('/api/health');
  const startedAt = Date.now();
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      signal: ctrl.signal,
    });
    const elapsedMs = Date.now() - startedAt;
    if (!res.ok) {
      const detail = `Health-Check lieferte HTTP ${res.status}.`;
      recordDiagnostic('health', '/api/health', false, elapsedMs, detail, res.status);
      return { ok: false, httpStatus: res.status, elapsedMs, detail };
    }
    const data = (await res.json()) as {
      onlineConfigured?: boolean;
      serverAudioAvailable?: boolean;
      model?: string;
      primaryCooldownActive?: boolean;
      primaryCooldownMinutes?: number;
    };
    const detail = data.onlineConfigured
      ? `Server erreichbar (${elapsedMs} ms) · Modell: ${data.model || 'unbekannt'}${
          data.primaryCooldownActive
            ? ` (Fallback aktiv, noch ca. ${data.primaryCooldownMinutes ?? '?'} Min.)`
            : ''
        }`
      : 'Server erreichbar, aber API-Schlüssel fehlt.';
    recordDiagnostic('health', '/api/health', Boolean(data.onlineConfigured), elapsedMs, detail, res.status);
    return {
      ok: Boolean(data.onlineConfigured),
      httpStatus: res.status,
      elapsedMs,
      model: data.model,
      primaryCooldownActive: data.primaryCooldownActive,
      primaryCooldownMinutes: data.primaryCooldownMinutes,
      serverAudioAvailable: data.serverAudioAvailable,
      onlineConfigured: data.onlineConfigured,
      detail,
    };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    const detail = ctrl.signal.aborted
      ? 'Zeitüberschreitung beim Erreichen von /api/health (8 s).'
      : 'Server nicht erreichbar (offline oder DNS/TLS-Fehler).';
    recordDiagnostic('health', '/api/health', false, elapsedMs, detail);
    return { ok: false, elapsedMs, detail };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function extractMemoriesInBackground(
  userMessage: string,
  existingMemories: MemoryItem[]
): Promise<Array<{ content: string; category: MemoryCategory }>> {
  try {
    const res = await fetch(resolveApiUrl('/api/memory/extract'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        userMessage,
        existingMemories: existingMemories.map((m) => m.content),
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      memories?: Array<{ content: string; category: MemoryCategory }>;
    };
    return Array.isArray(data.memories) ? data.memories : [];
  } catch {
    return [];
  }
}

export async function fetchConversationStarter(
  memories: MemoryItem[],
  personality: PersonalitySettings,
  recentOpeners: string[]
): Promise<string> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 16000);
  try {
    const res = await fetch(resolveApiUrl('/api/starter'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        memories: memories.map((m) => ({ content: m.content, category: m.category })),
        personality,
        recentOpeners,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      let msg = 'Konnte gerade keinen Gesprächseinstieg laden.';
      try {
        const json = (await res.json()) as { error?: string };
        if (json.error) msg = json.error;
      } catch {
        // behalten
      }
      throw new Error(msg);
    }
    const data = (await res.json()) as { text?: string };
    if (!data.text) throw new Error('Kein Text erhalten.');
    return data.text;
  } finally {
    window.clearTimeout(timer);
  }
}
