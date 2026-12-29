import type {
  ConnectionDiagnostic,
  MemoryCategory,
  MemoryItem,
  PersonalitySettings,
  SourceCitation,
} from '../types/leonie';
import type {
  CompetenceEventType,
  EvidenceErrorOrigin,
  EvidenceValidationMethod,
  EvidenceValidationVerdict,
  TransferRelationCheck,
  ValidationCheckDetail,
} from '../types/competence';
import { appendDiagnostic, createId } from '../utils/storage';

export interface StreamChatOptions {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  memories: MemoryItem[];
  personality: PersonalitySettings;
  recentOpeners: string[];
  webSearch: 'auto' | 'on' | 'off';
  enableTools?: boolean;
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
  attempts?: number;
  fallbackUsed?: boolean;
  modelsTried?: string[];
}

// Single shared deadline across client + server so timeouts never stack.
const NORMAL_TOTAL_BUDGET_MS = 18000;
const WEB_SEARCH_TOTAL_BUDGET_MS = 22000;
const MIN_FALLBACK_BUDGET_MS = 3500;
const TIMEOUT_ERROR_DE =
  'Zeitüberschreitung: Die Antwort hat zu lange gedauert. Versuch es gleich noch einmal.';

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

export function resolveEnableTools(webSearchMode: 'auto' | 'on' | 'off'): boolean {
  return webSearchMode !== 'off';
}

export function buildPayload(
  options: StreamChatOptions,
  stream: boolean,
  budgetMs: number,
  allowFallback: boolean
) {
  return {
    stream,
    budgetMs: Math.round(budgetMs),
    allowFallback,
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
    enableTools: options.enableTools,
    voiceMode: Boolean(options.voiceMode),
    ...(options.brainContext ? { brainContext: options.brainContext.slice(0, 3600) } : {}),
  };
}

function isProxyTransportStatus(status: number): boolean {
  return status === 502 || status === 503;
}

// Single bounded JSON fallback within the shared deadline (never retries twice, asks server not to cascade).
async function fetchUnaryFallback(
  options: StreamChatOptions,
  outerSignal: AbortSignal,
  deadlineAt: number,
  priorAttempts: number
): Promise<StreamChatResult> {
  const remaining = deadlineAt - Date.now();
  if (remaining < MIN_FALLBACK_BUDGET_MS) {
    throw new Error(TIMEOUT_ERROR_DE);
  }
  if (outerSignal.aborted) {
    throw new DOMException('Abgebrochen', 'AbortError');
  }

  const endpoint = resolveApiUrl('/api/chat');
  const startedAt = Date.now();
  const ctrl = new AbortController();
  const onOuterAbort = () => ctrl.abort();
  outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  const timer = window.setTimeout(() => ctrl.abort(), remaining);

  options.onStatus?.({ mode: 'chat', text: 'Leonie antwortet …' });

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify(buildPayload(options, false, remaining, false)),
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
      throw new Error(errMsg);
    }

    const data = (await res.json()) as {
      text?: string;
      usedWebSearch?: boolean;
      sources?: SourceCitation[];
      error?: string;
      attempts?: number;
      fallbackUsed?: boolean;
      modelsTried?: string[];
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

    const serverAttempts = typeof data.attempts === 'number' ? data.attempts : 1;
    return {
      fullText: text,
      usedWebSearch: Boolean(data.usedWebSearch),
      sources,
      modeUsed: 'json-fallback',
      attempts: priorAttempts + serverAttempts,
      fallbackUsed: true,
      modelsTried: Array.isArray(data.modelsTried) ? data.modelsTried : undefined,
    };
  } catch (err) {
    const elapsed = Date.now() - startedAt;
    if (outerSignal.aborted) {
      throw new DOMException('Abgebrochen', 'AbortError');
    }
    const isTimeout = ctrl.signal.aborted;
    const isNetwork = err instanceof TypeError;
    const finalMsg = isTimeout
      ? TIMEOUT_ERROR_DE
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

export async function streamChatWithLeonie(
  options: StreamChatOptions
): Promise<StreamChatResult> {
  const endpoint = resolveApiUrl('/api/chat');
  const startedAt = Date.now();
  const totalBudgetMs =
    options.webSearch === 'on' ? WEB_SEARCH_TOTAL_BUDGET_MS : NORMAL_TOTAL_BUDGET_MS;
  const deadlineAt = startedAt + totalBudgetMs;
  const remainingMs = () => Math.max(0, deadlineAt - Date.now());
  const sseController = new AbortController();

  let firstTokenReceived = false;
  let wentBackground = false;
  let serverReportedAttempts: number | undefined;
  let serverFallbackUsed: boolean | undefined;
  let serverModelsTried: string[] | undefined;

  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      wentBackground = true;
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  // Single overall deadline timer shared with the server.
  const deadlineTimer = window.setTimeout(() => {
    if (!options.signal.aborted) {
      sseController.abort();
    }
  }, totalBudgetMs);

  const forwardAbort = () => sseController.abort();
  options.signal.addEventListener('abort', forwardAbort);

  let fullText = '';
  let usedWebSearch = false;
  let sources: SourceCitation[] = [];
  let explicitServerError: string | null = null;
  let lastHttpStatus: number | undefined;

  const trySingleFallback = async (reason: string): Promise<StreamChatResult> => {
    const rem = remainingMs();
    if (
      explicitServerError ||
      options.signal.aborted ||
      (typeof serverReportedAttempts === 'number' && serverReportedAttempts >= 2) ||
      rem < MIN_FALLBACK_BUDGET_MS
    ) {
      const msg = explicitServerError ?? (sseController.signal.aborted ? TIMEOUT_ERROR_DE : reason);
      throw new Error(msg);
    }
    recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, reason, lastHttpStatus);
    return await fetchUnaryFallback(
      options,
      options.signal,
      deadlineAt,
      serverReportedAttempts ?? 1
    );
  };

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify(buildPayload(options, true, totalBudgetMs, true)),
      signal: sseController.signal,
    });

    lastHttpStatus = response.status;

    if (!response.ok) {
      let errMsg = `Der Server hat mit HTTP ${response.status} geantwortet.`;
      let serverHandledError = false;
      try {
        const json = (await response.json()) as { error?: string; attempts?: number };
        if (json?.error) {
          errMsg = json.error;
          serverHandledError = true;
        }
        if (typeof json?.attempts === 'number') {
          serverReportedAttempts = json.attempts;
        }
      } catch {
        // Fallback-Text behalten (z. B. Proxy-HTML-Fehlerseite)
      }
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, errMsg, response.status);
      // Only fall back on bare proxy 502/503 responses where our server did not already respond with JSON error.
      if (!serverHandledError && isProxyTransportStatus(response.status)) {
        return await trySingleFallback(`HTTP ${response.status} ohne Server-JSON — einmaliger Fallback`);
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
        attempts?: number;
        fallbackUsed?: boolean;
        modelsTried?: string[];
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
        attempts: typeof data.attempts === 'number' ? data.attempts : 1,
        fallbackUsed: Boolean(data.fallbackUsed),
        modelsTried: Array.isArray(data.modelsTried) ? data.modelsTried : undefined,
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
            }
            fullText += event.text;
            options.onDelta(event.text);
          } else if (event.type === 'sources' && Array.isArray(event.sources)) {
            sources = event.sources as SourceCitation[];
            options.onSources?.(sources);
          } else if (event.type === 'done') {
            usedWebSearch = Boolean(event.usedWebSearch);
            if (typeof event.attempts === 'number') serverReportedAttempts = event.attempts;
            if (typeof event.fallbackUsed === 'boolean') serverFallbackUsed = event.fallbackUsed;
            if (Array.isArray(event.modelsTried)) {
              serverModelsTried = event.modelsTried.filter((m): m is string => typeof m === 'string');
            }
          } else if (event.type === 'error' && typeof event.message === 'string') {
            explicitServerError = event.message;
            if (typeof event.attempts === 'number') serverReportedAttempts = event.attempts;
            if (typeof event.fallbackUsed === 'boolean') serverFallbackUsed = event.fallbackUsed;
            if (Array.isArray(event.modelsTried)) {
              serverModelsTried = event.modelsTried.filter((m): m is string => typeof m === 'string');
            }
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
      } catch {
        if (options.signal.aborted) {
          throw new DOMException('Abgebrochen', 'AbortError');
        }
        if (explicitServerError && !fullText.trim()) {
          recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, explicitServerError, lastHttpStatus);
          throw new Error(explicitServerError);
        }
        if (!fullText.trim()) {
          if (sseController.signal.aborted) {
            recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, TIMEOUT_ERROR_DE, lastHttpStatus);
            throw new Error(TIMEOUT_ERROR_DE);
          }
          return await trySingleFallback(
            wentBackground
              ? 'App wechselte in den Hintergrund — einmaliger JSON-Fallback'
              : 'SSE-Stream unterbrochen — einmaliger JSON-Fallback'
          );
        }
        recordDiagnostic('sse', '/api/chat', true, Date.now() - startedAt, 'Teilantwort empfangen, Stream endete vorzeitig', lastHttpStatus);
        return {
          fullText,
          usedWebSearch,
          sources,
          modeUsed: 'sse',
          attempts: serverReportedAttempts,
          fallbackUsed: serverFallbackUsed,
          modelsTried: serverModelsTried,
        };
      }
    }

    if (explicitServerError && !fullText.trim()) {
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, explicitServerError, lastHttpStatus);
      throw new Error(explicitServerError);
    }

    // Silent empty SSE close without explicit server error: at most one bounded fallback if budget remains.
    if (!fullText.trim()) {
      if (options.signal.aborted) {
        throw new DOMException('Abgebrochen', 'AbortError');
      }
      return await trySingleFallback('SSE leer beendet — einmaliger JSON-Fallback');
    }

    recordDiagnostic('sse', '/api/chat', true, Date.now() - startedAt, 'Stream erfolgreich abgeschlossen', lastHttpStatus);
    return {
      fullText,
      usedWebSearch,
      sources,
      modeUsed: 'sse',
      attempts: serverReportedAttempts,
      fallbackUsed: serverFallbackUsed,
      modelsTried: serverModelsTried,
    };
  } catch (err) {
    if (options.signal.aborted) {
      throw new DOMException('Abgebrochen', 'AbortError');
    }
    if (explicitServerError && !fullText.trim()) {
      throw new Error(explicitServerError);
    }
    if (sseController.signal.aborted && !fullText.trim()) {
      recordDiagnostic('sse', '/api/chat', false, Date.now() - startedAt, TIMEOUT_ERROR_DE, lastHttpStatus);
      throw new Error(TIMEOUT_ERROR_DE);
    }
    if (err instanceof TypeError && !fullText.trim() && remainingMs() >= MIN_FALLBACK_BUDGET_MS) {
      return await trySingleFallback('Netzwerkfehler — einmaliger JSON-Fallback');
    }
    throw err instanceof Error ? err : new Error('Unbekannter Verbindungsfehler.');
  } finally {
    window.clearTimeout(deadlineTimer);
    options.signal.removeEventListener('abort', forwardAbort);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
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
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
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
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      memories?: Array<{ content: string; category: MemoryCategory }>;
    } | null;
    return Array.isArray(data?.memories) ? data.memories : [];
  } catch {
    return [];
  } finally {
    window.clearTimeout(timer);
  }
}

export interface OnlineChatEvidenceItem {
  eventType: Extract<
    CompetenceEventType,
    'mistake' | 'correction' | 'comprehension' | 'apply' | 'transfer'
  >;
  explicitEntryId?: string;
  topicHint?: string;
  summaryDe?: string;
  score?: number;
  mistake?: string;
  correction?: string;
  stage?: 'detected' | 'validated';
  validationVerdict?: EvidenceValidationVerdict;
  validationMethod?: EvidenceValidationMethod;
  errorOrigin?: EvidenceErrorOrigin;
  validationChecks?: ValidationCheckDetail[];
  transferRelation?: TransferRelationCheck;
}

export interface OnlineChatEvidencePayload extends Partial<OnlineChatEvidenceItem> {
  detected: boolean;
  degraded?: boolean;
  events?: OnlineChatEvidenceItem[];
}

export function normalizeOnlineEvidenceEvents(
  onlineEv: OnlineChatEvidencePayload
): OnlineChatEvidenceItem[] {
  if (Array.isArray(onlineEv.events) && onlineEv.events.length > 0) {
    return onlineEv.events;
  }
  if (!onlineEv.eventType) {
    return [];
  }
  return [
    {
      eventType: onlineEv.eventType,
      explicitEntryId: onlineEv.explicitEntryId,
      topicHint: onlineEv.topicHint,
      summaryDe: onlineEv.summaryDe,
      score: onlineEv.score,
      mistake: onlineEv.mistake,
      correction: onlineEv.correction,
      ...(onlineEv.stage ? { stage: onlineEv.stage } : {}),
      ...(onlineEv.validationVerdict ? { validationVerdict: onlineEv.validationVerdict } : {}),
      ...(onlineEv.validationMethod ? { validationMethod: onlineEv.validationMethod } : {}),
      ...(onlineEv.errorOrigin ? { errorOrigin: onlineEv.errorOrigin } : {}),
      ...(onlineEv.validationChecks ? { validationChecks: onlineEv.validationChecks } : {}),
      ...(onlineEv.transferRelation ? { transferRelation: onlineEv.transferRelation } : {}),
    },
  ];
}

export async function extractChatEvidenceOnline(
  userMessage: string,
  assistantReply: string,
  knowledgeCandidates: Array<{ id: string; title: string; domain: string }>
): Promise<OnlineChatEvidencePayload | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/evidence'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        userMessage,
        assistantReply,
        knowledgeCandidates: knowledgeCandidates.slice(0, 30),
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return { detected: false, degraded: true, events: [] };
    const data = (await res.json()) as OnlineChatEvidencePayload;
    return data ?? { detected: false, degraded: true, events: [] };
  } catch {
    return { detected: false, degraded: true, events: [] };
  } finally {
    window.clearTimeout(timer);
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
