import type {
  BenchmarkComparison,
  EpistemicCategory,
  EvolutionChangeProposal,
  ImprovementProposal,
  KnowledgeDomain,
  KnowledgeEntry,
  LearningBudgetState,
  LearningErrorRecord,
  LearningGoal,
  LearningLogEntry,
  LearningTask,
  QuizOutcome,
  QuizRecord,
  TaskPriority,
  TaskSource,
  VerificationRecord,
} from '../../types/brain';
import type {
  PendingChatEvidence,
  PendingEvidenceResolution,
} from '../../types/competence';
import type { ResearchCase } from '../../types/pse';
import { sanitizeResearchCases } from './pseStore';
import {
  classifySourceKindFromUrl,
  computeSourceConfidenceCap,
  extractDomainHostFromUrl,
  normalizeHttpUrl,
  type GroundedClaimPayload,
  type GroundedConflictPayload,
  type GroundedSourcePayload,
  type GroundingStatus,
} from './researchSourceUtils';
import { resolveApiUrl } from '../chatClient';
import {
  createBrainId,
  findRelevantKnowledge,
  isValidCategory,
  isValidDomain,
} from './knowledgeStore';
import {
  computeTopicFingerprint,
  createInitialBudget,
  normalizeBudgetForToday,
} from './autonomousPlanner';
import { detectDomains } from './reasoningEngine';

export const BRAIN_META_STORAGE_KEY = 'leonie_v2_brain_meta_v1';

export interface BrainMetaState {
  tasks: LearningTask[];
  errors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
  quizzes: QuizRecord[];
  logs: LearningLogEntry[];
  budget: LearningBudgetState;
  evolutionProposals: EvolutionChangeProposal[];
  // Cognitive Intelligence 3.0
  goals: LearningGoal[];
  verifications: VerificationRecord[];
  benchmarks: BenchmarkComparison[];
  // Leonie 4.3.2: Unassigned/ambiguous chat evidences preserved without misassignment
  pendingChatEvidences?: PendingChatEvidence[];
  // Leonie 4.3.2-E: Persistent auditable log of assigned/dismissed pending evidences
  pendingEvidenceResolutions?: PendingEvidenceResolution[];
  // Leonie 4.3.2 Phase 2.1: Persistent PSE research cases (staging memory, separate from knowledge)
  researchCases?: ResearchCase[];
}

export function sanitizePendingChatEvidences(raw: unknown): PendingChatEvidence[] {
  if (!Array.isArray(raw)) return [];
  const validTypes = new Set(['mistake', 'correction', 'comprehension', 'apply', 'transfer']);
  const out: PendingChatEvidence[] = [];
  const seenKeys = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<PendingChatEvidence>;
    if (
      typeof o.id !== 'string' ||
      typeof o.timestamp !== 'string' ||
      typeof o.eventType !== 'string' ||
      !validTypes.has(o.eventType) ||
      typeof o.dedupKey !== 'string' ||
      !o.dedupKey ||
      seenKeys.has(o.dedupKey)
    ) {
      continue;
    }
    seenKeys.add(o.dedupKey);
    out.push({
      id: o.id.slice(0, 64),
      timestamp: o.timestamp,
      assignmentStatus: o.assignmentStatus === 'ambiguous' ? 'ambiguous' : 'unassigned',
      eventType: o.eventType as PendingChatEvidence['eventType'],
      topicHint: typeof o.topicHint === 'string' ? o.topicHint.slice(0, 200) : '',
      summaryDe: typeof o.summaryDe === 'string' ? o.summaryDe.slice(0, 140) : '',
      ...(typeof o.score === 'number' && Number.isFinite(o.score)
        ? { score: Math.max(0, Math.min(100, Math.round(o.score))) }
        : {}),
      ...(typeof o.mistake === 'string' && o.mistake.trim()
        ? { mistake: o.mistake.slice(0, 200) }
        : {}),
      ...(typeof o.correction === 'string' && o.correction.trim()
        ? { correction: o.correction.slice(0, 200) }
        : {}),
      reasonDe: typeof o.reasonDe === 'string' ? o.reasonDe.slice(0, 220) : '',
      dedupKey: o.dedupKey.slice(0, 160),
      ...(o.stage === 'detected' || o.stage === 'validated' ? { stage: o.stage } : {}),
      ...(o.validationVerdict === 'valid' ||
      o.validationVerdict === 'invalid' ||
      o.validationVerdict === 'incomplete' ||
      o.validationVerdict === 'ambiguous' ||
      o.validationVerdict === 'unverifiable'
        ? { validationVerdict: o.validationVerdict }
        : {}),
      ...(typeof o.validationMethod === 'string'
        ? { validationMethod: o.validationMethod }
        : {}),
      ...(o.errorOrigin === 'leonie-error' ||
      o.errorOrigin === 'task-error' ||
      o.errorOrigin === 'user-misconception' ||
      o.errorOrigin === 'interpretation-error' ||
      o.errorOrigin === 'insufficient-data'
        ? { errorOrigin: o.errorOrigin }
        : {}),
      ...(Array.isArray(o.validationChecks)
        ? { validationChecks: o.validationChecks.slice(0, 6) }
        : {}),
      ...(o.transferRelation && typeof o.transferRelation === 'object'
        ? { transferRelation: o.transferRelation }
        : {}),
    });
    if (out.length >= 40) break;
  }
  return out;
}

export function sanitizePendingEvidenceResolutions(raw: unknown): PendingEvidenceResolution[] {
  if (!Array.isArray(raw)) return [];
  const validTypes = new Set(['mistake', 'correction', 'comprehension', 'apply', 'transfer']);
  const validOutcomes = new Set(['validated-applied', 'linked-only', 'dismissed']);
  const out: PendingEvidenceResolution[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<PendingEvidenceResolution>;
    if (
      typeof o.id !== 'string' ||
      !o.id ||
      seenIds.has(o.id) ||
      typeof o.pendingId !== 'string' ||
      !o.pendingId ||
      typeof o.dedupKey !== 'string' ||
      !o.dedupKey ||
      typeof o.resolvedAt !== 'string' ||
      (o.status !== 'assigned' && o.status !== 'dismissed') ||
      typeof o.outcome !== 'string' ||
      !validOutcomes.has(o.outcome) ||
      typeof o.eventType !== 'string' ||
      !validTypes.has(o.eventType)
    ) {
      continue;
    }
    const sanitizedOriginal = sanitizePendingChatEvidences(o.original ? [o.original] : [])[0];
    if (!sanitizedOriginal) continue;
    seenIds.add(o.id);
    out.push({
      id: o.id.slice(0, 64),
      pendingId: o.pendingId.slice(0, 64),
      dedupKey: o.dedupKey.slice(0, 160),
      status: o.status,
      outcome: o.outcome as PendingEvidenceResolution['outcome'],
      resolvedAt: o.resolvedAt,
      eventType: o.eventType as PendingEvidenceResolution['eventType'],
      topicHint: typeof o.topicHint === 'string' ? o.topicHint.slice(0, 200) : '',
      summaryDe: typeof o.summaryDe === 'string' ? o.summaryDe.slice(0, 140) : '',
      reasonDe: typeof o.reasonDe === 'string' ? o.reasonDe.slice(0, 240) : '',
      ...(typeof o.targetEntryId === 'string' && o.targetEntryId
        ? { targetEntryId: o.targetEntryId.slice(0, 64) }
        : {}),
      ...(typeof o.targetEntryTitle === 'string' && o.targetEntryTitle
        ? { targetEntryTitle: o.targetEntryTitle.slice(0, 140) }
        : {}),
      ...(typeof o.evidenceId === 'string' && o.evidenceId
        ? { evidenceId: o.evidenceId.slice(0, 64) }
        : {}),
      original: sanitizedOriginal,
    });
    if (out.length >= 80) break;
  }
  return out;
}

function canUseStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function loadBrainMeta(): BrainMetaState {
  const empty: BrainMetaState = {
    tasks: [],
    errors: [],
    proposals: [],
    quizzes: [],
    logs: [],
    budget: createInitialBudget(),
    evolutionProposals: [],
    goals: [],
    verifications: [],
    benchmarks: [],
    pendingChatEvidences: [],
    pendingEvidenceResolutions: [],
    researchCases: [],
  };
  if (!canUseStorage()) return empty;
  try {
    const raw = window.localStorage.getItem(BRAIN_META_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<BrainMetaState>;
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks.slice(0, 80) : [],
      errors: Array.isArray(parsed.errors) ? parsed.errors.slice(0, 60) : [],
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals.slice(0, 40) : [],
      quizzes: Array.isArray(parsed.quizzes) ? parsed.quizzes.slice(0, 80) : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 120) : [],
      budget: normalizeBudgetForToday(parsed.budget),
      evolutionProposals: Array.isArray(parsed.evolutionProposals)
        ? parsed.evolutionProposals.slice(0, 40)
        : [],
      goals: Array.isArray(parsed.goals) ? parsed.goals.slice(0, 30) : [],
      verifications: Array.isArray(parsed.verifications) ? parsed.verifications.slice(0, 80) : [],
      benchmarks: Array.isArray(parsed.benchmarks) ? parsed.benchmarks.slice(0, 20) : [],
      pendingChatEvidences: sanitizePendingChatEvidences(parsed.pendingChatEvidences),
      pendingEvidenceResolutions: sanitizePendingEvidenceResolutions(
        parsed.pendingEvidenceResolutions
      ),
      researchCases: sanitizeResearchCases(parsed.researchCases),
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
  reason = 'Manuell oder durch Wissenslücke angelegt.',
  meta?: {
    priority?: TaskPriority;
    priorityReason?: string;
    source?: TaskSource;
    suggestedNextTopics?: string[];
  }
): LearningTask {
  const cleanQ = question.trim().slice(0, 260);
  return {
    id: createBrainId('task'),
    domain,
    question: cleanQ,
    reason: reason.trim().slice(0, 220),
    status: 'queued',
    createdAt: new Date().toISOString(),
    priority: meta?.priority ?? 'medium',
    priorityReason: meta?.priorityReason,
    source: meta?.source ?? 'manual',
    attempts: 0,
    persistentGap: false,
    suggestedNextTopics: meta?.suggestedNextTopics,
    fingerprint: computeTopicFingerprint(domain, cleanQ),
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
  // Phase 2.2 Multi-Source Research & Grounding (optional for backward compatibility)
  retrievedAt?: string;
  groundingStatus?: GroundingStatus;
  insufficientGrounding?: boolean;
  searchQueries?: string[];
  searchError?: boolean;
  sources?: GroundedSourcePayload[];
  claims?: GroundedClaimPayload[];
  conflicts?: GroundedConflictPayload[];
}

const LEARN_CACHE_KEY = 'leonie_v2_brain_cache_v1';
const LEARN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedLearnEntry {
  key: string;
  savedAt: number;
  result: OnlineLearnResult;
}

export function makeLearnCacheKey(
  domain: KnowledgeDomain,
  question: string,
  verifyMode: 'auto' | 'fast' | 'search' = 'auto'
): string {
  const bucket = verifyMode === 'fast' ? 'fast' : 'web';
  return `${domain}::${bucket}::${question.trim().toLowerCase().replace(/\s+/g, ' ')}`;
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
  const cacheKey = makeLearnCacheKey(domain, cleanQuestion, verifyMode);

  // Return cached successful entry immediately unless user explicitly requested a fresh web search.
  if (verifyMode !== 'search') {
    const cached = readLearnCache(cacheKey);
    if (cached) return cached;
  }

  const ctrl = new AbortController();
  const timeoutMs = verifyMode === 'search' ? 24000 : 16000;
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/learn'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({ question: cleanQuestion, domain, verifyMode }),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (Partial<OnlineLearnResult> & { error?: string })
      | null;
    if (!res.ok) {
      throw new Error(data?.error || `Lernabruf fehlgeschlagen (HTTP ${res.status}).`);
    }
    if (!data || !data.title || !data.content) {
      throw new Error('Die Recherche hat keinen vollständigen Wissenseintrag zurückgegeben.');
    }

    const retrievedAt =
      typeof data.retrievedAt === 'string' && !Number.isNaN(Date.parse(data.retrievedAt))
        ? new Date(data.retrievedAt).toISOString()
        : undefined;

    const sanitizedSources: GroundedSourcePayload[] | undefined = Array.isArray(data.sources)
      ? data.sources
          .filter((s): s is GroundedSourcePayload => Boolean(s && typeof s === 'object'))
          .slice(0, 12)
          .map((s) => {
            const url = normalizeHttpUrl(s.url);
            const title =
              typeof s.title === 'string' && s.title.trim()
                ? s.title.trim().slice(0, 140)
                : url
                  ? extractDomainHostFromUrl(url) || url.slice(0, 120)
                  : 'Reines Modellwissen (ohne externe Quelle)';
            const sourceKind = url ? classifySourceKindFromUrl(url, title) : 'model-only';
            const maxCap = computeSourceConfidenceCap(sourceKind);
            const confidenceCap =
              typeof s.confidenceCap === 'number' && Number.isFinite(s.confidenceCap)
                ? Math.max(0, Math.min(maxCap, Math.round(s.confidenceCap)))
                : maxCap;
            const srcRetrievedAt =
              typeof s.retrievedAt === 'string' && !Number.isNaN(Date.parse(s.retrievedAt))
                ? new Date(s.retrievedAt).toISOString()
                : retrievedAt ?? new Date().toISOString();
            return {
              ...(url ? { url, domainHost: extractDomainHostFromUrl(url) } : {}),
              title,
              sourceKind,
              retrievedAt: srcRetrievedAt,
              provisional: true as const,
              confidenceCap,
              claims: Array.isArray(s.claims)
                ? s.claims.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 8)
                : [],
              conflictFlag: Boolean(s.conflictFlag),
            };
          })
      : undefined;

    const groundedUrlSet = new Set(
      (sanitizedSources ?? []).map((s) => s.url).filter((u): u is string => Boolean(u))
    );

    const sanitizedClaims: GroundedClaimPayload[] | undefined = Array.isArray(data.claims)
      ? data.claims
          .filter((c): c is GroundedClaimPayload => Boolean(c && typeof c === 'object' && typeof c.statementDe === 'string' && c.statementDe.trim()))
          .slice(0, 12)
          .map((c) => {
            const validUrls = Array.isArray(c.sourceUrls)
              ? Array.from(
                  new Set(
                    c.sourceUrls
                      .map((u) => normalizeHttpUrl(u))
                      .filter((u): u is string => Boolean(u && groundedUrlSet.has(u)))
                  )
                ).slice(0, 8)
              : [];
            const verdict: GroundedClaimPayload['verdict'] =
              c.verdict === 'contested'
                ? 'contested'
                : c.verdict === 'insufficient'
                  ? 'insufficient'
                  : 'provisional';
            return {
              statementDe: c.statementDe.trim().slice(0, 460),
              sourceUrls: validUrls,
              provisional: true as const,
              verdict,
              ...(typeof c.noteDe === 'string' && c.noteDe.trim()
                ? { noteDe: c.noteDe.trim().slice(0, 240) }
                : {}),
            };
          })
      : undefined;

    const sanitizedConflicts: GroundedConflictPayload[] | undefined = Array.isArray(data.conflicts)
      ? data.conflicts
          .filter((cf): cf is GroundedConflictPayload => Boolean(cf && typeof cf === 'object' && typeof cf.summaryDe === 'string' && cf.summaryDe.trim()))
          .slice(0, 8)
          .map((cf) => ({
            topicDe: typeof cf.topicDe === 'string' && cf.topicDe.trim() ? cf.topicDe.trim().slice(0, 80) : 'Quellenwiderspruch',
            summaryDe: cf.summaryDe.trim().slice(0, 320),
            sourceUrls: Array.isArray(cf.sourceUrls)
              ? Array.from(
                  new Set(
                    cf.sourceUrls
                      .map((u) => normalizeHttpUrl(u))
                      .filter((u): u is string => Boolean(u && groundedUrlSet.has(u)))
                  )
                ).slice(0, 6)
              : [],
          }))
      : undefined;

    const groundingStatus: GroundingStatus | undefined =
      data.groundingStatus === 'grounded' ||
      data.groundingStatus === 'insufficient' ||
      data.groundingStatus === 'model-only'
        ? data.groundingStatus
        : undefined;

    const rawSourceUrl = normalizeHttpUrl(data.sourceUrl);
    const verifiedSourceUrl =
      rawSourceUrl &&
      (Array.isArray(sanitizedSources)
        ? groundedUrlSet.has(rawSourceUrl)
        : Boolean(data.usedWebSearch))
        ? rawSourceUrl
        : undefined;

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
      sourceUrl: verifiedSourceUrl,
      usedWebSearch: Boolean(data.usedWebSearch),
      cached: Boolean(data.cached),
      uncertaintyNote: String(data.uncertaintyNote || '').trim(),
      relatedHints: Array.isArray(data.relatedHints)
        ? data.relatedHints.filter((s): s is string => typeof s === 'string').slice(0, 6)
        : [],
      ...(retrievedAt ? { retrievedAt } : {}),
      ...(groundingStatus ? { groundingStatus } : {}),
      ...(typeof data.insufficientGrounding === 'boolean'
        ? { insufficientGrounding: data.insufficientGrounding }
        : {}),
      ...(Array.isArray(data.searchQueries)
        ? { searchQueries: data.searchQueries.filter((q): q is string => typeof q === 'string').slice(0, 8) }
        : {}),
      ...(typeof data.searchError === 'boolean' ? { searchError: data.searchError } : {}),
      ...(sanitizedSources ? { sources: sanitizedSources } : {}),
      ...(sanitizedClaims ? { claims: sanitizedClaims } : {}),
      ...(sanitizedConflicts ? { conflicts: sanitizedConflicts } : {}),
    };
    // Strictly cache ONLY successful, grounded/model-complete results — never failed or insufficient searches.
    if (!result.searchError && !result.insufficientGrounding) {
      writeLearnCache(cacheKey, result);
    }
    return result;
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error(
        verifyMode === 'search'
          ? 'Zeitüberschreitung bei der Recherche (24 s). Bitte später erneut versuchen.'
          : 'Zeitüberschreitung beim Lernen (16 s). Bitte später erneut versuchen.'
      );
    }
    throw err instanceof Error ? err : new Error('Online-Lernen fehlgeschlagen.');
  } finally {
    window.clearTimeout(timer);
  }
}

export interface GeneratedQuizQuestion {
  question: string;
  expectedPoints: string[];
}

export async function generateQuizForEntry(entry: KnowledgeEntry): Promise<GeneratedQuizQuestion> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 14000);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/quiz'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        mode: 'generate',
        entry: {
          title: entry.title,
          domain: entry.domain,
          content: entry.content,
          category: entry.category,
        },
      }),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (Partial<GeneratedQuizQuestion> & { error?: string })
      | null;
    if (!res.ok) {
      throw new Error(data?.error || `Frage-Erzeugung fehlgeschlagen (HTTP ${res.status}).`);
    }
    if (!data) {
      throw new Error('Keine Antwort vom Server erhalten.');
    }
    const question = typeof data.question === 'string' ? data.question.trim() : '';
    if (!question) {
      throw new Error('Es wurde keine Verständnisfrage zurückgegeben.');
    }
    const expectedPoints = Array.isArray(data.expectedPoints)
      ? data.expectedPoints.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 4)
      : [];
    return { question, expectedPoints };
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error('Zeitüberschreitung beim Erzeugen der Testfrage (14 s).');
    }
    throw err instanceof Error ? err : new Error('Testfrage konnte nicht erstellt werden.');
  } finally {
    window.clearTimeout(timer);
  }
}

export interface EvaluatedQuizResult {
  outcome: QuizOutcome;
  score: number;
  feedback: string;
  mistakeAnalysis: string;
  correctionHint: string;
}

export async function evaluateQuizAnswer(
  entry: KnowledgeEntry,
  question: string,
  expectedPoints: string[],
  givenAnswer: string
): Promise<EvaluatedQuizResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 14000);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/quiz'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        mode: 'evaluate',
        entry: {
          title: entry.title,
          domain: entry.domain,
          content: entry.content,
          category: entry.category,
        },
        question,
        expectedPoints,
        givenAnswer,
      }),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (Partial<EvaluatedQuizResult> & { error?: string })
      | null;
    if (!res.ok) {
      throw new Error(data?.error || `Auswertung fehlgeschlagen (HTTP ${res.status}).`);
    }
    if (!data) {
      throw new Error('Ungültige Serverantwort bei der Antwortprüfung.');
    }
    const outcome: QuizOutcome =
      data.outcome === 'passed' || data.outcome === 'partial' || data.outcome === 'failed'
        ? data.outcome
        : 'failed';
    if (typeof data.score !== 'number' || !Number.isFinite(data.score)) {
      throw new Error('Bewertung unvollständig: kein gültiger numerischer Score erhalten.');
    }
    const score = Math.max(0, Math.min(100, Math.round(data.score)));
    return {
      outcome,
      score,
      feedback: String(data.feedback || '').trim() || 'Auswertung abgeschlossen.',
      mistakeAnalysis: String(data.mistakeAnalysis || '').trim(),
      correctionHint: String(data.correctionHint || '').trim(),
    };
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error('Zeitüberschreitung bei der Antwortprüfung (14 s).');
    }
    throw err instanceof Error ? err : new Error('Antwort konnte nicht geprüft werden.');
  } finally {
    window.clearTimeout(timer);
  }
}
