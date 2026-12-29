import type {
  ChatMessage,
  ChatThread,
  ConnectionDiagnostic,
  MemoryCategory,
  MemoryItem,
  OfflineModelMeta,
  PersistedBackup,
  PersistedBrainBackup,
  PersonalitySettings,
  VoiceSettings,
} from '../types/leonie';
import { migrateKnowledgeEntryCompetence } from '../services/brain/competenceEngine';
import { sanitizeKnowledgeEntry } from '../services/brain/knowledgeStore';
import { sanitizeResearchCases } from '../services/brain/pseStore';
import {
  sanitizePendingChatEvidences,
  sanitizePendingEvidenceResolutions,
} from '../services/brain/learningEngine';

const STORAGE_KEYS = {
  threads: 'leonie_v2_threads',
  activeThreadId: 'leonie_v2_active_thread',
  memories: 'leonie_v2_memories',
  personality: 'leonie_v2_personality',
  voice: 'leonie_v2_voice',
  offlineModel: 'leonie_v2_offline_model',
  diagnostics: 'leonie_v2_diagnostics',
} as const;

export const MEMORY_CATEGORIES: MemoryCategory[] = [
  'Persönlich',
  'Alltag',
  'Musik & Film',
  'Autos & Reisen',
  'Geld & Job',
  'Beziehungen',
  'Sonstiges',
];

export const DEFAULT_PERSONALITY: PersonalitySettings = {
  arrogance: 68,
  warmth: 46,
  sarcasm: 65,
  playfulness: 62,
  initiative: 62,
  replyLength: 'kurz',
  autoMemory: true,
  autoStarter: true,
  webSearchMode: 'auto',
};

export const DEFAULT_VOICE: VoiceSettings = {
  voiceURI: '',
  rate: 1.02,
  pitch: 1.03,
  volume: 1,
  autoSpeak: false,
  wakeWordEnabled: false,
  wakeWordAction: 'voice-mode',
  provider: 'browser-de',
  ttsMode: 'auto',
  sttMode: 'auto',
};

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createEmptyThread(title = 'Neuer Chat'): ChatThread {
  const now = new Date().toISOString();
  return {
    id: createId('chat'),
    title,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Migrates older Leonie localStorage keys if a user already had data stored on the same origin.
function tryMigrateLegacyThreads(): ChatThread[] {
  const legacyKeys = ['leonie_threads', 'leonie_chats', 'leonie_history', 'chat_history'];
  for (const key of legacyKeys) {
    const data = safeReadJson<unknown>(key);
    if (Array.isArray(data) && data.length > 0) {
      const first = data[0] as Record<string, unknown>;
      if (Array.isArray(first?.messages)) {
        return data as ChatThread[];
      }
      if (typeof first?.content === 'string' && (first?.role === 'user' || first?.role === 'assistant')) {
        const now = new Date().toISOString();
        return [
          {
            id: createId('chat'),
            title: 'Importierter Verlauf',
            messages: data.map((m) => {
              const item = m as Record<string, unknown>;
              return {
                id: typeof item.id === 'string' ? item.id : createId('msg'),
                role: item.role === 'assistant' ? 'assistant' : 'user',
                content: String(item.content ?? ''),
                createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
              };
            }),
            createdAt: now,
            updatedAt: now,
          },
        ];
      }
    }
  }
  return [];
}

function tryMigrateLegacyMemories(): MemoryItem[] {
  const legacyKeys = ['leonie_memories', 'leonie_memory', 'memories'];
  for (const key of legacyKeys) {
    const data = safeReadJson<unknown>(key);
    if (Array.isArray(data) && data.length > 0) {
      const now = new Date().toISOString();
      return data
        .map((m) => {
          if (typeof m === 'string' && m.trim()) {
            return {
              id: createId('mem'),
              content: m.trim(),
              category: 'Sonstiges' as MemoryCategory,
              source: 'manual' as const,
              createdAt: now,
              updatedAt: now,
            };
          }
          const obj = m as Record<string, unknown>;
          const content = typeof obj?.content === 'string' ? obj.content.trim() : typeof obj?.text === 'string' ? obj.text.trim() : '';
          if (!content) return null;
          return {
            id: typeof obj.id === 'string' ? obj.id : createId('mem'),
            content,
            category: MEMORY_CATEGORIES.includes(obj.category as MemoryCategory)
              ? (obj.category as MemoryCategory)
              : 'Sonstiges',
            source: obj.source === 'auto' ? 'auto' : 'manual',
            createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
            updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
          } as MemoryItem;
        })
        .filter((x): x is MemoryItem => x !== null);
    }
  }
  return [];
}

export function sanitizeThreads(raw: unknown): ChatThread[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const out: ChatThread[] = [];
  const seenThreadIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const t = item as Partial<ChatThread>;
    const id = typeof t.id === 'string' && t.id.trim() ? t.id.trim() : createId('chat');
    if (seenThreadIds.has(id)) continue;
    seenThreadIds.add(id);

    const rawMessages = Array.isArray(t.messages) ? t.messages : [];
    const messages: ChatMessage[] = [];
    for (const rawMsg of rawMessages) {
      if (!rawMsg || typeof rawMsg !== 'object' || Array.isArray(rawMsg)) continue;
      const m = rawMsg as Partial<ChatMessage>;
      const role: ChatMessage['role'] = m.role === 'assistant' ? 'assistant' : 'user';
      const content = typeof m.content === 'string' ? m.content : String(m.content ?? '');
      messages.push({
        ...m,
        id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : createId('msg'),
        role,
        content,
        createdAt: typeof m.createdAt === 'string' && m.createdAt ? m.createdAt : now,
        isStreaming: false,
      });
    }

    out.push({
      id,
      title: typeof t.title === 'string' && t.title.trim() ? t.title.trim() : 'Gespräch',
      messages,
      createdAt: typeof t.createdAt === 'string' && t.createdAt ? t.createdAt : now,
      updatedAt: typeof t.updatedAt === 'string' && t.updatedAt ? t.updatedAt : now,
    });
  }
  return out;
}

export function sanitizeMemories(raw: unknown): MemoryItem[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const out: MemoryItem[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const m = item as Partial<MemoryItem>;
    const content = typeof m.content === 'string' ? m.content.trim() : '';
    if (!content) continue;
    const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : createId('mem');
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      content: content.slice(0, 300),
      category: MEMORY_CATEGORIES.includes(m.category as MemoryCategory)
        ? (m.category as MemoryCategory)
        : 'Sonstiges',
      source: m.source === 'auto' ? 'auto' : 'manual',
      createdAt: typeof m.createdAt === 'string' && m.createdAt ? m.createdAt : now,
      updatedAt: typeof m.updatedAt === 'string' && m.updatedAt ? m.updatedAt : now,
      ...(m.syncStatus === 'pending' || m.syncStatus === 'synced' ? { syncStatus: m.syncStatus } : {}),
    });
  }
  return out;
}

export function loadThreads(): ChatThread[] {
  const stored = safeReadJson<unknown>(STORAGE_KEYS.threads);
  const sanitized = sanitizeThreads(stored);
  if (sanitized.length > 0) {
    return sanitized;
  }
  const migrated = sanitizeThreads(tryMigrateLegacyThreads());
  if (migrated.length > 0) {
    saveThreads(migrated);
    return migrated;
  }
  return [createEmptyThread()];
}

export function saveThreads(threads: ChatThread[]): void {
  const cleaned = threads.map((t) => ({
    ...t,
    messages: t.messages.map(({ isStreaming: _s, ...rest }) => rest),
  }));
  safeWriteJson(STORAGE_KEYS.threads, cleaned);
}

export function loadActiveThreadId(fallbackId: string): string {
  try {
    return window.localStorage.getItem(STORAGE_KEYS.activeThreadId) || fallbackId;
  } catch {
    return fallbackId;
  }
}

export function saveActiveThreadId(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.activeThreadId, id);
  } catch {
    // Speicher voll oder blockiert
  }
}

export function loadMemories(): MemoryItem[] {
  const stored = safeReadJson<unknown>(STORAGE_KEYS.memories);
  if (Array.isArray(stored)) return sanitizeMemories(stored);
  const migrated = sanitizeMemories(tryMigrateLegacyMemories());
  if (migrated.length > 0) {
    saveMemories(migrated);
    return migrated;
  }
  return [];
}

export function saveMemories(memories: MemoryItem[]): void {
  safeWriteJson(STORAGE_KEYS.memories, memories);
}

export function loadPersonality(): PersonalitySettings {
  const stored = safeReadJson<Partial<PersonalitySettings>>(STORAGE_KEYS.personality);
  return { ...DEFAULT_PERSONALITY, ...(stored ?? {}) };
}

export function savePersonality(personality: PersonalitySettings): void {
  safeWriteJson(STORAGE_KEYS.personality, personality);
}

export function loadVoiceSettings(): VoiceSettings {
  const stored = safeReadJson<Partial<VoiceSettings>>(STORAGE_KEYS.voice);
  return { ...DEFAULT_VOICE, ...(stored ?? {}) };
}

export function saveVoiceSettings(voice: VoiceSettings): void {
  safeWriteJson(STORAGE_KEYS.voice, voice);
}

export function loadOfflineModelMeta(): OfflineModelMeta | null {
  const meta = safeReadJson<OfflineModelMeta>(STORAGE_KEYS.offlineModel);
  if (!meta || typeof meta.modelId !== 'string') return null;
  return meta;
}

export function saveOfflineModelMeta(meta: OfflineModelMeta): void {
  safeWriteJson(STORAGE_KEYS.offlineModel, meta);
}

export function clearOfflineModelMeta(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.offlineModel);
  } catch {
    // ignore
  }
}

export function loadDiagnostics(): ConnectionDiagnostic[] {
  const items = safeReadJson<ConnectionDiagnostic[]>(STORAGE_KEYS.diagnostics);
  return Array.isArray(items) ? items.slice(0, 12) : [];
}

export function appendDiagnostic(entry: ConnectionDiagnostic): ConnectionDiagnostic[] {
  const prev = loadDiagnostics();
  const next = [entry, ...prev].slice(0, 12);
  safeWriteJson(STORAGE_KEYS.diagnostics, next);
  return next;
}

export function clearDiagnostics(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.diagnostics);
  } catch {
    // ignore
  }
}

export function exportAllData(
  threads: ChatThread[],
  memories: MemoryItem[],
  personality: PersonalitySettings,
  voice: VoiceSettings,
  brain?: PersistedBrainBackup
): string {
  const payload: PersistedBackup = {
    version: brain ? (brain.version ?? 6) : 2,
    exportedAt: new Date().toISOString(),
    threads: threads.map((t) => ({
      ...t,
      messages: t.messages.map(({ isStreaming: _s, ...rest }) => rest),
    })),
    memories,
    personality,
    voice,
    ...(brain ? { brain } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedBackup(raw: string): Partial<PersistedBackup> | null {
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedBackup>;
    if (!parsed || typeof parsed !== 'object') return null;

    let brain: PersistedBrainBackup | undefined;
    if (parsed.brain && typeof parsed.brain === 'object' && !Array.isArray(parsed.brain)) {
      const b = parsed.brain as Partial<PersistedBrainBackup>;
      const rawKnowledge = Array.isArray(b.knowledge) ? b.knowledge : [];
      const knowledge = rawKnowledge
        .map((k) => sanitizeKnowledgeEntry(k))
        .filter((k): k is NonNullable<typeof k> => Boolean(k))
        .map((k) => migrateKnowledgeEntryCompetence(k));
      const tasks = Array.isArray(b.tasks) ? b.tasks : [];
      const errors = Array.isArray(b.errors) ? b.errors : [];
      const proposals = Array.isArray(b.proposals) ? b.proposals : [];
      const snapshots = Array.isArray(b.snapshots) ? b.snapshots : [];
      brain = {
        version: typeof b.version === 'number' ? b.version : 1,
        knowledge,
        tasks,
        errors,
        proposals,
        snapshots,
        lastSelfTest: b.lastSelfTest && typeof b.lastSelfTest === 'object' ? b.lastSelfTest : null,
        progress:
          b.progress && typeof b.progress === 'object'
            ? b.progress
            : {
                totalEntries: knowledge.length,
                learnedEntries: knowledge.filter((k) => k?.origin === 'learned').length,
                verifiedEntries: knowledge.filter((k) => k?.status === 'verified').length,
                completedTasks: tasks.filter((t) => t?.status === 'done').length,
                errorCount: errors.length,
                lastUpdatedAt: new Date().toISOString(),
              },
        ...(Array.isArray(b.quizzes) ? { quizzes: b.quizzes } : {}),
        ...(Array.isArray(b.logs) ? { logs: b.logs } : {}),
        ...(b.budget && typeof b.budget === 'object' ? { budget: b.budget } : {}),
        ...(Array.isArray(b.evolutionProposals) ? { evolutionProposals: b.evolutionProposals } : {}),
        ...(b.versionMeta && typeof b.versionMeta === 'object' ? { versionMeta: b.versionMeta } : {}),
        ...(Array.isArray(b.goals) ? { goals: b.goals } : {}),
        ...(Array.isArray(b.verifications) ? { verifications: b.verifications } : {}),
        ...(Array.isArray(b.benchmarks) ? { benchmarks: b.benchmarks } : {}),
        ...(b.codebaseManifest && typeof b.codebaseManifest === 'object'
          ? { codebaseManifest: b.codebaseManifest }
          : {}),
        ...(b.sandbox && typeof b.sandbox === 'object' ? { sandbox: b.sandbox } : {}),
        ...(Array.isArray(b.pendingChatEvidences)
          ? { pendingChatEvidences: sanitizePendingChatEvidences(b.pendingChatEvidences) }
          : {}),
        ...(Array.isArray(b.pendingEvidenceResolutions)
          ? {
              pendingEvidenceResolutions: sanitizePendingEvidenceResolutions(
                b.pendingEvidenceResolutions
              ),
            }
          : {}),
        ...(Array.isArray(b.researchCases)
          ? { researchCases: sanitizeResearchCases(b.researchCases) }
          : {}),
      };
    }

    return {
      threads: Array.isArray(parsed.threads) ? sanitizeThreads(parsed.threads) : undefined,
      memories: Array.isArray(parsed.memories) ? sanitizeMemories(parsed.memories) : undefined,
      personality:
        parsed.personality && typeof parsed.personality === 'object' && !Array.isArray(parsed.personality)
          ? { ...DEFAULT_PERSONALITY, ...parsed.personality }
          : undefined,
      voice:
        parsed.voice && typeof parsed.voice === 'object' && !Array.isArray(parsed.voice)
          ? { ...DEFAULT_VOICE, ...parsed.voice }
          : undefined,
      ...(brain ? { brain } : {}),
    };
  } catch {
    return null;
  }
}

export function formatTimeDe(iso: string): string {
  try {
    return new Intl.DateTimeFormat('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function formatDateDe(iso: string): string {
  try {
    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function formatRelativeDayDe(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return formatTimeDe(iso);

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      d.getFullYear() === yesterday.getFullYear() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getDate() === yesterday.getDate();
    if (isYesterday) return 'Gestern';

    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
    }).format(d);
  } catch {
    return '';
  }
}
