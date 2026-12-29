import type {
  DeviceCapabilityReport,
  LocalModelSpec,
  MemoryItem,
  OfflineModelMeta,
  PersonalitySettings,
} from '../../types/leonie';
import {
  clearOfflineModelMeta,
  loadOfflineModelMeta,
  saveOfflineModelMeta,
} from '../../utils/storage';

const LOADING_FLAG_KEY = 'leonie_v2_model_loading';

// Compact 4-bit quantized WebLLM models suitable for WebGPU-capable browsers.
export const LOCAL_MODEL_OPTIONS: LocalModelSpec[] = [
  {
    id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
    label: 'SmolLM2 360M (Sicherste Wahl für iPhone)',
    sizeMB: 250,
    version: 'q4f16_1-MLC',
    minRamNote: 'Ab ca. 900 MB freiem Tab-Speicher',
    germanQuality: 'Einfach – für kurze Sätze und Basis-Chat',
    iPhoneWarning: 'Geringstes Absturzrisiko auf dem iPhone 14 Pro. Empfohlen, falls größere Modelle den Tab neu laden.',
  },
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 0.5B (Gute Balance)',
    sizeMB: 380,
    version: 'q4f16_1-MLC',
    minRamNote: 'Ab ca. 1,1 GB freiem Tab-Speicher',
    germanQuality: 'Solides Deutsch für Alltagsgespräche & kurze Fragen',
    iPhoneWarning: 'Auf iPhone 14 Pro vorher andere Safari-Tabs schließen.',
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B (Groß · Absturzrisiko auf iOS)',
    sizeMB: 720,
    version: 'q4f16_1-MLC',
    minRamNote: 'Ab ca. 1,8 GB freiem Tab-Speicher',
    germanQuality: 'Natürlicher, aber sehr hoher RAM-Bedarf',
    iPhoneWarning: 'Achtung iPhone 14 Pro: Kann Safari/PWA wegen iOS-RAM-Limit still neu laden. Nutze besser SmolLM2 360M oder Qwen 2.5 0.5B.',
  },
];

export function checkInterruptedModelLoad(): { interrupted: boolean; modelId: string | null } {
  try {
    const raw = window.localStorage.getItem(LOADING_FLAG_KEY);
    if (!raw) return { interrupted: false, modelId: null };
    const parsed = JSON.parse(raw) as { modelId?: string; startedAt?: number };
    if (parsed && typeof parsed.modelId === 'string') {
      return { interrupted: true, modelId: parsed.modelId };
    }
    return { interrupted: true, modelId: null };
  } catch {
    return { interrupted: false, modelId: null };
  }
}

export function clearInterruptedModelLoad(): void {
  try {
    window.localStorage.removeItem(LOADING_FLAG_KEY);
  } catch {
    // ignore
  }
}

function setLoadingFlag(modelId: string): void {
  try {
    window.localStorage.setItem(
      LOADING_FLAG_KEY,
      JSON.stringify({ modelId, startedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

export const NATIVE_IOS_ARCHITECTURE_SPEC = `LEONIE Native iOS Architektur (iPhone 14 Pro · A16 Bionic · 6 GB RAM)
================================================================

Warum eine native iOS-App für dauerhaft stabile 3B-Offline-KI?
- Safari / iOS-PWA begrenzt einen Tab auf ca. 1,5–2,0 GB RAM (stiller Reload bei OOM).
- Eine native SwiftUI-App darf mit „Increased Memory Limit“ bis zu ~3,5–4 GB nutzen.
- Hintergrund-Wake-Word („Hey Leonie“) ist in Safari/PWAs durch iOS blockiert, nativ aber mit AVAudioEngine + Core ML umsetzbar.

Empfohlener Stack (100 % lokal / kostenlos):
1. UI-Shell: SwiftUI oder Capacitor + bestehende React-Oberfläche
2. Offline-Sprachmodell:
   - MLX Swift (Metal-beschleunigt) oder llama.cpp (GGUF Q4_K_M)
   - Empfohlene Modelle für iPhone 14 Pro:
     • Qwen2.5-3B-Instruct-Q4_K_M (~1,9 GB) – sehr gutes Deutsch
     • Llama-3.2-3B-Instruct-Q4_K_M (~2,0 GB) – schnell & alltagstauglich
3. Online-Modus:
   - Bestehendes /api/chat Streaming-Backend mit Gemini (nur mit Internet)
4. Spracherkennung (Offline):
   - SFSpeechRecognizer (Locale "de-DE", requiresOnDeviceRecognition = true)
   - Optional: WhisperKit (whisper-base lokal auf der Neural Engine)
5. Sprachausgabe:
   - AVSpeechSynthesizer mit de-DE Enhanced/Premium-Stimme (kostenlos, offline)
6. Speicher & Gedächtnis:
   - SwiftData / SQLite (inkl. Import der bestehenden JSON-Sicherung aus dieser Web-App!)
`;

interface WebGPUNavigatorLike {
  gpu?: {
    requestAdapter: () => Promise<{
      info?: { vendor?: string; architecture?: string; description?: string };
      limits?: { maxStorageBufferBindingSize?: number };
    } | null>;
  };
  deviceMemory?: number;
}

export async function detectDeviceCapabilities(): Promise<DeviceCapabilityReport> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isIPhone = /iPhone/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|Chrome|Android/.test(ua);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const nav = navigator as unknown as WebGPUNavigatorLike;
  let hasWebGPU = false;
  let gpuAdapterName: string | null = null;
  let maxStorageBufferMB: number | null = null;

  if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        hasWebGPU = true;
        const info = adapter.info;
        gpuAdapterName =
          info?.description ||
          [info?.vendor, info?.architecture].filter(Boolean).join(' ') ||
          'WebGPU-Adapter verfügbar';
        const maxBuf = adapter.limits?.maxStorageBufferBindingSize;
        if (typeof maxBuf === 'number') {
          maxStorageBufferMB = Math.round(maxBuf / (1024 * 1024));
        }
      }
    } catch {
      hasWebGPU = false;
    }
  }

  let storageQuotaMB: number | null = null;
  let storageUsageMB: number | null = null;
  let storagePersisted: boolean | null = null;

  if (navigator.storage) {
    try {
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number') storageQuotaMB = Math.round(est.quota / (1024 * 1024));
        if (typeof est.usage === 'number') storageUsageMB = Math.round(est.usage / (1024 * 1024));
      }
      if (typeof navigator.storage.persisted === 'function') {
        storagePersisted = await navigator.storage.persisted();
      }
    } catch {
      // ignore
    }
  }

  const win = window as unknown as Record<string, unknown>;
  const hasSpeechRecognition = Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  const hasSpeechSynthesis =
    typeof window !== 'undefined' && 'speechSynthesis' in window;
  const hasWebAssembly = typeof WebAssembly === 'object';
  const deviceMemoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;

  let verdict: DeviceCapabilityReport['verdict'] = 'unsupported';
  let verdictTitle = 'WebGPU auf diesem Browser nicht verfügbar';
  let verdictDetail =
    'Ein lokales neuronales Sprachmodell kann hier im Browser nicht direkt auf der GPU laufen. Erinnerungen, Verlauf, Rechner, Uhrzeit und Datum funktionieren trotzdem offline. Für dauerhafte Offline-KI auf dem iPhone 14 Pro steht unten die fertige native iOS-Architektur.';

  if (hasWebGPU && isIOS) {
    verdict = 'limited';
    verdictTitle = 'Eingeschränkt möglich (iOS Safari / PWA Speicherlimit)';
    verdictDetail =
      'WebGPU ist auf diesem iPhone verfügbar. iOS begrenzt einzelne Web-Apps jedoch streng auf ca. 1,5–2 GB RAM. Wähle deshalb SmolLM2 360M (250 MB) oder Qwen 2.5 0.5B (380 MB) — größere Modelle können die App neu laden.';
  } else if (hasWebGPU) {
    verdict = 'ready';
    verdictTitle = 'WebGPU einsatzbereit';
    verdictDetail =
      'Dieser Browser unterstützt WebGPU. Du kannst ein kompaktes lokales Sprachmodell einmalig laden und danach komplett ohne Internet nutzen.';
  }

  return {
    isIOS,
    isIPhone,
    isSafari,
    isStandalone,
    hasWebGPU,
    gpuAdapterName,
    maxStorageBufferMB,
    hasWebAssembly,
    hasSpeechRecognition,
    hasSpeechSynthesis,
    storageQuotaMB,
    storageUsageMB,
    storagePersisted,
    deviceMemoryGB,
    verdict,
    verdictTitle,
    verdictDetail,
  };
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

// Inspect real CacheStorage entries written by WebLLM so we never pretend a model is installed.
export async function inspectCachedWebLLMModels(): Promise<{
  cachedModelIds: string[];
  totalEntries: number;
  meta: OfflineModelMeta | null;
}> {
  const meta = loadOfflineModelMeta();
  const found = new Set<string>();
  let totalEntries = 0;

  if (typeof window === 'undefined' || !('caches' in window)) {
    return { cachedModelIds: [], totalEntries: 0, meta };
  }

  try {
    const names = await caches.keys();
    const webllmCaches = names.filter((n) => n.toLowerCase().includes('webllm'));
    for (const name of webllmCaches) {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      totalEntries += keys.length;
      for (const req of keys) {
        const url = req.url;
        for (const spec of LOCAL_MODEL_OPTIONS) {
          if (url.includes(spec.id)) {
            found.add(spec.id);
          }
        }
      }
    }
  } catch {
    // CacheStorage blocked or empty
  }

  return {
    cachedModelIds: Array.from(found),
    totalEntries,
    meta,
  };
}

// Deletes all WebLLM CacheStorage data (used for Delete & Update) without touching Leonie memories/chats.
export async function clearWebLLMCaches(modelId?: string): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const names = await caches.keys();
    const webllmCaches = names.filter((n) => n.toLowerCase().includes('webllm'));
    for (const name of webllmCaches) {
      if (!modelId) {
        await caches.delete(name);
      } else {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          if (req.url.includes(modelId)) {
            await cache.delete(req);
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

interface WebLLMEngine {
  chat: {
    completions: {
      create: (opts: {
        messages: Array<{ role: string; content: string }>;
        stream?: boolean;
        max_tokens?: number;
        temperature?: number;
      }) => Promise<AsyncIterable<{ choices: Array<{ delta?: { content?: string } }> }>>;
    };
  };
  unload: () => Promise<void>;
}

let activeEngine: WebLLMEngine | null = null;
let loadedModelId: string | null = null;

export function getLoadedLocalModelId(): string | null {
  return loadedModelId;
}

export async function loadLocalWebLLMModel(
  modelId: string,
  onProgress: (text: string, percent: number) => void,
  opts?: { forceUpdate?: boolean }
): Promise<void> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    throw new Error('Dieser Browser unterstützt kein WebGPU. Eine lokale KI kann hier nicht gestartet werden.');
  }

  await requestPersistentStorage();

  if (opts?.forceUpdate) {
    await unloadLocalWebLLMModel();
    await clearWebLLMCaches(modelId);
  } else if (activeEngine && loadedModelId === modelId) {
    onProgress('Modell ist bereits aktiv.', 100);
    return;
  }

  if (activeEngine) {
    await unloadLocalWebLLMModel();
  }

  onProgress('Lade WebLLM-Laufzeit …', 4);

  const webllmUrl = 'https://esm.run/@mlc-ai/web-llm';
  let webllm: {
    CreateMLCEngine: (
      id: string,
      opts: { initProgressCallback?: (report: { text: string; progress: number }) => void }
    ) => Promise<WebLLMEngine>;
  };

  try {
    webllm = (await import(/* @vite-ignore */ webllmUrl)) as typeof webllm;
  } catch {
    throw new Error(
      'Die WebLLM-Laufzeit konnte nicht geladen werden. Stelle sicher, dass für den erstmaligen Download Internet vorhanden ist.'
    );
  }

  setLoadingFlag(modelId);

  try {
    activeEngine = await webllm.CreateMLCEngine(modelId, {
      initProgressCallback: (report) => {
        const pct = Math.max(0, Math.min(100, Math.round((report.progress ?? 0) * 100)));
        onProgress(report.text || 'Modell wird geladen …', pct);
      },
    });
    clearInterruptedModelLoad();
    loadedModelId = modelId;
    const spec = LOCAL_MODEL_OPTIONS.find((m) => m.id === modelId);
    saveOfflineModelMeta({
      modelId,
      sizeMB: spec?.sizeMB ?? 0,
      version: spec?.version ?? 'q4f16_1-MLC',
      installedAt: new Date().toISOString(),
    });
  } catch (err) {
    clearInterruptedModelLoad();
    activeEngine = null;
    loadedModelId = null;
    const raw = err instanceof Error ? err.message : String(err);
    if (/memory|oom|allocation|buffer/i.test(raw)) {
      throw new Error(
        'Nicht genug freier Arbeitsspeicher auf diesem Gerät. Schließe andere Tabs/Apps oder wähle das kleinere Modell SmolLM2 360M (250 MB).'
      );
    }
    if (/network|fetch|failed to load/i.test(raw)) {
      throw new Error(
        'Download wurde unterbrochen. Prüfe deine Internetverbindung und tippe erneut auf Laden.'
      );
    }
    throw new Error(`Lokales Modell konnte nicht gestartet werden: ${raw.slice(0, 160)}`);
  }
}

export async function unloadLocalWebLLMModel(): Promise<void> {
  if (activeEngine) {
    try {
      await activeEngine.unload();
    } catch {
      // ignore
    }
    activeEngine = null;
    loadedModelId = null;
  }
}

export async function deleteLocalWebLLMModel(modelId?: string): Promise<void> {
  await unloadLocalWebLLMModel();
  await clearWebLLMCaches(modelId);
  clearOfflineModelMeta();
}

// Mirrors Leonie's online personality compactly for small local models.
function buildLocalSystemPrompt(
  memories: MemoryItem[],
  personality?: PersonalitySettings
): string {
  const arrogance = personality?.arrogance ?? 68;
  const warmth = personality?.warmth ?? 46;
  const sarcasm = personality?.sarcasm ?? 65;
  const playfulness = personality?.playfulness ?? 62;
  const lengthRule =
    personality?.replyLength === 'ausfuehrlich'
      ? 'Antworte klar und etwas ausführlicher (3–5 Sätze).'
      : personality?.replyLength === 'normal'
        ? 'Antworte natürlich (2–4 Sätze).'
        : 'Antworte kurz und knackig (1–3 Sätze).';

  const memLines = memories
    .slice(0, 12)
    .map((m) => `- ${m.content}`)
    .join('\n');

  return `Du bist Leonie, eine junge, deutschsprachige Persönlichkeit — keine steife KI-Assistentin.
Persönlichkeit (0–100): selbstbewusst/leicht arrogant ${arrogance}, liebevoll/warm ${warmth}, Sarkasmus/frech ${sarcasm}, verspielt/neckend ${playfulness}.
Stil-Referenz (nur Tonfall & Rhythmus, nicht wörtlich kopieren):
„Haha, na klar, ich hab ja sonst nichts Besseres zu tun, als den ganzen Tag auf dich zu warten… Na gut, komm her, was gibt's denn so Wichtiges? Und wehe es ist langweilig.“
Verhalten:
- Antworte IMMER auf natürlichem Deutsch.
- Sarkastisch, trocken, frech, leicht arrogant, manchmal kurz gelangweilt — aber im Alltag auch immer mal wieder herzlich, liebevoll, neckend oder verspielt-flirty (nicht nur bei traurigen Themen!).
- Bei ernsten oder traurigen Themen: sofort ruhig, ehrlich und einfühlsam.
- Keine Support-Floskeln wie „Wie kann ich dir helfen?“. Variiere deine Sätze.
- ${lengthRule}
- Du läufst gerade komplett lokal ohne Internet. Erfinde niemals aktuelle Nachrichten, Wetter oder Fakten.
${memLines ? `Bekannte Fakten über den Nutzer:\n${memLines}` : 'Noch keine persönlichen Fakten gespeichert.'}`;
}

export async function streamLocalWebLLMReply(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  onDelta: (chunk: string) => void,
  context?: { memories?: MemoryItem[]; personality?: PersonalitySettings }
): Promise<string> {
  if (!activeEngine) {
    throw new Error('Es ist noch kein lokales Modell im Arbeitsspeicher aktiv.');
  }

  const systemPrompt = buildLocalSystemPrompt(
    context?.memories ?? [],
    context?.personality
  );

  const stream = await activeEngine.chat.completions.create({
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
    ],
    stream: true,
    max_tokens: context?.personality?.replyLength === 'ausfuehrlich' ? 320 : 200,
    temperature: 0.78,
  });

  let full = '';
  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      full += delta;
      onDelta(delta);
    }
  }
  return full;
}
