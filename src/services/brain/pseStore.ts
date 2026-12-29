/**
 * LEONIE 4.3.2 – Phase 2.1: PSE Research Store
 *
 * Persists ResearchCase dossiers inside the existing brain metadata storage
 * key (`leonie_v2_brain_meta_v1`) to avoid duplicate persistence layers and keep
 * research records strictly separated from the verified Knowledge Store.
 *
 * NOTE: Storing or updating a ResearchCase NEVER promotes content into
 * `knowledge` and NEVER invents evidence, sources, or competence scores.
 */

import type { KnowledgeDomain } from '../../types/brain';
import type {
  ResearchCase,
  ResearchCaseStage,
  ResearchErrorEntry,
  ResearchEvidenceClaim,
  ResearchEvidenceVerdict,
  ResearchHypothesisRecord,
  ResearchHypothesisStatus,
  ResearchPerspective,
  ResearchPerspectiveNote,
  ResearchSource,
  ResearchSourceKind,
  ResearchSubQuestion,
  ResearchSubQuestionStatus,
  ResearchValidationMethod,
} from '../../types/pse';
import { PSE_LIMITS, RESEARCH_CASE_STAGES } from '../../types/pse';
import { createBrainId, isValidDomain } from './knowledgeStore';

// Reuses BrainMetaState storage key so there is a single source of truth (no duplicate persistence).
const BRAIN_META_KEY = 'leonie_v2_brain_meta_v1';

const VALID_STAGES = new Set<ResearchCaseStage>(RESEARCH_CASE_STAGES);
const VALID_SUBQ_STATUS = new Set<ResearchSubQuestionStatus>([
  'open',
  'researching',
  'answered-provisional',
  'blocked',
  'skipped',
]);
const VALID_SOURCE_KINDS = new Set<ResearchSourceKind>([
  'primary-paper',
  'textbook',
  'official',
  'web',
  'model-only',
]);
const VALID_EVIDENCE_VERDICTS = new Set<ResearchEvidenceVerdict>([
  'provisional',
  'supported',
  'contested',
  'refuted',
  'insufficient',
]);
const VALID_VALIDATION_METHODS = new Set<ResearchValidationMethod>([
  'pending',
  'deterministic-calc',
  'graph-check',
  'multi-source',
  'online-llm',
]);
const VALID_HYPOTHESIS_STATUS = new Set<ResearchHypothesisStatus>([
  'draft',
  'tested-supported',
  'tested-contradicted',
  'inconclusive',
]);
const VALID_PERSPECTIVES = new Set<ResearchPerspective>([
  'scientist',
  'critic',
  'developer',
  'examiner',
]);

function canUseStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function clampText(raw: unknown, maxLen: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
}

function optText(raw: unknown, maxLen: number): string | undefined {
  const s = clampText(raw, maxLen);
  return s ? s : undefined;
}

function safeIso(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? fallback : new Date(ts).toISOString();
}

function optIso(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? undefined : new Date(ts).toISOString();
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, PSE_LIMITS.maxUrlLen);
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

function extractDomainHost(url: string | undefined, explicitHost: unknown): string | undefined {
  const cleanHost = optText(explicitHost, 120);
  if (cleanHost) return cleanHost;
  if (!url) return undefined;
  try {
    return new URL(url).hostname.slice(0, 120);
  } catch {
    return undefined;
  }
}

function sanitizeStringList(raw: unknown, maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = clampText(item, maxItemLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeSubQuestions(raw: unknown): ResearchSubQuestion[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchSubQuestion[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<ResearchSubQuestion>;
    const question = clampText(o.question, PSE_LIMITS.maxQuestionLen);
    if (!question) continue;
    const id = optText(o.id, 64) ?? createBrainId('rsq');
    if (seen.has(id)) continue;
    seen.add(id);
    const status: ResearchSubQuestionStatus =
      typeof o.status === 'string' && VALID_SUBQ_STATUS.has(o.status as ResearchSubQuestionStatus)
        ? (o.status as ResearchSubQuestionStatus)
        : 'open';
    const answerSummary = optText(o.answerSummary, PSE_LIMITS.maxSummaryLen);
    out.push({
      id,
      question,
      status,
      ...(answerSummary ? { answerSummary } : {}),
      budgetCost: clampInt(o.budgetCost, 0, PSE_LIMITS.hardMaxApiCalls, 1),
    });
    if (out.length >= PSE_LIMITS.maxSubQuestions) break;
  }
  return out;
}

function sanitizeSources(raw: unknown, nowIso: string): ResearchSource[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchSource[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<ResearchSource>;
    const title = clampText(o.title, PSE_LIMITS.maxTitleLen);
    if (!title) continue;
    const id = optText(o.id, 64) ?? createBrainId('rsrc');
    if (seen.has(id)) continue;
    seen.add(id);
    const url = safeHttpUrl(o.url);
    const domainHost = extractDomainHost(url, o.domainHost);
    const sourceKind: ResearchSourceKind =
      typeof o.sourceKind === 'string' && VALID_SOURCE_KINDS.has(o.sourceKind as ResearchSourceKind)
        ? (o.sourceKind as ResearchSourceKind)
        : url
          ? 'web'
          : 'model-only';
    // Model-only sources are strictly capped at 72% confidence and stay provisional.
    const capLimit = sourceKind === 'model-only' ? 72 : 100;
    const confidenceCap = clampInt(o.confidenceCap, 0, capLimit, sourceKind === 'model-only' ? 72 : 85);
    const provisional = sourceKind === 'model-only' ? true : o.provisional !== false;
    out.push({
      id,
      ...(url ? { url } : {}),
      title,
      ...(domainHost ? { domainHost } : {}),
      sourceKind,
      retrievedAt: safeIso(o.retrievedAt, nowIso),
      provisional,
      confidenceCap,
      claims: sanitizeStringList(o.claims, PSE_LIMITS.maxSourceClaims, PSE_LIMITS.maxShortTextLen),
      conflictFlag: Boolean(o.conflictFlag),
    });
    if (out.length >= PSE_LIMITS.maxSources) break;
  }
  return out;
}

function sanitizeEvidenceClaims(raw: unknown, nowIso: string): ResearchEvidenceClaim[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchEvidenceClaim[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<ResearchEvidenceClaim>;
    const statementDe = clampText(o.statementDe, PSE_LIMITS.maxSummaryLen);
    if (!statementDe) continue;
    const id = optText(o.id, 64) ?? createBrainId('rclm');
    if (seen.has(id)) continue;
    seen.add(id);
    const verdict: ResearchEvidenceVerdict =
      typeof o.verdict === 'string' && VALID_EVIDENCE_VERDICTS.has(o.verdict as ResearchEvidenceVerdict)
        ? (o.verdict as ResearchEvidenceVerdict)
        : 'provisional';
    const validationMethod: ResearchValidationMethod =
      typeof o.validationMethod === 'string' &&
      VALID_VALIDATION_METHODS.has(o.validationMethod as ResearchValidationMethod)
        ? (o.validationMethod as ResearchValidationMethod)
        : 'pending';
    const noteDe = optText(o.noteDe, PSE_LIMITS.maxShortTextLen);
    out.push({
      id,
      statementDe,
      sourceIds: sanitizeStringList(o.sourceIds, PSE_LIMITS.maxClaimSourceIds, 64),
      provisional: o.provisional !== false,
      verdict,
      validationMethod,
      recordedAt: safeIso(o.recordedAt, nowIso),
      ...(noteDe ? { noteDe } : {}),
    });
    if (out.length >= PSE_LIMITS.maxEvidenceClaims) break;
  }
  return out;
}

function sanitizeHypotheses(raw: unknown, nowIso: string): ResearchHypothesisRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchHypothesisRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<ResearchHypothesisRecord>;
    const statementDe = clampText(o.statementDe, PSE_LIMITS.maxSummaryLen);
    if (!statementDe) continue;
    const id = optText(o.id, 64) ?? createBrainId('rhyp');
    if (seen.has(id)) continue;
    seen.add(id);
    const status: ResearchHypothesisStatus =
      typeof o.status === 'string' && VALID_HYPOTHESIS_STATUS.has(o.status as ResearchHypothesisStatus)
        ? (o.status as ResearchHypothesisStatus)
        : 'draft';
    const causalMechanismDe = optText(o.causalMechanismDe, PSE_LIMITS.maxSummaryLen);
    const linkedEntryId = optText(o.linkedEntryId, 80);
    out.push({
      id,
      statementDe,
      ...(causalMechanismDe ? { causalMechanismDe } : {}),
      falsificationCriteria:
        clampText(o.falsificationCriteria, PSE_LIMITS.maxShortTextLen) ||
        'Noch zu definieren (Falsifizierbarkeitskriterium offen).',
      status,
      ...(linkedEntryId ? { linkedEntryId } : {}),
      createdAt: safeIso(o.createdAt, nowIso),
    });
    if (out.length >= PSE_LIMITS.maxHypotheses) break;
  }
  return out;
}

function sanitizePerspectiveNotes(raw: unknown, nowIso: string): ResearchPerspectiveNote[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchPerspectiveNote[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<ResearchPerspectiveNote>;
    if (typeof o.perspective !== 'string' || !VALID_PERSPECTIVES.has(o.perspective as ResearchPerspective)) {
      continue;
    }
    const summaryDe = clampText(o.summaryDe, PSE_LIMITS.maxSummaryLen);
    if (!summaryDe) continue;
    const id = optText(o.id, 64) ?? createBrainId('rnote');
    if (seen.has(id)) continue;
    seen.add(id);
    const nextAction = optText(o.nextAction, PSE_LIMITS.maxShortTextLen);
    out.push({
      id,
      perspective: o.perspective as ResearchPerspective,
      timestamp: safeIso(o.timestamp, nowIso),
      summaryDe,
      blockingIssues: sanitizeStringList(
        o.blockingIssues,
        PSE_LIMITS.maxBlockingIssues,
        PSE_LIMITS.maxShortTextLen
      ),
      ...(nextAction ? { nextAction } : {}),
    });
    if (out.length >= PSE_LIMITS.maxPerspectiveNotes) break;
  }
  return out;
}

function sanitizeErrorHistory(raw: unknown, nowIso: string): ResearchErrorEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchErrorEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Partial<ResearchErrorEntry>;
    const message = clampText(o.message, PSE_LIMITS.maxShortTextLen);
    if (!message) continue;
    const id = optText(o.id, 64) ?? createBrainId('rerr');
    if (seen.has(id)) continue;
    seen.add(id);
    const stage: ResearchCaseStage =
      typeof o.stage === 'string' && VALID_STAGES.has(o.stage as ResearchCaseStage)
        ? (o.stage as ResearchCaseStage)
        : 'gap-detected';
    out.push({
      id,
      timestamp: safeIso(o.timestamp, nowIso),
      stage,
      message,
      recoverable: o.recoverable !== false,
    });
    if (out.length >= PSE_LIMITS.maxErrorHistory) break;
  }
  return out;
}

/**
 * Validates, clamps, and normalizes a single ResearchCase without fabricating evidence or scores.
 * Returns null if the object is corrupted or lacks mandatory identity fields (id/title/researchQuestion).
 */
export function sanitizeResearchCase(raw: unknown): ResearchCase | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Partial<ResearchCase>;
  const id = optText(o.id, 80);
  const title = clampText(o.title, PSE_LIMITS.maxTitleLen);
  const researchQuestion = clampText(o.researchQuestion, PSE_LIMITS.maxQuestionLen);
  if (!id || !title || !researchQuestion) return null;

  const nowIso = new Date().toISOString();
  const domain: KnowledgeDomain = isValidDomain(o.domain) ? o.domain : 'Naturwissenschaften';
  const relatedDomains = Array.isArray(o.relatedDomains)
    ? Array.from(
        new Set(
          o.relatedDomains.filter(
            (d): d is KnowledgeDomain => isValidDomain(d) && d !== domain
          )
        )
      ).slice(0, PSE_LIMITS.maxRelatedDomains)
    : [];

  const stage: ResearchCaseStage =
    typeof o.stage === 'string' && VALID_STAGES.has(o.stage as ResearchCaseStage)
      ? (o.stage as ResearchCaseStage)
      : 'gap-detected';

  const maxApiCalls = clampInt(
    o.maxApiCalls,
    1,
    PSE_LIMITS.hardMaxApiCalls,
    PSE_LIMITS.defaultMaxApiCalls
  );
  const apiCallsUsed = clampInt(o.apiCallsUsed, 0, PSE_LIMITS.hardMaxApiCalls * 10, 0);

  const linkedGoalId = optText(o.linkedGoalId, 80);
  const derivedFromGapId = optText(o.derivedFromGapId, 100);
  const nextReviewAt = optIso(o.nextReviewAt);

  return {
    id,
    title,
    domain,
    relatedDomains,
    createdAt: safeIso(o.createdAt, nowIso),
    updatedAt: safeIso(o.updatedAt, nowIso),
    stage,
    researchQuestion,
    subQuestions: sanitizeSubQuestions(o.subQuestions),
    ...(linkedGoalId ? { linkedGoalId } : {}),
    linkedEntryIds: sanitizeStringList(o.linkedEntryIds, PSE_LIMITS.maxLinkedEntryIds, 80),
    sources: sanitizeSources(o.sources, nowIso),
    evidenceClaims: sanitizeEvidenceClaims(o.evidenceClaims, nowIso),
    hypotheses: sanitizeHypotheses(o.hypotheses, nowIso),
    perspectiveNotes: sanitizePerspectiveNotes(o.perspectiveNotes, nowIso),
    ...(nextReviewAt ? { nextReviewAt } : {}),
    apiCallsUsed,
    maxApiCalls,
    errorHistory: sanitizeErrorHistory(o.errorHistory, nowIso),
    ...(derivedFromGapId ? { derivedFromGapId } : {}),
  };
}

/**
 * Sanitizes a list of ResearchCases: drops corrupted items, deduplicates by ID
 * (keeping the first valid entry), and enforces the hard cap of 40 cases.
 */
export function sanitizeResearchCases(raw: unknown): ResearchCase[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchCase[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    const clean = sanitizeResearchCase(item);
    if (!clean || seenIds.has(clean.id)) continue;
    seenIds.add(clean.id);
    out.push(clean);
    if (out.length >= PSE_LIMITS.maxCases) break;
  }
  return out;
}

/** Deep-clones a sanitized ResearchCase list to protect snapshots against mutation. */
export function cloneResearchCases(cases: ResearchCase[]): ResearchCase[] {
  return sanitizeResearchCases(cases).map((c) => ({
    ...c,
    relatedDomains: [...c.relatedDomains],
    subQuestions: c.subQuestions.map((sq) => ({ ...sq })),
    linkedEntryIds: [...c.linkedEntryIds],
    sources: c.sources.map((s) => ({ ...s, claims: [...s.claims] })),
    evidenceClaims: c.evidenceClaims.map((ev) => ({ ...ev, sourceIds: [...ev.sourceIds] })),
    hypotheses: c.hypotheses.map((h) => ({ ...h })),
    perspectiveNotes: c.perspectiveNotes.map((n) => ({
      ...n,
      blockingIssues: [...n.blockingIssues],
    })),
    errorHistory: c.errorHistory.map((er) => ({ ...er })),
  }));
}

export interface PersistBrainMetaOptions {
  /**
   * Only set to `true` for explicit whole-state replacements such as
   * snapshot restore or backup import. Regular React `brainMeta` updates MUST
   * leave this `false`/omitted so newer persisted `researchCases` in
   * `localStorage` can never be overwritten by stale React state.
   */
  authoritativeResearchCases?: boolean;
}

type ResearchCaseListener = (cases: ResearchCase[]) => void;

const researchCaseListeners = new Set<ResearchCaseListener>();

function notifyResearchCaseListeners(cases: ResearchCase[]): void {
  if (researchCaseListeners.size === 0) return;
  for (const listener of researchCaseListeners) {
    try {
      listener(cloneResearchCases(cases));
    } catch {
      // Listener errors must never break persistence.
    }
  }
}

/**
 * Subscribes to authoritative `ResearchCase[]` writes made via `pseStore`
 * (`createResearchCase`, `updateResearchCase`, `deleteResearchCase`,
 * `saveResearchCases`, or authoritative snapshot/backup restores).
 */
export function subscribeResearchCases(listener: ResearchCaseListener): () => void {
  researchCaseListeners.add(listener);
  return () => {
    researchCaseListeners.delete(listener);
  };
}

function readBrainMetaRaw(): Record<string, unknown> {
  if (!canUseStorage()) return {};
  try {
    const raw = window.localStorage.getItem(BRAIN_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function hasPersistedResearchCasesKey(rawMeta: Record<string, unknown>): boolean {
  return (
    Object.prototype.hasOwnProperty.call(rawMeta, 'researchCases') &&
    Array.isArray(rawMeta.researchCases)
  );
}

/**
 * Returns the authoritative `ResearchCase[]` list from `localStorage` whenever
 * the `researchCases` array key is present (including `[]` after deleting all
 * cases), falling back to `fallback` only when storage has no `researchCases`
 * key yet or storage is unavailable.
 */
export function readAuthoritativeResearchCases(fallback?: ResearchCase[]): ResearchCase[] {
  const rawMeta = readBrainMetaRaw();
  if (hasPersistedResearchCasesKey(rawMeta)) {
    return sanitizeResearchCases(rawMeta.researchCases);
  }
  return sanitizeResearchCases(fallback);
}

export function loadResearchCases(): ResearchCase[] {
  const meta = readBrainMetaRaw();
  return sanitizeResearchCases(meta.researchCases);
}

export function saveResearchCases(cases: ResearchCase[]): boolean {
  if (!canUseStorage()) return false;
  try {
    const meta = readBrainMetaRaw();
    const cleaned = sanitizeResearchCases(cases);
    window.localStorage.setItem(
      BRAIN_META_KEY,
      JSON.stringify({
        ...meta,
        researchCases: cleaned,
      })
    );
    notifyResearchCaseListeners(cleaned);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reconciles a draft `BrainMetaState` with the persisted `researchCases` in
 * `localStorage` (unless `options.authoritativeResearchCases` is `true`, used
 * strictly by snapshot restore / backup import).
 */
export function reconcileBrainMetaWithPersistedResearchCases<
  T extends { researchCases?: ResearchCase[] },
>(draftMeta: T, options?: PersistBrainMetaOptions): T {
  const authoritative = options?.authoritativeResearchCases === true;
  const finalCases = authoritative
    ? sanitizeResearchCases(draftMeta.researchCases)
    : readAuthoritativeResearchCases(draftMeta.researchCases);
  return {
    ...draftMeta,
    researchCases: cloneResearchCases(finalCases),
  };
}

/**
 * Synchronously reconciles and persists a `BrainMetaState` update to
 * `leonie_v2_brain_meta_v1` without overwriting newer `researchCases` written
 * directly via `pseStore` (e.g. `createResearchCase`, `updateResearchCase`,
 * `deleteResearchCase`).
 */
export function persistBrainMetaSafely<T extends { researchCases?: ResearchCase[] }>(
  draftMeta: T,
  options?: PersistBrainMetaOptions
): T {
  const rawMeta = readBrainMetaRaw();
  const reconciled = reconcileBrainMetaWithPersistedResearchCases(draftMeta, options);
  if (canUseStorage()) {
    try {
      window.localStorage.setItem(
        BRAIN_META_KEY,
        JSON.stringify({
          ...rawMeta,
          ...reconciled,
        })
      );
    } catch {
      // Storage quota full or blocked — return reconciled in-memory state cleanly.
    }
  }
  if (options?.authoritativeResearchCases === true) {
    notifyResearchCaseListeners(reconciled.researchCases ?? []);
  }
  return reconciled;
}

export interface CreateResearchCaseInput {
  id?: string;
  title: string;
  domain: KnowledgeDomain;
  relatedDomains?: KnowledgeDomain[];
  stage?: ResearchCaseStage;
  researchQuestion: string;
  subQuestions?: ResearchSubQuestion[];
  linkedGoalId?: string;
  linkedEntryIds?: string[];
  sources?: ResearchSource[];
  evidenceClaims?: ResearchEvidenceClaim[];
  hypotheses?: ResearchHypothesisRecord[];
  perspectiveNotes?: ResearchPerspectiveNote[];
  nextReviewAt?: string;
  maxApiCalls?: number;
  derivedFromGapId?: string;
}

export type UpdateResearchCasePatch = Partial<
  Omit<ResearchCase, 'id' | 'createdAt'>
>;

import { evaluateResearchDuplication } from './pseDeduplicationEngine';

/**
 * Creates, sanitizes, and persists a new ResearchCase dossier.
 * Does NOT touch the Knowledge Store or fabricate evidence/scores.
 */
export function createResearchCase(input: CreateResearchCaseInput): ResearchCase | null {
  const existingCases = loadResearchCases();
  const dupCheck = evaluateResearchDuplication(
    {
      id: input.id,
      question: input.researchQuestion,
      domain: input.domain,
      derivedFromGapId: input.derivedFromGapId,
    },
    { existingCases }
  );

  // If there is an exact-match or active-overlap, return the existing active case instead of creating a duplicate
  if ((dupCheck.verdict === 'exact-match' || dupCheck.verdict === 'active-overlap') && dupCheck.matchedCaseId) {
    const found = getResearchCase(dupCheck.matchedCaseId);
    if (found) return found;
  }

  const nowIso = new Date().toISOString();
  const draft: Record<string, unknown> = {
    id: optText(input.id, 80) ?? createBrainId('rcase'),
    title: input.title,
    domain: input.domain,
    relatedDomains: input.relatedDomains ?? [],
    createdAt: nowIso,
    updatedAt: nowIso,
    stage: input.stage ?? 'gap-detected',
    researchQuestion: input.researchQuestion,
    subQuestions: input.subQuestions ?? [],
    linkedGoalId: input.linkedGoalId,
    linkedEntryIds: input.linkedEntryIds ?? [],
    sources: input.sources ?? [],
    evidenceClaims: input.evidenceClaims ?? [],
    hypotheses: input.hypotheses ?? [],
    perspectiveNotes: input.perspectiveNotes ?? [],
    nextReviewAt: input.nextReviewAt,
    apiCallsUsed: 0,
    maxApiCalls: input.maxApiCalls ?? PSE_LIMITS.defaultMaxApiCalls,
    errorHistory: [],
    derivedFromGapId: input.derivedFromGapId,
  };
  const created = sanitizeResearchCase(draft);
  if (!created) return null;

  const existing = loadResearchCases().filter((c) => c.id !== created.id);
  saveResearchCases([created, ...existing]);
  return created;
}

export function getResearchCase(id: string): ResearchCase | null {
  const cleanId = optText(id, 80);
  if (!cleanId) return null;
  return loadResearchCases().find((c) => c.id === cleanId) ?? null;
}

/**
 * Updates an existing ResearchCase cleanly, preserving its `id` and `createdAt`,
 * validating all fields through sanitizeResearchCase, and bumping `updatedAt`.
 */
export function updateResearchCase(
  id: string,
  patch: UpdateResearchCasePatch
): ResearchCase | null {
  const cleanId = optText(id, 80);
  if (!cleanId) return null;
  const cases = loadResearchCases();
  const idx = cases.findIndex((c) => c.id === cleanId);
  if (idx === -1) return null;

  const prev = cases[idx];
  const merged = sanitizeResearchCase({
    ...prev,
    ...patch,
    id: prev.id,
    createdAt: prev.createdAt,
    updatedAt: new Date().toISOString(),
  });
  if (!merged) return null;

  const next = [...cases];
  next[idx] = merged;
  saveResearchCases(next);
  return merged;
}

export function deleteResearchCase(id: string): boolean {
  const cleanId = optText(id, 80);
  if (!cleanId) return false;
  const cases = loadResearchCases();
  const next = cases.filter((c) => c.id !== cleanId);
  if (next.length === cases.length) return false;
  return saveResearchCases(next);
}
