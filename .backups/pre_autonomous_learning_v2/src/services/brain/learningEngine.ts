import type {
  EpistemicCategory,
  ImprovementProposal,
  KnowledgeDomain,
  KnowledgeEntry,
  LearningErrorRecord,
  LearningTask,
} from '../../types/brain';
import { resolveApiUrl } from '../chatClient';
import {
  createBrainId,
  findRelevantKnowledge,
  isValidCategory,
  isValidDomain,
} from './knowledgeStore';
import { detectDomains } from './reasoningEngine';

export const BRAIN_META_STORAGE_KEY = 'leonie_v2_brain_meta_v1';

export interface BrainMetaState {
  tasks: LearningTask[];
  errors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
}

function canUseStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function loadBrainMeta(): BrainMetaState {
  const empty: BrainMetaState = { tasks: [], errors: [], proposals: [] };
  if (!canUseStorage()) return empty;
  try {
    const raw = window.localStorage.getItem(BRAIN_META_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<BrainMetaState>;
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks.slice(0, 80) : [],
      errors: Array.isArray(parsed.errors) ? parsed.errors.slice(0, 60) : [],
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals.slice(0, 40) : [],
    };
  } catch {
    return empty;
  }
}

export function saveBrainMeta(meta: BrainMetaState): boolean {
  if (!canUseStorage()) return false;
  try {
    window.localStorage.setItem(BRAIN_META_STORAGE_KEY, JSON.stringify(meta));
    return true;
  } catch {
    return false;
  }
}

export interface KnowledgeGapResult {
  hasGap: boolean;
  domain: KnowledgeDomain;
  domains: KnowledgeDomain[];
  reason: string;
  alreadyKnown: string[];
  missing: string;
  toVerify: string;
  learningQuestion: string;
}

export function detectKnowledgeGap(
  query: string,
  entries: KnowledgeEntry[]
): KnowledgeGapResult | null {
  const clean = query.trim();
  if (clean.length < 12) return null;
  const domains = detectDomains(clean);
  if (domains.length === 0) return null;
  const hits = findRelevantKnowledge(clean, entries, 3);
  if (hits.length > 0) return null;

  const primaryDomain = domains[0];
  const domainTitles = entries
    .filter((e) => e.domain === primaryDomain)
    .slice(0, 3)
    .map((e) => e.title);

  return {
    hasGap: true,
    domain: primaryDomain,
    domains,
    reason: `Zu dieser Frage aus dem Bereich ${primaryDomain} liegt noch kein gespeicherter Wissenseintrag vor.`,
    alreadyKnown: domainTitles,
    missing: `Konkrete gesicherte Grundlage zu: „${clean.slice(0, 120)}${clean.length > 120 ? '…' : ''}“`,
    toVerify: `Einordnung (Fakt, Annahme, Hypothese oder offene Frage) sowie belastbare Quelle prüfen.`,
    learningQuestion: clean.slice(0, 220),
  };
}

export function formatKnowledgeGapContext(gap: KnowledgeGapResult): string {
  const lines = [
    `ERKANNTES WISSENSLÜCKEN-SIGNAL (${gap.domains.join(', ')}):`,
    `- Bereits vorhanden in ${gap.domain}: ${gap.alreadyKnown.length > 0 ? gap.alreadyKnown.join(', ') : 'noch keine passenden Einträge'}`,
    `- Fehlt lokal: ${gap.missing}`,
    `- Zu prüfen: ${gap.toVerify}`,
    '- Hinweis: Stelle nichts unbelegt als bewiesenen Fakt dar. Wenn du unsicher bist, sag das ehrlich.',
  ];
  return lines.join('\n').slice(0, 650);
}

export function createLearningTask(
  domain: KnowledgeDomain,
  question: string,
  reason = 'Manuell oder durch Wissenslücke angelegt.'
): LearningTask {
  return {
    id: createBrainId('task'),
    domain,
    question: question.trim().slice(0, 260),
    reason: reason.trim().slice(0, 220),
    status: 'queued',
    createdAt: new Date().toISOString(),
  };
}

export function createErrorRecord(
  topic: string,
  mistake: string,
  lesson: string
): LearningErrorRecord {
  return {
    id: createBrainId('err'),
    topic: topic.trim().slice(0, 120),
    mistake: mistake.trim().slice(0, 320),
    lesson: lesson.trim().slice(0, 320),
    createdAt: new Date().toISOString(),
  };
}

export function createImprovementProposal(
  title: string,
  description: string,
  area: ImprovementProposal['area']
): ImprovementProposal {
  return {
    id: createBrainId('prop'),
    title: title.trim().slice(0, 120),
    description: description.trim().slice(0, 420),
    area,
    status: 'proposed',
    createdAt: new Date().toISOString(),
  };
}

// Foreground-only review check (iOS PWAs cannot run true cron jobs while closed).
export function getDueReviews(entries: KnowledgeEntry[], maxAgeDays = 30): KnowledgeEntry[] {
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  return entries
    .filter((entry) => {
      if (entry.category === 'open-question' || entry.status === 'needs-review') {
        return true;
      }
      if (entry.category === 'assumption' || entry.status === 'provisional') {
        const ref = entry.lastReviewedAt || entry.updatedAt || entry.createdAt;
        const ts = Date.parse(ref);
        return Number.isNaN(ts) || ts < cutoff;
      }
      return false;
    })
    .slice(0, 12);
}

export interface OnlineLearnResult {
  domain: KnowledgeDomain;
  title: string;
  content: string;
  category: EpistemicCategory;
  confidence: number;
  source: string;
  sourceUrl?: string;
  usedWebSearch?: boolean;
  cached?: boolean;
  uncertaintyNote: string;
  relatedHints: string[];
}

const LEARN_CACHE_KEY = 'leonie_v2_brain_cache_v1';
const LEARN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedLearnEntry {
  key: string;
  savedAt: number;
  result: OnlineLearnResult;
}

function makeLearnCacheKey(domain: KnowledgeDomain, question: string): string {
  return `${domain}::${question.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

function readLearnCache(key: string): OnlineLearnResult | null {
  if (!canUseStorage()) return null;
  try {
    const raw = window.localStorage.getItem(LEARN_CACHE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as CachedLearnEntry[];
    if (!Array.isArray(list)) return null;
    const hit = list.find((item) => item.key === key);
    if (!hit || Date.now() - hit.savedAt > LEARN_CACHE_TTL_MS) return null;
    return { ...hit.result, cached: true };
  } catch {
    return null;
  }
}

function writeLearnCache(key: string, result: OnlineLearnResult): void {
  if (!canUseStorage()) return;
  try {
    const raw = window.localStorage.getItem(LEARN_CACHE_KEY);
    const prev = raw ? (JSON.parse(raw) as CachedLearnEntry[]) : [];
    const safePrev = Array.isArray(prev) ? prev : [];
    const next = [
      { key, savedAt: Date.now(), result: { ...result, cached: undefined } },
      ...safePrev.filter((item) => item.key !== key && Date.now() - item.savedAt <= LEARN_CACHE_TTL_MS),
    ].slice(0, 40);
    window.localStorage.setItem(LEARN_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export async function runOnlineLearningTask(
  question: string,
  domain: KnowledgeDomain,
  verifyMode: 'auto' | 'fast' | 'search' = 'auto'
): Promise<OnlineLearnResult> {
  const cleanQuestion = question.trim();
  const cacheKey = makeLearnCacheKey(domain, cleanQuestion);

  // Return cached successful entry immediately unless user explicitly requested a fresh web search.
  if (verifyMode !== 'search') {
    const cached = readLearnCache(cacheKey);
    if (cached) return cached;
  }

  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 16000);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/learn'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({ question: cleanQuestion, domain, verifyMode }),
      signal: ctrl.signal,
    });
    const data = (await res.json()) as Partial<OnlineLearnResult> & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Lernabruf fehlgeschlagen (HTTP ${res.status}).`);
    }
    if (!data.title || !data.content) {
      throw new Error('Die Recherche hat keinen vollständigen Wissenseintrag zurückgegeben.');
    }
    const result: OnlineLearnResult = {
      domain: isValidDomain(data.domain) ? data.domain : domain,
      title: String(data.title).trim(),
      content: String(data.content).trim(),
      category: isValidCategory(data.category) ? data.category : 'assumption',
      confidence:
        typeof data.confidence === 'number' && Number.isFinite(data.confidence)
          ? Math.max(0, Math.min(100, Math.round(data.confidence)))
          : 55,
      source: String(data.source || 'Online-Recherche (prüfbedürftig)').trim(),
      sourceUrl:
        typeof data.sourceUrl === 'string' && /^https?:\/\//i.test(data.sourceUrl)
          ? data.sourceUrl.trim()
          : undefined,
      usedWebSearch: Boolean(data.usedWebSearch),
      cached: Boolean(data.cached),
      uncertaintyNote: String(data.uncertaintyNote || '').trim(),
      relatedHints: Array.isArray(data.relatedHints)
        ? data.relatedHints.filter((s): s is string => typeof s === 'string').slice(0, 6)
        : [],
    };
    // Strictly cache ONLY successful verified results — never failed requests.
    writeLearnCache(cacheKey, result);
    return result;
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error('Zeitüberschreitung beim Lernen (16 s). Bitte später erneut versuchen.');
    }
    throw err instanceof Error ? err : new Error('Online-Lernen fehlgeschlagen.');
  } finally {
    window.clearTimeout(timer);
  }
}
