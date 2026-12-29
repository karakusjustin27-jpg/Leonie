import type {
  CompetenceEvidenceEvent,
  CompetenceEventType,
  CompetenceLevel,
  EvidenceChannel,
  EvidenceValidationMethod,
  KnowledgeCompetenceRecord,
  MistakeLogEv,
} from '../../types/competence';
import type { KnowledgeEntry } from '../../types/brain';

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
      verifiedQuizzes: Array.isArray(entry.competence.verifiedQuizzes) ? entry.competence.verifiedQuizzes : [],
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

/**
 * Evaluates strict evidence transitions for a knowledge entry (Leonie 4.0 / 4.2 / 4.3).
 * Rules:
 * - Duplicate dedupKey events are ignored cleanly (idempotent).
 * - Missing (null) understanding scores NEVER count as passed.
 * - A single chat reply can NEVER directly yield 'mastered'.
 * - Mastery requires non-null passing scores across ALL THREE dimensions
 *   (explainScore >= 75, applyScore >= 75, transferScore >= 80), >= 2 distinct evidence events,
 *   and zero unresolved mistakes.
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
  }
): KnowledgeEntry {
  const comp = ensureCompetenceRecord(entry);
  const channel: EvidenceChannel = payload.channel ?? 'verification';
  const now = new Date().toISOString();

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
    recordedScore = score;
    verifiedQuizzes.unshift({
      quizId: payload.quizId || `quiz_${Date.now()}`,
      date: now,
      score,
      mode: payload.mode || 'standard',
    });
    // Note: Standard quiz does NOT fabricate explainScore or applyScore!
    if (score >= 75 && (nextLevel === 'unknown' || nextLevel === 'learned' || nextLevel === 'applied')) {
      nextLevel = 'verified';
    }
    confidenceGrade = Math.round((confidenceGrade * 3 + score) / 4);
    defaultSummary = `Verständnis-Quiz (${score} %)`;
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
    const explainPasses = typeof profile.explainScore === 'number' && profile.explainScore >= 75;
    const applyPasses = typeof profile.applyScore === 'number' && profile.applyScore >= 75;
    const transferPasses = tScore >= 80;
    const distinctEvidenceAfter = existingHistory.length + 1;

    if (tScore >= 75) {
      if (
        !hasUnresolvedMistakes &&
        explainPasses &&
        applyPasses &&
        transferPasses &&
        distinctEvidenceAfter >= 3 &&
        (nextLevel === 'verified' || nextLevel === 'applied')
      ) {
        nextLevel = 'mastered';
      } else if (nextLevel === 'unknown' || nextLevel === 'learned') {
        // Single chat reply can advance at most to 'applied'; formal verification/multi-evidence reaches 'verified'
        nextLevel = channel === 'chat' && distinctEvidenceAfter < 2 ? 'applied' : 'verified';
      } else if (nextLevel === 'applied' && channel !== 'chat' && !hasUnresolvedMistakes) {
        nextLevel = 'verified';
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

  // Re-evaluate mastery guard across all non-mistake transitions
  if (
    eventType !== 'mistake' &&
    eventType !== 'transfer' &&
    nextLevel !== 'mastered'
  ) {
    const hasUnresolvedMistakes = mistakesLogged.some((m) => !m.resolvedAt);
    const explainPasses = typeof profile.explainScore === 'number' && profile.explainScore >= 75;
    const applyPasses = typeof profile.applyScore === 'number' && profile.applyScore >= 75;
    const transferPasses = typeof profile.transferScore === 'number' && profile.transferScore >= 80;
    const distinctEvidenceAfter = existingHistory.length + 1;
    if (
      !hasUnresolvedMistakes &&
      explainPasses &&
      applyPasses &&
      transferPasses &&
      distinctEvidenceAfter >= 3 &&
      channel !== 'chat'
    ) {
      nextLevel = 'mastered';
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

  return {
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
  };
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
