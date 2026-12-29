import type {
  CompetenceEvidenceEvent,
  CompetenceEventType,
  CompetenceLevel,
  EvidenceChannel,
  EvidenceValidationMethod,
  KnowledgeCompetenceRecord,
  MistakeLogEv,
  QuizModeCategory,
  RetentionStatusSummary,
  VerifiedQuizEv,
} from '../../types/competence';
import type { KnowledgeEntry } from '../../types/brain';

export function normalizeQuizMode(mode?: string): QuizModeCategory {
  const lower = (mode || '').trim().toLowerCase();
  if (lower === 'comprehension') return 'comprehension';
  if (lower === 'retention' || lower === 'spaced-retention') return 'retention';
  return 'quiz';
}

export function extractUtcDayKey(isoTimestamp?: string): string | null {
  if (!isoTimestamp || typeof isoTimestamp !== 'string') return null;
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function normalizeEventTimestamp(raw?: string): string {
  if (raw && typeof raw === 'string' && !Number.isNaN(Date.parse(raw))) {
    return new Date(raw).toISOString();
  }
  return new Date().toISOString();
}

function sanitizeVerifiedQuiz(raw: unknown): VerifiedQuizEv | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<VerifiedQuizEv>;
  if (typeof o.quizId !== 'string' || typeof o.date !== 'string') return null;
  const score =
    typeof o.score === 'number' && Number.isFinite(o.score)
      ? Math.max(0, Math.min(100, Math.round(o.score)))
      : 0;
  const mode = typeof o.mode === 'string' && o.mode.trim() ? o.mode.trim() : 'standard';
  const modeCategory: QuizModeCategory =
    o.modeCategory === 'comprehension' ||
    o.modeCategory === 'quiz' ||
    o.modeCategory === 'retention'
      ? o.modeCategory
      : normalizeQuizMode(mode);
  const dayKey =
    typeof o.dayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.dayKey)
      ? o.dayKey
      : extractUtcDayKey(o.date) ?? undefined;
  return {
    quizId: o.quizId,
    date: o.date,
    score,
    mode,
    ...(o.modeCategory ? { modeCategory } : {}),
    ...(typeof o.passed === 'boolean' ? { passed: o.passed } : {}),
    ...(dayKey ? { dayKey } : {}),
    ...(typeof o.baselineDate === 'string' ? { baselineDate: o.baselineDate } : {}),
  };
}

export function createInitialCompetence(entry: KnowledgeEntry): KnowledgeCompetenceRecord {
  const hasSource = Boolean(entry.source && entry.source.trim());
  const level: CompetenceLevel =
    entry.origin === 'seed' || entry.status === 'verified' || hasSource
      ? 'learned'
      : 'unknown';

  return {
    level,
    explainedAt: entry.createdAt,
    appliedTasks: [],
    verifiedQuizzes: [],
    transferEvaluations: [],
    lastReviewedAt: entry.createdAt,
    reviewCount: 0,
    decayScore: 0.0,
    confidenceGrade: entry.confidence || 70,
    mistakesLogged: [],
    evidenceHistory: [],
  };
}

function sanitizeMistakeLog(raw: unknown): MistakeLogEv | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<MistakeLogEv>;
  const mistake = typeof o.mistake === 'string' ? o.mistake.trim().slice(0, 240) : '';
  const correction = typeof o.correction === 'string' ? o.correction.trim().slice(0, 240) : '';
  if (!mistake || !correction) return null;
  return {
    ...(typeof o.id === 'string' && o.id ? { id: o.id } : {}),
    date: typeof o.date === 'string' ? o.date : new Date().toISOString(),
    mistake,
    correction,
    ...(o.channel ? { channel: o.channel } : {}),
    ...(typeof o.resolvedAt === 'string' ? { resolvedAt: o.resolvedAt } : {}),
    ...(typeof o.resolvedByEventId === 'string' ? { resolvedByEventId: o.resolvedByEventId } : {}),
  };
}

function sanitizeEvidenceEvent(raw: unknown): CompetenceEvidenceEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<CompetenceEvidenceEvent>;
  if (
    typeof o.id !== 'string' ||
    typeof o.timestamp !== 'string' ||
    typeof o.entryId !== 'string' ||
    typeof o.eventType !== 'string' ||
    typeof o.dedupKey !== 'string'
  ) {
    return null;
  }
  return {
    id: o.id,
    timestamp: o.timestamp,
    entryId: o.entryId,
    channel: o.channel ?? 'verification',
    eventType: o.eventType,
    summaryDe: typeof o.summaryDe === 'string' ? o.summaryDe.slice(0, 140) : '',
    ...(typeof o.score === 'number' && Number.isFinite(o.score) ? { score: o.score } : {}),
    levelBefore: o.levelBefore ?? 'learned',
    levelAfter: o.levelAfter ?? 'learned',
    dedupKey: o.dedupKey,
    ...(o.stage === 'accepted' ? { stage: 'accepted' as const } : {}),
    ...(typeof o.validationMethod === 'string'
      ? { validationMethod: o.validationMethod }
      : {}),
    ...(typeof o.validationSummaryDe === 'string' && o.validationSummaryDe.trim()
      ? { validationSummaryDe: o.validationSummaryDe.slice(0, 180) }
      : {}),
  };
}

export function ensureCompetenceRecord(entry: KnowledgeEntry): KnowledgeCompetenceRecord {
  if (entry.competence && typeof entry.competence === 'object') {
    const mistakes = Array.isArray(entry.competence.mistakesLogged)
      ? entry.competence.mistakesLogged
          .map(sanitizeMistakeLog)
          .filter((m): m is MistakeLogEv => Boolean(m))
      : [];

    const history = Array.isArray(entry.competence.evidenceHistory)
      ? entry.competence.evidenceHistory
          .map(sanitizeEvidenceEvent)
          .filter((ev): ev is CompetenceEvidenceEvent => Boolean(ev))
      : [];

    return {
      level: entry.competence.level || 'learned',
      explainedAt: entry.competence.explainedAt || entry.createdAt,
      appliedTasks: Array.isArray(entry.competence.appliedTasks) ? entry.competence.appliedTasks : [],
      verifiedQuizzes: Array.isArray(entry.competence.verifiedQuizzes)
        ? entry.competence.verifiedQuizzes
            .map(sanitizeVerifiedQuiz)
            .filter((q): q is VerifiedQuizEv => Boolean(q))
        : [],
      transferEvaluations: Array.isArray(entry.competence.transferEvaluations) ? entry.competence.transferEvaluations : [],
      lastReviewedAt: entry.competence.lastReviewedAt || entry.createdAt,
      reviewCount: typeof entry.competence.reviewCount === 'number' ? entry.competence.reviewCount : 0,
      decayScore: typeof entry.competence.decayScore === 'number' ? entry.competence.decayScore : 0.0,
      confidenceGrade: typeof entry.competence.confidenceGrade === 'number' ? entry.competence.confidenceGrade : entry.confidence,
      mistakesLogged: mistakes,
      understandingProfile: entry.competence.understandingProfile
        ? {
            explainScore:
              typeof entry.competence.understandingProfile.explainScore === 'number'
                ? entry.competence.understandingProfile.explainScore
                : null,
            applyScore:
              typeof entry.competence.understandingProfile.applyScore === 'number'
                ? entry.competence.understandingProfile.applyScore
                : null,
            transferScore:
              typeof entry.competence.understandingProfile.transferScore === 'number'
                ? entry.competence.understandingProfile.transferScore
                : null,
            lastEvaluatedAt:
              entry.competence.understandingProfile.lastEvaluatedAt || entry.competence.lastReviewedAt || entry.createdAt,
          }
        : undefined,
      evidenceHistory: history,
    };
  }
  return createInitialCompetence(entry);
}

/**
 * Non-destructive migration for Backup v1-v6 & legacy localStorage entries.
 * Preserves existing data and never fabricates missing scores or artificially promotes levels.
 */
export function migrateKnowledgeEntryCompetence(entry: KnowledgeEntry): KnowledgeEntry {
  const migrated = ensureCompetenceRecord(entry);
  return {
    ...entry,
    competence: migrated,
  };
}

/**
 * Deterministic fingerprint for duplicate evidence prevention.
 */
export function buildEvidenceDedupKey(
  entryId: string,
  eventType: CompetenceEventType,
  channel: EvidenceChannel,
  coreSummary: string
): string {
  const norm = coreSummary
    .toLowerCase()
    .replace(/[^a-zäöüß0-9]+/g, ' ')
    .trim()
    .slice(0, 90);
  let hash = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${entryId}::${channel}::${eventType}::${(hash >>> 0).toString(16)}`;
}

/**
 * Computes decay score (0.0 fresh to 1.0 stale) based on time elapsed since last review.
 * Half-life is set to 14 days by default.
 */
export function computeDecayScore(lastReviewedAt: string): number {
  const then = new Date(lastReviewedAt).getTime();
  if (Number.isNaN(then)) return 0.2;
  const diffDays = Math.max(0, (Date.now() - then) / (1000 * 60 * 60 * 24));
  const halfLifeDays = 14;
  const decay = 1 - Math.exp((-Math.LN2 * diffDays) / halfLifeDays);
  return Math.max(0, Math.min(1.0, Number(decay.toFixed(3))));
}

export function computeEffectiveMasteryScore(
  comp: KnowledgeCompetenceRecord
): number {
  const profile = comp.understandingProfile;
  const explain = typeof profile?.explainScore === 'number' && Number.isFinite(profile.explainScore)
    ? profile.explainScore
    : null;
  const apply = typeof profile?.applyScore === 'number' && Number.isFinite(profile.applyScore)
    ? profile.applyScore
    : null;
  const transfer = typeof profile?.transferScore === 'number' && Number.isFinite(profile.transferScore)
    ? profile.transferScore
    : null;
  const nonCompQuiz = comp.verifiedQuizzes.find(
    (q) => normalizeQuizMode(q.modeCategory ?? q.mode) !== 'comprehension'
  );
  const quizScore =
    nonCompQuiz && typeof nonCompQuiz.score === 'number' && Number.isFinite(nonCompQuiz.score)
      ? nonCompQuiz.score
      : null;

  let weightedSum = 0;
  let totalWeight = 0;
  if (explain !== null) {
    weightedSum += explain * 1.0;
    totalWeight += 1.0;
  }
  if (apply !== null) {
    weightedSum += apply * 1.0;
    totalWeight += 1.0;
  }
  if (transfer !== null) {
    weightedSum += transfer * 1.2;
    totalWeight += 1.2;
  }
  if (quizScore !== null) {
    weightedSum += quizScore * 0.8;
    totalWeight += 0.8;
  }

  if (totalWeight === 0) return 0;

  const rawScore = weightedSum / totalWeight;
  const unresolvedMistakes = comp.mistakesLogged.filter((m) => !m.resolvedAt).length;
  const penalized = Math.max(0, Math.round(rawScore - unresolvedMistakes * 15));

  const levelCap =
    comp.level === 'unknown'
      ? 10
      : comp.level === 'learned'
        ? 35
        : comp.level === 'applied'
          ? 65
          : comp.level === 'verified'
            ? 85
            : 100;

  return Math.max(0, Math.min(levelCap, penalized));
}

/**
 * Central pure synchronization between `entry.competence` and top-level
 * `entry.reviewCount` / `entry.masteryScore`.
 * Does NOT mutate input and does NOT fabricate missing evidence.
 */
export function synchronizeCompetenceFields(entry: KnowledgeEntry): KnowledgeEntry {
  const comp = ensureCompetenceRecord(entry);
  const nextReviewCount = Math.max(0, Math.round(comp.reviewCount));
  const nextMasteryScore = computeEffectiveMasteryScore(comp);
  return {
    ...entry,
    reviewCount: nextReviewCount,
    masteryScore: nextMasteryScore,
    competence: {
      ...comp,
      reviewCount: nextReviewCount,
      lastReviewedAt: comp.lastReviewedAt || entry.lastReviewedAt || entry.createdAt,
    },
  };
}

function resolveBaselineDayKey(
  entry: KnowledgeEntry,
  comp: KnowledgeCompetenceRecord,
  quizzes: VerifiedQuizEv[]
): { baselineDate: string; baselineDayKey: string | null } {
  const candidates: string[] = [];
  if (entry.createdAt && !Number.isNaN(Date.parse(entry.createdAt))) {
    candidates.push(new Date(entry.createdAt).toISOString());
  }
  if (comp.explainedAt && !Number.isNaN(Date.parse(comp.explainedAt))) {
    candidates.push(new Date(comp.explainedAt).toISOString());
  }
  for (const q of quizzes) {
    if (normalizeQuizMode(q.modeCategory ?? q.mode) === 'comprehension' && !Number.isNaN(Date.parse(q.date))) {
      candidates.push(new Date(q.date).toISOString());
    }
  }
  candidates.sort();
  const baselineDate = candidates[0] || entry.createdAt || new Date().toISOString();
  return {
    baselineDate,
    baselineDayKey: extractUtcDayKey(baselineDate),
  };
}

/**
 * Pure, conservative evaluation of long-term retention from `verifiedQuizzes`.
 * Rules:
 * - Clearly separates `comprehension`, `quiz`, and `retention`.
 * - A single test never proves retention.
 * - Requires >= 2 passed retention checks on DISTINCT calendar days (UTC),
 *   each separated from the initial learning/comprehension baseline day.
 * - Failed retention checks remain counted and visible even after later passes.
 */
export function evaluateRetentionStatus(entry: KnowledgeEntry): RetentionStatusSummary {
  const comp = ensureCompetenceRecord(entry);
  const quizzes = comp.verifiedQuizzes;
  const { baselineDayKey } = resolveBaselineDayKey(entry, comp, quizzes);

  let comprehensionCount = 0;
  let quizCount = 0;
  let retentionAttemptCount = 0;
  let passedCount = 0;
  let failedCount = 0;
  let lastRetentionAt: string | undefined;
  const passedDaySet = new Set<string>();
  let sameDayBaselineCount = 0;

  for (const q of quizzes) {
    const kind = normalizeQuizMode(q.modeCategory ?? q.mode);
    if (kind === 'comprehension') {
      comprehensionCount += 1;
      continue;
    }
    if (kind === 'quiz') {
      quizCount += 1;
      continue;
    }
    // kind === 'retention'
    retentionAttemptCount += 1;
    if (!lastRetentionAt || Date.parse(q.date) > Date.parse(lastRetentionAt)) {
      lastRetentionAt = q.date;
    }
    const passed = typeof q.passed === 'boolean' ? q.passed : q.score >= 75;
    if (!passed) {
      failedCount += 1;
      continue;
    }
    passedCount += 1;
    const dayKey = q.dayKey ?? extractUtcDayKey(q.date);
    const entryBaselineDay = q.baselineDate ? extractUtcDayKey(q.baselineDate) : baselineDayKey;
    if (dayKey && (!entryBaselineDay || dayKey !== entryBaselineDay)) {
      passedDaySet.add(dayKey);
    } else if (dayKey && entryBaselineDay && dayKey === entryBaselineDay) {
      sameDayBaselineCount += 1;
    }
  }

  const passedDays = Array.from(passedDaySet).sort();
  const distinctDayCount = passedDays.length;
  const verified = distinctDayCount >= 2;

  let reasonDe: string;
  if (verified) {
    reasonDe = `Langzeitbehalten nachgewiesen (${distinctDayCount} erfolgreiche Retention-Prüfungen an unterschiedlichen Tagen${failedCount > 0 ? `, ${failedCount} frühere Fehlversuche sichtbar` : ''}).`;
  } else if (retentionAttemptCount === 0) {
    reasonDe = 'Noch keine zeitversetzte Retention-Prüfung dokumentiert.';
  } else if (sameDayBaselineCount > 0 && distinctDayCount === 0) {
    reasonDe = 'Retention-Prüfung fand am selben Tag wie die ursprüngliche Lern-/Verständnisprüfung statt.';
  } else if (distinctDayCount === 1) {
    reasonDe = 'Erst 1 Tag mit bestandener Retention-Prüfung — mindestens 2 unterschiedliche Tage erforderlich.';
  } else {
    reasonDe = `Noch kein Retention-Nachweis (${passedCount} bestanden, ${failedCount} fehlgeschlagen).`;
  }

  return {
    verified,
    passedDays,
    passedCount,
    failedCount,
    distinctDayCount,
    comprehensionCount,
    quizCount,
    retentionAttemptCount,
    ...(lastRetentionAt ? { lastRetentionAt } : {}),
    reasonDe,
  };
}

function hasBlockingEpistemicIssues(entry: KnowledgeEntry): boolean {
  if (entry.category === 'refuted' || entry.status === 'refuted') return true;
  if (entry.status === 'needs-review') return true;
  if (entry.scientificMeta?.insufficientGrounding) return true;
  if (
    entry.scientificMeta?.conflicts &&
    entry.scientificMeta.conflicts.length > 0 &&
    entry.status !== 'verified'
  ) {
    return true;
  }
  return false;
}

function canPromoteToVerified(
  entry: KnowledgeEntry,
  profile: { explainScore: number | null; applyScore: number | null; transferScore: number | null },
  mistakesLogged: MistakeLogEv[],
  distinctEvidenceAfter: number,
  options: {
    hasPassingQuiz?: boolean;
    retentionVerified?: boolean;
  }
): boolean {
  // Never promote if unresolved mistakes or epistemic conflicts/insufficient grounding exist
  if (mistakesLogged.some((m) => !m.resolvedAt)) return false;
  if (hasBlockingEpistemicIssues(entry)) return false;
  if (distinctEvidenceAfter < 2) return false;

  const explainPasses = typeof profile.explainScore === 'number' && profile.explainScore >= 75;
  const applyPasses = typeof profile.applyScore === 'number' && profile.applyScore >= 75;
  const transferPasses = typeof profile.transferScore === 'number' && profile.transferScore >= 75;

  // Require at least one substantive understanding/application proof
  if (!explainPasses && !applyPasses) return false;

  // Plus a second independent proof dimension
  return (
    (explainPasses && applyPasses) ||
    transferPasses ||
    Boolean(options.hasPassingQuiz) ||
    Boolean(options.retentionVerified)
  );
}

/**
 * Evaluates strict evidence transitions for a knowledge entry (Leonie 4.0 / 4.2 / 4.3 / 4.4-B).
 * Rules:
 * - Duplicate dedupKey events are ignored cleanly (idempotent).
 * - Missing (null) understanding scores NEVER count as passed.
 * - A single quiz (even >= 75) can NEVER alone promote an entry to 'verified'.
 * - A single chat reply can NEVER directly yield 'mastered'.
 * - Verified requires 0 unresolved mistakes, no unresolved conflicts/insufficient grounding,
 *   >= 2 distinct evidences, and multi-dimensional proof (explain/apply + second proof).
 * - Mastery requires non-null passing scores across ALL THREE dimensions
 *   (explainScore >= 75, applyScore >= 75, transferScore >= 80), >= 3 distinct evidence events,
 *   no unresolved conflicts, and zero unresolved mistakes.
 * - Retention is tracked distinctly from `comprehension` and `quiz`, requires >= 2 passed checks
 *   on distinct calendar days after baseline, and never erases prior mistakes.
 * - Top-level `reviewCount` and `masteryScore` are synchronized via `synchronizeCompetenceFields`.
 */
export function advanceCompetenceOnEvent(
  entry: KnowledgeEntry,
  eventType: CompetenceEventType,
  payload: {
    taskId?: string;
    success?: boolean;
    notes?: string;
    quizId?: string;
    score?: number;
    mode?: string;
    evaluationId?: string;
    transferScore?: number;
    mistake?: string;
    correction?: string;
    channel?: EvidenceChannel;
    summaryDe?: string;
    dedupKey?: string;
    resolvedMistakeId?: string;
    validationMethod?: EvidenceValidationMethod;
    validationSummaryDe?: string;
    eventTimestamp?: string;
  }
): KnowledgeEntry {
  const comp = ensureCompetenceRecord(entry);
  const channel: EvidenceChannel = payload.channel ?? 'verification';
  const now = normalizeEventTimestamp(payload.eventTimestamp);

  const coreForDedup =
    payload.summaryDe ||
    payload.mistake ||
    payload.correction ||
    payload.notes ||
    payload.evaluationId ||
    payload.quizId ||
    payload.taskId ||
    `${eventType}_${payload.score ?? payload.transferScore ?? ''}`;

  const dedupKey =
    payload.dedupKey || buildEvidenceDedupKey(entry.id, eventType, channel, coreForDedup);

  const existingHistory = comp.evidenceHistory ?? [];
  if (existingHistory.some((ev) => ev.dedupKey === dedupKey)) {
    return entry;
  }

  const levelBefore = comp.level;
  let nextLevel = comp.level;
  const appliedTasks = [...comp.appliedTasks];
  const verifiedQuizzes = [...comp.verifiedQuizzes];
  const transferEvaluations = [...comp.transferEvaluations];
  const mistakesLogged = comp.mistakesLogged.map((m) => ({ ...m }));
  let reviewCount = comp.reviewCount;
  let confidenceGrade = comp.confidenceGrade;

  const profile = {
    explainScore: comp.understandingProfile?.explainScore ?? null,
    applyScore: comp.understandingProfile?.applyScore ?? null,
    transferScore: comp.understandingProfile?.transferScore ?? null,
    lastEvaluatedAt: now,
  };

  const eventId = `cev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let recordedScore: number | undefined;
  let defaultSummary = '';

  if (eventType === 'apply') {
    // LEONIE 4.3.2: NEVER fabricate a default score (no silent 85/35).
    if (typeof payload.score !== 'number' || !Number.isFinite(payload.score)) {
      return entry;
    }
    const ok = payload.success ?? payload.score >= 70;
    const applyVal = Math.max(0, Math.min(100, Math.round(payload.score)));
    recordedScore = applyVal;
    appliedTasks.unshift({
      taskId: payload.taskId || `task_${Date.now()}`,
      date: now,
      success: ok,
      notes: payload.notes?.slice(0, 140),
    });
    profile.applyScore = applyVal;
    if ((nextLevel === 'unknown' || nextLevel === 'learned') && ok && applyVal >= 70) {
      nextLevel = 'applied';
    }
    confidenceGrade = Math.round((confidenceGrade * 3 + applyVal) / 4);
    defaultSummary = `Anwendungsnachweis (${applyVal} %)`;
  } else if (eventType === 'comprehension') {
    // LEONIE 4.3.2: NEVER fabricate a default score (no silent 80).
    if (typeof payload.score !== 'number' || !Number.isFinite(payload.score)) {
      return entry;
    }
    const cScore = Math.max(0, Math.min(100, Math.round(payload.score)));
    recordedScore = cScore;
    verifiedQuizzes.unshift({
      quizId: payload.quizId || `comp_${Date.now()}`,
      date: now,
      score: cScore,
      mode: 'comprehension',
      modeCategory: 'comprehension',
      passed: cScore >= 75,
      dayKey: extractUtcDayKey(now) ?? undefined,
    });
    profile.explainScore = cScore;
    if (cScore >= 75 && (nextLevel === 'unknown' || nextLevel === 'learned')) {
      nextLevel = 'applied';
    }
    confidenceGrade = Math.round((confidenceGrade * 3 + cScore) / 4);
    defaultSummary = `Kausale Erklärung geprüft (${cScore} %)`;
  } else if (eventType === 'quiz') {
    // LEONIE 4.3.2: NEVER fabricate a default score (no silent 80).
    if (typeof payload.score !== 'number' || !Number.isFinite(payload.score)) {
      return entry;
    }
    const score = Math.max(0, Math.min(100, Math.round(payload.score)));
    const modeCategory = normalizeQuizMode(payload.mode);
    const quizPassed = payload.success ?? score >= 75;
    const dayKey = extractUtcDayKey(now) ?? undefined;
    const { baselineDate } = resolveBaselineDayKey(entry, comp, verifiedQuizzes);
    recordedScore = score;
    verifiedQuizzes.unshift({
      quizId: payload.quizId || `${modeCategory}_${Date.now()}`,
      date: now,
      score,
      mode: payload.mode || (modeCategory === 'retention' ? 'retention' : 'quiz'),
      modeCategory,
      passed: quizPassed,
      ...(dayKey ? { dayKey } : {}),
      ...(modeCategory === 'retention' ? { baselineDate } : {}),
    });

    if (modeCategory === 'retention' && !quizPassed) {
      // Failed retention checks MUST stay visible as unresolved mistakes (never silently vanish).
      mistakesLogged.unshift({
        id: `err_ret_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: now,
        mistake: (payload.mistake || `Retention-Prüfung nicht bestanden (${score} %)`).trim().slice(0, 220),
        correction: (payload.correction || 'Wissen zeitversetzt wiederholen und Kernprinzipien festigen.').trim().slice(0, 220),
        channel,
      });
      confidenceGrade = Math.max(20, confidenceGrade - 12);
      if (nextLevel === 'mastered') nextLevel = 'verified';
      else if (nextLevel === 'verified') nextLevel = 'applied';
      defaultSummary = `Retention-Prüfung nicht bestanden (${score} %)`;
    } else {
      // Phase 4.4-B: A single quiz NEVER promotes alone to 'verified'.
      // It documents progress and may only confirm 'verified' together with explain/apply proof
      // and zero unresolved mistakes/conflicts.
      const distinctEvidenceAfter = existingHistory.length + 1;
      const retentionNow = evaluateRetentionStatus({
        ...entry,
        competence: { ...comp, verifiedQuizzes },
      });
      if (
        quizPassed &&
        score >= 75 &&
        (nextLevel === 'unknown' || nextLevel === 'learned' || nextLevel === 'applied') &&
        canPromoteToVerified(entry, profile, mistakesLogged, distinctEvidenceAfter, {
          hasPassingQuiz: true,
          retentionVerified: retentionNow.verified,
        })
      ) {
        nextLevel = 'verified';
      }
      confidenceGrade = Math.round((confidenceGrade * 3 + score) / 4);
      defaultSummary =
        modeCategory === 'retention'
          ? `Retention-Prüfung (${score} %${quizPassed ? '' : ', nicht bestanden'})`
          : `Verständnis-Quiz (${score} %)`;
    }
  } else if (eventType === 'transfer') {
    // LEONIE 4.3.2: NEVER fabricate a default transferScore (no silent 80).
    const rawTransfer = payload.transferScore ?? payload.score;
    if (typeof rawTransfer !== 'number' || !Number.isFinite(rawTransfer)) {
      return entry;
    }
    const tScore = Math.max(0, Math.min(100, Math.round(rawTransfer)));
    recordedScore = tScore;
    transferEvaluations.unshift({
      evaluationId: payload.evaluationId || `ver_${Date.now()}`,
      date: now,
      transferScore: tScore,
    });
    profile.transferScore = tScore;

    const hasUnresolvedMistakes = mistakesLogged.some((m) => !m.resolvedAt);
    const hasConflicts = hasBlockingEpistemicIssues(entry);
    const explainPasses = typeof profile.explainScore === 'number' && profile.explainScore >= 75;
    const applyPasses = typeof profile.applyScore === 'number' && profile.applyScore >= 75;
    const transferPasses = tScore >= 80;
    const distinctEvidenceAfter = existingHistory.length + 1;

    if (tScore >= 75) {
      if (
        !hasUnresolvedMistakes &&
        !hasConflicts &&
        explainPasses &&
        applyPasses &&
        transferPasses &&
        distinctEvidenceAfter >= 3 &&
        channel !== 'chat' &&
        (nextLevel === 'verified' || nextLevel === 'applied')
      ) {
        nextLevel = 'mastered';
      } else if (
        nextLevel === 'unknown' ||
        nextLevel === 'learned' ||
        nextLevel === 'applied'
      ) {
        if (
          channel !== 'chat' &&
          canPromoteToVerified(entry, profile, mistakesLogged, distinctEvidenceAfter, {})
        ) {
          nextLevel = 'verified';
        } else if (nextLevel === 'unknown' || nextLevel === 'learned') {
          // Without explain/apply proof or via single chat reply, cap conservatively at 'applied'
          nextLevel = 'applied';
        }
      }
    }
    confidenceGrade = Math.round((confidenceGrade * 3 + tScore) / 4);
    defaultSummary = `Transferleistung bewertet (${tScore} %)`;
  } else if (eventType === 'mistake') {
    const mistakeText = (payload.mistake || 'Fachlicher Fehler festgestellt').trim().slice(0, 220);
    const correctionText = (payload.correction || 'Fachliche Korrektur erforderlich').trim().slice(0, 220);
    mistakesLogged.unshift({
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: now,
      mistake: mistakeText,
      correction: correctionText,
      channel,
    });
    confidenceGrade = Math.max(20, confidenceGrade - 15);
    if (nextLevel === 'mastered') nextLevel = 'verified';
    else if (nextLevel === 'verified') nextLevel = 'applied';
    defaultSummary = `Fehler protokolliert: ${mistakeText.slice(0, 90)}`;
  } else if (eventType === 'correction') {
    // Resolve targeted or most recent unresolved mistake cleanly
    let resolvedCount = 0;
    for (let i = 0; i < mistakesLogged.length; i++) {
      const m = mistakesLogged[i];
      if (!m.resolvedAt && (!payload.resolvedMistakeId || m.id === payload.resolvedMistakeId)) {
        mistakesLogged[i] = {
          ...m,
          resolvedAt: now,
          resolvedByEventId: eventId,
          ...(payload.correction ? { correction: payload.correction.slice(0, 220) } : {}),
        };
        resolvedCount++;
        if (!payload.resolvedMistakeId) break;
      }
    }
    if (typeof payload.score === 'number') {
      recordedScore = Math.max(0, Math.min(100, Math.round(payload.score)));
    }
    confidenceGrade = Math.min(85, confidenceGrade + (resolvedCount > 0 ? 8 : 4));
    // Correction alone never jumps to 'verified' or 'mastered'; at most 'applied' if coming from 'unknown'/'learned'
    if (nextLevel === 'unknown' || nextLevel === 'learned') {
      nextLevel = 'applied';
    }
    defaultSummary =
      resolvedCount > 0
        ? `Fehlerkorrektur bestätigt (${payload.correction?.slice(0, 75) || 'behoben'})`
        : `Fachliche Korrektur dokumentiert`;
  } else if (eventType === 'review') {
    defaultSummary = 'Reguläre Überprüfung';
  }

  // Re-evaluate conservative verified & mastery guards across all non-mistake transitions
  if (
    eventType !== 'mistake' &&
    eventType !== 'transfer' &&
    nextLevel !== 'mastered'
  ) {
    const hasUnresolvedMistakes = mistakesLogged.some((m) => !m.resolvedAt);
    const hasConflicts = hasBlockingEpistemicIssues(entry);
    const explainPasses = typeof profile.explainScore === 'number' && profile.explainScore >= 75;
    const applyPasses = typeof profile.applyScore === 'number' && profile.applyScore >= 75;
    const transferPasses = typeof profile.transferScore === 'number' && profile.transferScore >= 80;
    const distinctEvidenceAfter = existingHistory.length + 1;
    const hasPassingQuiz = verifiedQuizzes.some(
      (q) =>
        normalizeQuizMode(q.modeCategory ?? q.mode) !== 'comprehension' &&
        (typeof q.passed === 'boolean' ? q.passed : q.score >= 75)
    );
    const retentionNow = evaluateRetentionStatus({
      ...entry,
      competence: { ...comp, verifiedQuizzes },
    });

    if (
      !hasUnresolvedMistakes &&
      !hasConflicts &&
      explainPasses &&
      applyPasses &&
      transferPasses &&
      distinctEvidenceAfter >= 3 &&
      channel !== 'chat'
    ) {
      nextLevel = 'mastered';
    } else if (
      (nextLevel === 'unknown' || nextLevel === 'learned' || nextLevel === 'applied') &&
      eventType !== 'quiz' &&
      eventType !== 'correction' &&
      eventType !== 'review' &&
      canPromoteToVerified(entry, profile, mistakesLogged, distinctEvidenceAfter, {
        hasPassingQuiz,
        retentionVerified: retentionNow.verified,
      })
    ) {
      nextLevel = 'verified';
    }
  }

  reviewCount++;
  const decayScore = computeDecayScore(now);

  const evidenceEntry: CompetenceEvidenceEvent = {
    id: eventId,
    timestamp: now,
    entryId: entry.id,
    channel,
    eventType,
    summaryDe: (payload.summaryDe || defaultSummary).trim().slice(0, 140),
    ...(typeof recordedScore === 'number' ? { score: recordedScore } : {}),
    levelBefore,
    levelAfter: nextLevel,
    dedupKey,
    stage: 'accepted',
    ...(payload.validationMethod ? { validationMethod: payload.validationMethod } : {}),
    ...(payload.validationSummaryDe
      ? { validationSummaryDe: payload.validationSummaryDe.slice(0, 180) }
      : {}),
  };

  return synchronizeCompetenceFields({
    ...entry,
    lastReviewedAt: now,
    competence: {
      level: nextLevel,
      explainedAt: comp.explainedAt || now,
      appliedTasks: appliedTasks.slice(0, 15),
      verifiedQuizzes: verifiedQuizzes.slice(0, 15),
      transferEvaluations: transferEvaluations.slice(0, 15),
      lastReviewedAt: now,
      reviewCount,
      decayScore,
      confidenceGrade: Math.max(0, Math.min(100, confidenceGrade)),
      mistakesLogged: mistakesLogged.slice(0, 10),
      understandingProfile: profile,
      evidenceHistory: [evidenceEntry, ...existingHistory].slice(0, 30),
    },
  });
}

/**
 * Spaced repetition recommendation engine:
 * Finds knowledge entries that are stale (high decay score), have unresolved mistakes,
 * or have low competence levels and ranks them by review urgency.
 */
export interface ReviewRecommendation {
  entry: KnowledgeEntry;
  urgencyScore: number;
  reasonDe: string;
}

export function suggestReviewCandidates(knowledge: KnowledgeEntry[]): ReviewRecommendation[] {
  const candidates: ReviewRecommendation[] = [];

  for (const k of knowledge) {
    const comp = ensureCompetenceRecord(k);
    const decay = computeDecayScore(comp.lastReviewedAt);
    const unresolvedMistakes = comp.mistakesLogged.filter((m) => !m.resolvedAt);
    const hasMistakes = unresolvedMistakes.length > 0;
    const levelWeight =
      comp.level === 'unknown'
        ? 1.0
        : comp.level === 'learned'
          ? 0.8
          : comp.level === 'applied'
            ? 0.6
            : comp.level === 'verified'
              ? 0.4
              : 0.2;

    const urgencyScore = Math.round(decay * 50 + (hasMistakes ? 30 : 0) + levelWeight * 20);

    let reasonDe = 'Reguläres Spaced-Repetition-Intervall.';
    if (hasMistakes) {
      reasonDe = `Offene Korrektur (${unresolvedMistakes.length} ungelöster Fehler im Log).`;
    } else if (decay > 0.6) {
      reasonDe = 'Wissen ist stark veraltet (lange nicht überprüft).';
    } else if (comp.level === 'learned' || comp.level === 'unknown') {
      reasonDe = 'Grundwissen benötigt praktische Anwendung oder Überprüfung.';
    }

    candidates.push({
      entry: k,
      urgencyScore,
      reasonDe,
    });
  }

  return candidates.sort((a, b) => b.urgencyScore - a.urgencyScore);
}
