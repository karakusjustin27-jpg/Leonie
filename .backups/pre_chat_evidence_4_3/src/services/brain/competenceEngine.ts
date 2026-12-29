import type {
  CompetenceLevel,
  KnowledgeCompetenceRecord,
} from '../../types/competence';
import type { KnowledgeEntry, QuizOutcome, VerificationRecord } from '../../types/brain';

export function createInitialCompetence(entry: KnowledgeEntry): KnowledgeCompetenceRecord {
  const hasSource = Boolean(entry.source && entry.source.trim());
  const level: CompetenceLevel = entry.origin === 'seed' || entry.status === 'verified' || hasSource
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
  };
}

export function ensureCompetenceRecord(entry: KnowledgeEntry): KnowledgeCompetenceRecord {
  if (entry.competence && typeof entry.competence === 'object') {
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
      mistakesLogged: Array.isArray(entry.competence.mistakesLogged) ? entry.competence.mistakesLogged : [],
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
    };
  }
  return createInitialCompetence(entry);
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
 * Evaluates strict evidence transitions for a knowledge entry.
 * Note: A single correct quiz/example NEVER automatically grants 'mastered'.
 * Leonie 4.2: Explain (comprehension), Apply (apply), and Transfer (transfer) are scored separately.
 */
export function advanceCompetenceOnEvent(
  entry: KnowledgeEntry,
  eventType: 'apply' | 'quiz' | 'transfer' | 'review' | 'mistake' | 'comprehension',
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
  }
): KnowledgeEntry {
  const comp = ensureCompetenceRecord(entry);
  const now = new Date().toISOString();

  let nextLevel = comp.level;
  const appliedTasks = [...comp.appliedTasks];
  const verifiedQuizzes = [...comp.verifiedQuizzes];
  const transferEvaluations = [...comp.transferEvaluations];
  const mistakesLogged = [...comp.mistakesLogged];
  let reviewCount = comp.reviewCount;
  let confidenceGrade = comp.confidenceGrade;

  const profile = {
    explainScore: comp.understandingProfile?.explainScore ?? null,
    applyScore: comp.understandingProfile?.applyScore ?? null,
    transferScore: comp.understandingProfile?.transferScore ?? null,
    lastEvaluatedAt: now,
  };

  if (eventType === 'apply') {
    const ok = payload.success ?? true;
    const applyVal = typeof payload.score === 'number' ? payload.score : ok ? 85 : 35;
    appliedTasks.unshift({
      taskId: payload.taskId || `task_${Date.now()}`,
      date: now,
      success: ok,
      notes: payload.notes,
    });
    profile.applyScore = applyVal;
    if ((nextLevel === 'unknown' || nextLevel === 'learned') && ok) {
      nextLevel = 'applied';
    }
  } else if (eventType === 'comprehension') {
    const cScore = Math.max(0, Math.min(100, Math.round(payload.score ?? 80)));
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
  } else if (eventType === 'quiz') {
    const score = payload.score ?? 80;
    verifiedQuizzes.unshift({
      quizId: payload.quizId || `quiz_${Date.now()}`,
      date: now,
      score,
      mode: payload.mode || 'standard',
    });
    if (profile.explainScore === null) {
      profile.explainScore = score;
    }
    if (score >= 75 && (nextLevel === 'unknown' || nextLevel === 'learned' || nextLevel === 'applied')) {
      nextLevel = 'verified';
    }
    confidenceGrade = Math.round((confidenceGrade * 3 + score) / 4);
  } else if (eventType === 'transfer') {
    const tScore = payload.transferScore ?? 80;
    transferEvaluations.unshift({
      evaluationId: payload.evaluationId || `ver_${Date.now()}`,
      date: now,
      transferScore: tScore,
    });
    profile.transferScore = tScore;
    if (tScore >= 75) {
      const hasVerifiedOrApplied = nextLevel === 'verified' || nextLevel === 'applied';
      const hasPriorReview = reviewCount >= 1 || verifiedQuizzes.length >= 1;
      const explainPasses = profile.explainScore === null || profile.explainScore >= 70;
      const applyPasses = profile.applyScore === null || profile.applyScore >= 70;
      if (hasVerifiedOrApplied && hasPriorReview && explainPasses && applyPasses && tScore >= 80) {
        nextLevel = 'mastered';
      } else if (nextLevel === 'unknown' || nextLevel === 'learned') {
        nextLevel = 'verified';
      }
    }
    confidenceGrade = Math.round((confidenceGrade * 3 + tScore) / 4);
  } else if (eventType === 'mistake') {
    if (payload.mistake && payload.correction) {
      mistakesLogged.unshift({
        date: now,
        mistake: payload.mistake,
        correction: payload.correction,
      });
      confidenceGrade = Math.max(20, confidenceGrade - 15);
      // Gentle decay on competence if serious mistake logged
      if (nextLevel === 'mastered') nextLevel = 'verified';
      else if (nextLevel === 'verified') nextLevel = 'applied';
    }
  }

  reviewCount++;
  const decayScore = computeDecayScore(now);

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
    const hasMistakes = comp.mistakesLogged.length > 0;
    const levelWeight = comp.level === 'unknown' ? 1.0 : comp.level === 'learned' ? 0.8 : comp.level === 'applied' ? 0.6 : comp.level === 'verified' ? 0.4 : 0.2;

    const urgencyScore = Math.round((decay * 50 + (hasMistakes ? 30 : 0) + levelWeight * 20));

    let reasonDe = 'Reguläres Spaced-Repetition-Intervall.';
    if (hasMistakes) {
      reasonDe = `Häufung früherer Korrekturen (${comp.mistakesLogged.length} Fehler im Log).`;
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
