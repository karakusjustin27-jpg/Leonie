/**
 * LEONIE – Phase 4.4-C: Unified Learning History Projection
 *
 * Pure, read-only projection over existing Brain & KnowledgeStore sources.
 * Rules:
 * - Zero mutations of original data.
 * - Zero new databases, storage keys, or parallel evidence pipelines.
 * - Zero invented archive counts, evidence, competence, or retention proofs.
 * - Makes existing rotation/storage caps strictly transparent.
 */

import type {
  KnowledgeEntry,
  LearningLogEntry,
  QuizRecord,
  VerificationRecord,
} from '../../types/brain';
import type {
  CompetenceLevel,
  PendingChatEvidence,
  PendingEvidenceResolution,
  RetentionStatusSummary,
} from '../../types/competence';
import {
  ensureCompetenceRecord,
  evaluateRetentionStatus,
  normalizeQuizMode,
} from './competenceEngine';

export const HISTORY_LIMITS = {
  revisionsPerEntry: 20,
  evidenceSourcesPerEntry: 20,
  conflictsPerEntry: 12,
  verifiedQuizzesPerEntry: 15,
  mistakesPerEntry: 10,
  evidenceHistoryPerEntry: 30,
  pendingResolutionsGlobal: 80,
  logsGlobal: 120,
  quizzesGlobal: 80,
  verificationsGlobal: 80,
} as const;

export type RetentionDisplayState =
  | 'none'
  | 'started'
  | 'verified'
  | 'insufficient'
  | 'impaired-by-error';

export const RETENTION_STATE_LABELS_DE: Record<RetentionDisplayState, string> = {
  none: 'keine Retention-Prüfung',
  started: 'Retention begonnen',
  verified: 'Retention erfolgreich nachgewiesen',
  insufficient: 'Retention nicht ausreichend',
  'impaired-by-error': 'Retention durch spätere Fehler beeinträchtigt',
};

export interface HistoryLimitWarning {
  scope: 'global' | 'entry';
  store:
    | 'revisions'
    | 'evidenceSources'
    | 'conflicts'
    | 'verifiedQuizzes'
    | 'mistakesLogged'
    | 'evidenceHistory'
    | 'pendingEvidenceResolutions'
    | 'logs'
    | 'quizzes'
    | 'verifications';
  entryId?: string;
  entryTitle?: string;
  currentCount: number;
  limit: number;
  reasonDe: string;
}

export interface RevisionDigest {
  timestamp: string;
  previousCategory: string;
  previousStatus: string;
  previousConfidence?: number;
  previousSource?: string;
  conflictDetected: boolean;
  correctedBy: string;
  reason: string;
}

export interface ConflictDigest {
  topicDe: string;
  summaryDe: string;
  sourceUrlCount: number;
  detectedAt: string;
  status: 'open';
}

export interface EvidenceDigestItem {
  id: string;
  timestamp: string;
  eventType: string;
  channel: string;
  score?: number;
  levelBefore: CompetenceLevel;
  levelAfter: CompetenceLevel;
  summaryDe: string;
}

export interface MistakeDigestItem {
  date: string;
  mistake: string;
  correction: string;
  resolved: boolean;
  resolvedAt?: string;
  channel?: string;
}

export interface QuizBreakdownSummary {
  comprehensionCount: number;
  quizCount: number;
  retentionCount: number;
  latestQuiz?: { date: string; score: number; mode: string; passed: boolean };
  latestComprehension?: { date: string; score: number; passed: boolean };
  latestRetention?: { date: string; score: number; passed: boolean };
}

export interface EntryRetentionProjection {
  state: RetentionDisplayState;
  labelDe: string;
  summary: RetentionStatusSummary;
}

export interface EntryLearningHistorySummary {
  entryId: string;
  title: string;
  domain: KnowledgeEntry['domain'];
  category: KnowledgeEntry['category'];
  status: KnowledgeEntry['status'];
  origin: KnowledgeEntry['origin'];
  source: string;
  sourceUrl?: string;
  groundingStatus: 'grounded' | 'insufficient' | 'model-only' | 'unknown';
  insufficientGrounding: boolean;
  searchError: boolean;
  evidenceSourcesCount: number;
  verifiedEvidenceSourcesCount: number;
  unverifiedEvidenceSourcesCount: number;
  openConflicts: ConflictDigest[];
  competence: {
    level: CompetenceLevel;
    reviewCount: number;
    masteryScore: number | null;
    explainScore: number | null;
    applyScore: number | null;
    transferScore: number | null;
    confidenceGrade: number;
    lastReviewedAt: string;
    decayScore: number;
  };
  recentEvidences: EvidenceDigestItem[];
  totalStoredEvidences: number;
  openMistakes: MistakeDigestItem[];
  resolvedMistakesCount: number;
  recentRevisions: RevisionDigest[];
  totalStoredRevisions: number;
  quizBreakdown: QuizBreakdownSummary;
  retention: EntryRetentionProjection;
  linkedResolutionsCount: number;
  limitWarnings: HistoryLimitWarning[];
}

export interface LearningHistoryMetaInput {
  logs?: LearningLogEntry[];
  pendingChatEvidences?: PendingChatEvidence[];
  pendingEvidenceResolutions?: PendingEvidenceResolution[];
  quizzes?: QuizRecord[];
  verifications?: VerificationRecord[];
}

export interface LearningHistorySummary {
  generatedAt: string;
  historyComplete: boolean;
  totals: {
    knowledgeEntries: number;
    learnedEntries: number;
    verifiedEntries: number;
    needsReviewEntries: number;
    openMistakes: number;
    resolvedMistakes: number;
    openConflicts: number;
    storedRevisions: number;
    storedEvidences: number;
    evidenceSources: number;
    pendingChatEvidences: number;
    resolutionsAssignedApplied: number;
    resolutionsLinkedOnly: number;
    resolutionsDismissed: number;
    retentionVerified: number;
    retentionStarted: number;
    retentionInsufficient: number;
    retentionImpaired: number;
    retentionNone: number;
    comprehensionChecks: number;
    standardQuizzes: number;
    retentionChecks: number;
  };
  recentLogs: Array<{
    timestamp: string;
    type: string;
    domain?: string;
    message: string;
    ok: boolean;
  }>;
  recentPendingResolutions: Array<{
    id: string;
    resolvedAt: string;
    status: PendingEvidenceResolution['status'];
    outcome: PendingEvidenceResolution['outcome'];
    eventType: string;
    topicHint: string;
    targetEntryTitle?: string;
    summaryDe: string;
    reasonDe: string;
  }>;
  recentRevisions: Array<{
    entryId: string;
    entryTitle: string;
    revision: RevisionDigest;
  }>;
  openConflicts: Array<{
    entryId: string;
    entryTitle: string;
    conflict: ConflictDigest;
  }>;
  entries: EntryLearningHistorySummary[];
  limitWarnings: HistoryLimitWarning[];
}

function classifyRetentionDisplayState(
  entry: KnowledgeEntry,
  retentionSummary: RetentionStatusSummary
): RetentionDisplayState {
  if (retentionSummary.retentionAttemptCount === 0) {
    return 'none';
  }

  const comp = ensureCompetenceRecord(entry);
  const retentionEntries = comp.verifiedQuizzes
    .filter((q) => normalizeQuizMode(q.modeCategory ?? q.mode) === 'retention')
    .slice()
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  const firstPassedRetentionMs = retentionEntries
    .filter((q) => (typeof q.passed === 'boolean' ? q.passed : q.score >= 75))
    .map((q) => Date.parse(q.date))
    .find((ms) => !Number.isNaN(ms));

  const latestRetention = retentionEntries[retentionEntries.length - 1];
  const latestRetentionFailed = latestRetention
    ? !(typeof latestRetention.passed === 'boolean'
        ? latestRetention.passed
        : latestRetention.score >= 75)
    : false;

  const hasUnresolvedMistake = comp.mistakesLogged.some((m) => !m.resolvedAt);
  const hasLaterUnresolvedMistake =
    typeof firstPassedRetentionMs === 'number' &&
    comp.mistakesLogged.some((m) => {
      if (m.resolvedAt) return false;
      const ms = Date.parse(m.date);
      return !Number.isNaN(ms) && ms >= firstPassedRetentionMs;
    });

  // Impaired if retention had prior pass(es) followed by a failure or unresolved mistake
  if (
    (retentionSummary.passedCount > 0 && retentionSummary.failedCount > 0 && (latestRetentionFailed || hasLaterUnresolvedMistake)) ||
    (retentionSummary.verified && (hasUnresolvedMistake || retentionSummary.failedCount > 0))
  ) {
    return 'impaired-by-error';
  }

  if (retentionSummary.verified) {
    return 'verified';
  }

  if (retentionSummary.distinctDayCount === 1 && retentionSummary.failedCount === 0) {
    return 'started';
  }

  return 'insufficient';
}

function buildQuizBreakdown(entry: KnowledgeEntry): QuizBreakdownSummary {
  const comp = ensureCompetenceRecord(entry);
  let comprehensionCount = 0;
  let quizCount = 0;
  let retentionCount = 0;
  let latestQuiz: QuizBreakdownSummary['latestQuiz'];
  let latestComprehension: QuizBreakdownSummary['latestComprehension'];
  let latestRetention: QuizBreakdownSummary['latestRetention'];

  const sorted = comp.verifiedQuizzes
    .slice()
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

  for (const q of sorted) {
    const kind = normalizeQuizMode(q.modeCategory ?? q.mode);
    const passed = typeof q.passed === 'boolean' ? q.passed : q.score >= 75;
    if (kind === 'comprehension') {
      comprehensionCount += 1;
      if (!latestComprehension) {
        latestComprehension = { date: q.date, score: q.score, passed };
      }
    } else if (kind === 'retention') {
      retentionCount += 1;
      if (!latestRetention) {
        latestRetention = { date: q.date, score: q.score, passed };
      }
    } else {
      quizCount += 1;
      if (!latestQuiz) {
        latestQuiz = { date: q.date, score: q.score, mode: q.mode, passed };
      }
    }
  }

  return {
    comprehensionCount,
    quizCount,
    retentionCount,
    ...(latestQuiz ? { latestQuiz } : {}),
    ...(latestComprehension ? { latestComprehension } : {}),
    ...(latestRetention ? { latestRetention } : {}),
  };
}

/**
 * Pure read-only learning history projection for a single KnowledgeEntry.
 */
export function buildEntryLearningHistory(
  entry: KnowledgeEntry,
  resolutions: PendingEvidenceResolution[] = []
): EntryLearningHistorySummary {
  const comp = ensureCompetenceRecord(entry);
  const up = comp.understandingProfile;
  const retentionSummary = evaluateRetentionStatus(entry);
  const retentionState = classifyRetentionDisplayState(entry, retentionSummary);

  const evidenceSources = entry.scientificMeta?.evidenceSources ?? [];
  const verifiedEvidenceSourcesCount = evidenceSources.filter((s) => s.verified).length;
  const unverifiedEvidenceSourcesCount = evidenceSources.length - verifiedEvidenceSourcesCount;

  const rawConflicts = entry.scientificMeta?.conflicts ?? [];
  const openConflicts: ConflictDigest[] = rawConflicts.map((cf) => ({
    topicDe: cf.topicDe,
    summaryDe: cf.summaryDe,
    sourceUrlCount: Array.isArray(cf.sourceUrls) ? cf.sourceUrls.length : 0,
    detectedAt: cf.detectedAt,
    // Conflicts stay explicitly marked open in the projection (never silently marked resolved)
    status: 'open',
  }));

  const openMistakes: MistakeDigestItem[] = comp.mistakesLogged
    .filter((m) => !m.resolvedAt)
    .map((m) => ({
      date: m.date,
      mistake: m.mistake,
      correction: m.correction,
      resolved: false,
      ...(m.channel ? { channel: m.channel } : {}),
    }));
  const resolvedMistakesCount = comp.mistakesLogged.filter((m) => Boolean(m.resolvedAt)).length;

  const rawRevisions = Array.isArray(entry.revisions) ? entry.revisions : [];
  const recentRevisions: RevisionDigest[] = rawRevisions.slice(0, 5).map((r) => ({
    timestamp: r.timestamp,
    previousCategory: r.previousCategory,
    previousStatus: r.previousStatus,
    ...(typeof r.previousConfidence === 'number' ? { previousConfidence: r.previousConfidence } : {}),
    ...(typeof r.previousSource === 'string' ? { previousSource: r.previousSource } : {}),
    conflictDetected: Boolean(r.conflictDetected),
    correctedBy: r.correctedBy,
    reason: r.reason,
  }));

  const rawEvidences = comp.evidenceHistory ?? [];
  const recentEvidences: EvidenceDigestItem[] = rawEvidences.slice(0, 5).map((ev) => ({
    id: ev.id,
    timestamp: ev.timestamp,
    eventType: ev.eventType,
    channel: ev.channel,
    ...(typeof ev.score === 'number' ? { score: ev.score } : {}),
    levelBefore: ev.levelBefore,
    levelAfter: ev.levelAfter,
    summaryDe: ev.summaryDe,
  }));

  const linkedResolutionsCount = resolutions.filter((r) => r.targetEntryId === entry.id).length;

  // Cap & truncation transparency (no invented archive counts!)
  const limitWarnings: HistoryLimitWarning[] = [];
  if (rawRevisions.length >= HISTORY_LIMITS.revisionsPerEntry) {
    limitWarnings.push({
      scope: 'entry',
      store: 'revisions',
      entryId: entry.id,
      entryTitle: entry.title,
      currentCount: rawRevisions.length,
      limit: HISTORY_LIMITS.revisionsPerEntry,
      reasonDe: `Revisionsverlauf von „${entry.title}“ hat das Limit (${rawRevisions.length}/${HISTORY_LIMITS.revisionsPerEntry}) erreicht — ältere Revisionen wurden möglicherweise rotiert.`,
    });
  }
  if (evidenceSources.length >= HISTORY_LIMITS.evidenceSourcesPerEntry) {
    limitWarnings.push({
      scope: 'entry',
      store: 'evidenceSources',
      entryId: entry.id,
      entryTitle: entry.title,
      currentCount: evidenceSources.length,
      limit: HISTORY_LIMITS.evidenceSourcesPerEntry,
      reasonDe: `Quellenliste von „${entry.title}“ hat das Limit (${evidenceSources.length}/${HISTORY_LIMITS.evidenceSourcesPerEntry}) erreicht — ältere Quellen wurden möglicherweise rotiert.`,
    });
  }
  if (rawConflicts.length >= HISTORY_LIMITS.conflictsPerEntry) {
    limitWarnings.push({
      scope: 'entry',
      store: 'conflicts',
      entryId: entry.id,
      entryTitle: entry.title,
      currentCount: rawConflicts.length,
      limit: HISTORY_LIMITS.conflictsPerEntry,
      reasonDe: `Konfliktliste von „${entry.title}“ hat das Limit (${rawConflicts.length}/${HISTORY_LIMITS.conflictsPerEntry}) erreicht — ältere Konflikte wurden möglicherweise rotiert.`,
    });
  }
  if (comp.verifiedQuizzes.length >= HISTORY_LIMITS.verifiedQuizzesPerEntry) {
    limitWarnings.push({
      scope: 'entry',
      store: 'verifiedQuizzes',
      entryId: entry.id,
      entryTitle: entry.title,
      currentCount: comp.verifiedQuizzes.length,
      limit: HISTORY_LIMITS.verifiedQuizzesPerEntry,
      reasonDe: `Quiz-/Retention-Historie von „${entry.title}“ hat das Limit (${comp.verifiedQuizzes.length}/${HISTORY_LIMITS.verifiedQuizzesPerEntry}) erreicht — ältere Prüfungen wurden möglicherweise rotiert.`,
    });
  }
  if (comp.mistakesLogged.length >= HISTORY_LIMITS.mistakesPerEntry) {
    limitWarnings.push({
      scope: 'entry',
      store: 'mistakesLogged',
      entryId: entry.id,
      entryTitle: entry.title,
      currentCount: comp.mistakesLogged.length,
      limit: HISTORY_LIMITS.mistakesPerEntry,
      reasonDe: `Fehlerlog von „${entry.title}“ hat das Limit (${comp.mistakesLogged.length}/${HISTORY_LIMITS.mistakesPerEntry}) erreicht — ältere Fehler wurden möglicherweise rotiert.`,
    });
  }
  if (
    rawEvidences.length >= HISTORY_LIMITS.evidenceHistoryPerEntry ||
    comp.reviewCount > rawEvidences.length
  ) {
    const atCap = rawEvidences.length >= HISTORY_LIMITS.evidenceHistoryPerEntry;
    limitWarnings.push({
      scope: 'entry',
      store: 'evidenceHistory',
      entryId: entry.id,
      entryTitle: entry.title,
      currentCount: rawEvidences.length,
      limit: HISTORY_LIMITS.evidenceHistoryPerEntry,
      reasonDe: atCap
        ? `Evidenzverlauf von „${entry.title}“ hat das Limit (${rawEvidences.length}/${HISTORY_LIMITS.evidenceHistoryPerEntry}) erreicht — ältere Ereignisse wurden möglicherweise rotiert.`
        : `Evidenzverlauf von „${entry.title}“ enthält weniger Einträge (${rawEvidences.length}) als dokumentierte Reviews (${comp.reviewCount}) — Historie möglicherweise unvollständig.`,
    });
  }

  return {
    entryId: entry.id,
    title: entry.title,
    domain: entry.domain,
    category: entry.category,
    status: entry.status,
    origin: entry.origin,
    source: entry.source,
    ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {}),
    groundingStatus: entry.scientificMeta?.groundingStatus ?? 'unknown',
    insufficientGrounding: Boolean(entry.scientificMeta?.insufficientGrounding),
    searchError: Boolean(entry.scientificMeta?.searchError),
    evidenceSourcesCount: evidenceSources.length,
    verifiedEvidenceSourcesCount,
    unverifiedEvidenceSourcesCount,
    openConflicts,
    competence: {
      level: comp.level,
      reviewCount: comp.reviewCount,
      masteryScore: typeof entry.masteryScore === 'number' ? entry.masteryScore : null,
      explainScore: up?.explainScore ?? null,
      applyScore: up?.applyScore ?? null,
      transferScore: up?.transferScore ?? null,
      confidenceGrade: comp.confidenceGrade,
      lastReviewedAt: comp.lastReviewedAt,
      decayScore: comp.decayScore,
    },
    recentEvidences,
    totalStoredEvidences: rawEvidences.length,
    openMistakes,
    resolvedMistakesCount,
    recentRevisions,
    totalStoredRevisions: rawRevisions.length,
    quizBreakdown: buildQuizBreakdown(entry),
    retention: {
      state: retentionState,
      labelDe: RETENTION_STATE_LABELS_DE[retentionState],
      summary: retentionSummary,
    },
    linkedResolutionsCount,
    limitWarnings,
  };
}

/**
 * Pure, unified learning history projection over existing KnowledgeStore and BrainMeta stores.
 * Never mutates inputs, never creates evidence, and never grants competence.
 */
export function buildLearningHistorySummary(
  knowledge: KnowledgeEntry[],
  brainMeta: LearningHistoryMetaInput = {},
  options?: {
    focusEntryIds?: string[];
    maxEntries?: number;
    maxRecentLogs?: number;
    maxRecentResolutions?: number;
    maxRecentRevisions?: number;
    maxOpenConflicts?: number;
  }
): LearningHistorySummary {
  const logs = Array.isArray(brainMeta.logs) ? brainMeta.logs : [];
  const pendingChatEvidences = Array.isArray(brainMeta.pendingChatEvidences)
    ? brainMeta.pendingChatEvidences
    : [];
  const resolutions = Array.isArray(brainMeta.pendingEvidenceResolutions)
    ? brainMeta.pendingEvidenceResolutions
    : [];
  const quizzes = Array.isArray(brainMeta.quizzes) ? brainMeta.quizzes : [];
  const verifications = Array.isArray(brainMeta.verifications) ? brainMeta.verifications : [];

  const allEntrySummaries = knowledge.map((entry) => buildEntryLearningHistory(entry, resolutions));

  const globalWarnings: HistoryLimitWarning[] = [];
  if (logs.length >= HISTORY_LIMITS.logsGlobal) {
    globalWarnings.push({
      scope: 'global',
      store: 'logs',
      currentCount: logs.length,
      limit: HISTORY_LIMITS.logsGlobal,
      reasonDe: `Lernprotokoll (logs) hat das Limit (${logs.length}/${HISTORY_LIMITS.logsGlobal}) erreicht — ältere Einträge wurden möglicherweise rotiert.`,
    });
  }
  if (resolutions.length >= HISTORY_LIMITS.pendingResolutionsGlobal) {
    globalWarnings.push({
      scope: 'global',
      store: 'pendingEvidenceResolutions',
      currentCount: resolutions.length,
      limit: HISTORY_LIMITS.pendingResolutionsGlobal,
      reasonDe: `Entscheidungsprotokoll (pendingEvidenceResolutions) hat das Limit (${resolutions.length}/${HISTORY_LIMITS.pendingResolutionsGlobal}) erreicht — ältere Entscheidungen/dedupKeys wurden möglicherweise rotiert.`,
    });
  }
  if (quizzes.length >= HISTORY_LIMITS.quizzesGlobal) {
    globalWarnings.push({
      scope: 'global',
      store: 'quizzes',
      currentCount: quizzes.length,
      limit: HISTORY_LIMITS.quizzesGlobal,
      reasonDe: `Globale Quiz-Historie hat das Limit (${quizzes.length}/${HISTORY_LIMITS.quizzesGlobal}) erreicht — ältere Quizze wurden möglicherweise rotiert.`,
    });
  }
  if (verifications.length >= HISTORY_LIMITS.verificationsGlobal) {
    globalWarnings.push({
      scope: 'global',
      store: 'verifications',
      currentCount: verifications.length,
      limit: HISTORY_LIMITS.verificationsGlobal,
      reasonDe: `Globale Verifikationshistorie hat das Limit (${verifications.length}/${HISTORY_LIMITS.verificationsGlobal}) erreicht — ältere Prüfungen wurden möglicherweise rotiert.`,
    });
  }

  const allWarnings: HistoryLimitWarning[] = [
    ...globalWarnings,
    ...allEntrySummaries.flatMap((s) => s.limitWarnings),
  ];

  // Totals across all entries
  const totals: LearningHistorySummary['totals'] = {
    knowledgeEntries: allEntrySummaries.length,
    learnedEntries: allEntrySummaries.filter((s) => s.origin === 'learned').length,
    verifiedEntries: allEntrySummaries.filter((s) => s.status === 'verified').length,
    needsReviewEntries: allEntrySummaries.filter((s) => s.status === 'needs-review').length,
    openMistakes: allEntrySummaries.reduce((acc, s) => acc + s.openMistakes.length, 0),
    resolvedMistakes: allEntrySummaries.reduce((acc, s) => acc + s.resolvedMistakesCount, 0),
    openConflicts: allEntrySummaries.reduce((acc, s) => acc + s.openConflicts.length, 0),
    storedRevisions: allEntrySummaries.reduce((acc, s) => acc + s.totalStoredRevisions, 0),
    storedEvidences: allEntrySummaries.reduce((acc, s) => acc + s.totalStoredEvidences, 0),
    evidenceSources: allEntrySummaries.reduce((acc, s) => acc + s.evidenceSourcesCount, 0),
    pendingChatEvidences: pendingChatEvidences.length,
    resolutionsAssignedApplied: resolutions.filter((r) => r.outcome === 'validated-applied').length,
    resolutionsLinkedOnly: resolutions.filter((r) => r.outcome === 'linked-only').length,
    resolutionsDismissed: resolutions.filter((r) => r.outcome === 'dismissed').length,
    retentionVerified: allEntrySummaries.filter((s) => s.retention.state === 'verified').length,
    retentionStarted: allEntrySummaries.filter((s) => s.retention.state === 'started').length,
    retentionInsufficient: allEntrySummaries.filter((s) => s.retention.state === 'insufficient').length,
    retentionImpaired: allEntrySummaries.filter((s) => s.retention.state === 'impaired-by-error').length,
    retentionNone: allEntrySummaries.filter((s) => s.retention.state === 'none').length,
    comprehensionChecks: allEntrySummaries.reduce((acc, s) => acc + s.quizBreakdown.comprehensionCount, 0),
    standardQuizzes: allEntrySummaries.reduce((acc, s) => acc + s.quizBreakdown.quizCount, 0),
    retentionChecks: allEntrySummaries.reduce((acc, s) => acc + s.quizBreakdown.retentionCount, 0),
  };

  // Focus sorting: prioritized entry IDs first, then entries with active signals (conflicts, mistakes, revisions, retention)
  const focusSet = new Set(options?.focusEntryIds ?? []);
  const prioritized = allEntrySummaries
    .slice()
    .sort((a, b) => {
      const aFocus = focusSet.has(a.entryId) ? 1 : 0;
      const bFocus = focusSet.has(b.entryId) ? 1 : 0;
      if (aFocus !== bFocus) return bFocus - aFocus;
      const aSignal =
        a.openConflicts.length * 4 +
        a.openMistakes.length * 3 +
        a.totalStoredRevisions * 2 +
        a.totalStoredEvidences +
        (a.retention.state !== 'none' ? 2 : 0);
      const bSignal =
        b.openConflicts.length * 4 +
        b.openMistakes.length * 3 +
        b.totalStoredRevisions * 2 +
        b.totalStoredEvidences +
        (b.retention.state !== 'none' ? 2 : 0);
      return bSignal - aSignal;
    });

  const maxEntries = options?.maxEntries ?? 6;
  const maxRecentLogs = options?.maxRecentLogs ?? 5;
  const maxRecentResolutions = options?.maxRecentResolutions ?? 4;
  const maxRecentRevisions = options?.maxRecentRevisions ?? 4;
  const maxOpenConflicts = options?.maxOpenConflicts ?? 4;

  const recentRevisions = allEntrySummaries
    .flatMap((s) =>
      s.recentRevisions.map((revision) => ({
        entryId: s.entryId,
        entryTitle: s.title,
        revision,
      }))
    )
    .sort((a, b) => Date.parse(b.revision.timestamp) - Date.parse(a.revision.timestamp))
    .slice(0, maxRecentRevisions);

  const openConflicts = allEntrySummaries
    .flatMap((s) =>
      s.openConflicts.map((conflict) => ({
        entryId: s.entryId,
        entryTitle: s.title,
        conflict,
      }))
    )
    .sort((a, b) => Date.parse(b.conflict.detectedAt) - Date.parse(a.conflict.detectedAt))
    .slice(0, maxOpenConflicts);

  const recentPendingResolutions = resolutions
    .slice()
    .sort((a, b) => Date.parse(b.resolvedAt) - Date.parse(a.resolvedAt))
    .slice(0, maxRecentResolutions)
    .map((r) => ({
      id: r.id,
      resolvedAt: r.resolvedAt,
      status: r.status,
      outcome: r.outcome,
      eventType: r.eventType,
      topicHint: r.topicHint,
      ...(r.targetEntryTitle ? { targetEntryTitle: r.targetEntryTitle } : {}),
      summaryDe: r.summaryDe,
      reasonDe: r.reasonDe,
    }));

  const recentLogs = logs
    .slice()
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, maxRecentLogs)
    .map((l) => ({
      timestamp: l.timestamp,
      type: l.type,
      ...(l.domain ? { domain: l.domain } : {}),
      message: l.message,
      ok: l.ok,
    }));

  return {
    generatedAt: new Date().toISOString(),
    historyComplete: allWarnings.length === 0,
    totals,
    recentLogs,
    recentPendingResolutions,
    recentRevisions,
    openConflicts,
    entries: prioritized.slice(0, maxEntries),
    limitWarnings: allWarnings,
  };
}

/**
 * Formats the LearningHistorySummary into a compact, auditable prompt section
 * for BrainContext while strictly bounding character length.
 */
export function formatLearningHistoryForBrainContext(
  summary: LearningHistorySummary,
  maxChars = 1350
): string {
  const lines: string[] = [];
  const t = summary.totals;

  lines.push(
    'LERNHISTORIE & BELEGSTATUS (PROJEKTION AUS ECHTEN DATEN, NICHTS ERFINDEN):'
  );
  lines.push(
    `Bestand: ${t.knowledgeEntries} Einträge (${t.learnedEntries} gelernt, ${t.verifiedEntries} verifiziert, ${t.needsReviewEntries} prüfbedürftig) | Quellen: ${t.evidenceSources} | Evidenzen: ${t.storedEvidences} | Offene Fehler: ${t.openMistakes} (gelöst: ${t.resolvedMistakes}) | Offene Konflikte: ${t.openConflicts}`
  );
  lines.push(
    `Prüfungen getrennt: Verständnis ${t.comprehensionChecks}, Quiz ${t.standardQuizzes}, Retention ${t.retentionChecks} | Retention-Status: nachgewiesen ${t.retentionVerified}, begonnen ${t.retentionStarted}, nicht ausreichend ${t.retentionInsufficient}, beeinträchtigt ${t.retentionImpaired}`
  );

  // Relevant entry snapshots (grounding, retention, conflicts, revisions)
  const relevantEntries = summary.entries.filter(
    (e) =>
      e.openConflicts.length > 0 ||
      e.openMistakes.length > 0 ||
      e.totalStoredRevisions > 0 ||
      e.retention.state !== 'none' ||
      e.groundingStatus !== 'unknown'
  );
  for (const e of relevantEntries.slice(0, 3)) {
    lines.push(
      `- „${e.title}“ [${e.status}, ${e.competence.level}] | Grounding: ${e.groundingStatus}${e.insufficientGrounding ? ' (unzureichend)' : ''} | Quellen: ${e.evidenceSourcesCount} | Retention: ${e.retention.labelDe} (${e.retention.summary.distinctDayCount} Tg.) | Quiz/Verst./Ret.: ${e.quizBreakdown.quizCount}/${e.quizBreakdown.comprehensionCount}/${e.quizBreakdown.retentionCount} | Offene Fehler: ${e.openMistakes.length} | Offene Konflikte: ${e.openConflicts.length}`
    );
  }

  // Open conflicts (explicitly marked open)
  if (summary.openConflicts.length > 0) {
    lines.push('OFFENE KONFLIKTE (NICHT GELÖST):');
    for (const c of summary.openConflicts.slice(0, 2)) {
      lines.push(
        `- „${c.entryTitle}“: ${c.conflict.topicDe} — ${c.conflict.summaryDe.slice(0, 110)}`
      );
    }
  }

  // Recent revisions & corrections
  if (summary.recentRevisions.length > 0) {
    lines.push('FRÜHERE KORREKTUREN / REVISIONEN:');
    for (const r of summary.recentRevisions.slice(0, 2)) {
      const prevMeta = [
        `${r.revision.previousCategory}/${r.revision.previousStatus}`,
        typeof r.revision.previousConfidence === 'number'
          ? `${r.revision.previousConfidence}%`
          : null,
      ]
        .filter(Boolean)
        .join(', ');
      lines.push(
        `- „${r.entryTitle}“ (vorher: ${prevMeta}${r.revision.conflictDetected ? ', Konflikt' : ''}): ${r.revision.reason.slice(0, 100)}`
      );
    }
  }

  // Pending evidence decisions (assigned / linked-only / dismissed)
  if (summary.recentPendingResolutions.length > 0) {
    lines.push(
      `PENDING-ENTSCHEIDUNGEN (applied: ${t.resolutionsAssignedApplied}, linked-only: ${t.resolutionsLinkedOnly}, abgelehnt: ${t.resolutionsDismissed}):`
    );
    for (const p of summary.recentPendingResolutions.slice(0, 2)) {
      lines.push(
        `- [${p.outcome}] ${p.eventType}${p.targetEntryTitle ? ` → „${p.targetEntryTitle}“` : ''}: ${p.summaryDe.slice(0, 80)}`
      );
    }
  }

  // Recent learning logs
  if (summary.recentLogs.length > 0) {
    const logItem = summary.recentLogs[0];
    lines.push(`Letztes Lernereignis [${logItem.type}]: ${logItem.message.slice(0, 110)}`);
  }

  // Transparent history cap warning
  if (!summary.historyComplete) {
    const stores = Array.from(new Set(summary.limitWarnings.map((w) => w.store))).join(', ');
    lines.push(
      `HISTORIEN-HINWEIS: Begrenzte/rotierte Historie erkannt (${summary.limitWarnings.length} Limit-Hinweis(e) in: ${stores}). Ältere Einträge fehlen möglicherweise.`
    );
  }

  const text = lines.join('\n');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}
