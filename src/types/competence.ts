/**
 * LEONIE 4.0 / 4.3 – Competence & Evaluation System Types
 * Defines the 5 competence levels, strict evidence records, decay scoring,
 * separate understanding profiles, and auditable evidence history.
 */

export type CompetenceLevel = 'unknown' | 'learned' | 'applied' | 'verified' | 'mastered';

export type EvidenceChannel =
  | 'chat'
  | 'quiz'
  | 'learning-task'
  | 'verification'
  | 'autonomous-cycle';

export type CompetenceEventType =
  | 'apply'
  | 'quiz'
  | 'transfer'
  | 'review'
  | 'mistake'
  | 'comprehension'
  | 'correction';

export interface AppliedTaskEv {
  taskId: string;
  date: string;
  success: boolean;
  notes?: string;
}

export type QuizModeCategory = 'comprehension' | 'quiz' | 'retention';

export interface VerifiedQuizEv {
  quizId: string;
  date: string;
  score: number;
  mode: string;
  // Phase 4.4-B: Optional structured fields (backward compatible)
  modeCategory?: QuizModeCategory;
  passed?: boolean;
  dayKey?: string; // YYYY-MM-DD (UTC)
  baselineDate?: string;
}

export interface RetentionStatusSummary {
  verified: boolean;
  passedDays: string[];
  passedCount: number;
  failedCount: number;
  distinctDayCount: number;
  comprehensionCount: number;
  quizCount: number;
  retentionAttemptCount: number;
  lastRetentionAt?: string;
  reasonDe: string;
}

export interface TransferEvalEv {
  evaluationId: string;
  date: string;
  transferScore: number;
}

export interface MistakeLogEv {
  id?: string;
  date: string;
  mistake: string;
  correction: string;
  channel?: EvidenceChannel;
  resolvedAt?: string;
  resolvedByEventId?: string;
}

export interface UnderstandingProfile {
  explainScore: number | null; // 0..100 (Warum & Wie erklären)
  applyScore: number | null; // 0..100 (Praktisch anwenden)
  transferScore: number | null; // 0..100 (Auf neuartige Aufgaben übertragen)
  lastEvaluatedAt: string;
}

export type EvidenceStage = 'detected' | 'validated' | 'accepted';

export type EvidenceValidationVerdict =
  | 'valid'
  | 'invalid'
  | 'incomplete'
  | 'ambiguous'
  | 'unverifiable';

export type EvidenceValidationMethod =
  | 'deterministic-calc'
  | 'transfer-relation'
  | 'causal-heuristic'
  | 'online-llm'
  | 'none';

export type EvidenceErrorOrigin =
  | 'leonie-error'
  | 'task-error'
  | 'user-misconception'
  | 'interpretation-error'
  | 'insufficient-data';

export interface ValidationCheckDetail {
  criterion:
    | 'formula'
    | 'substitution'
    | 'steps'
    | 'units'
    | 'result'
    | 'source_principle'
    | 'target_system'
    | 'mapping'
    | 'consistency';
  status: 'pass' | 'fail' | 'missing' | 'skipped';
  detailDe: string;
}

export interface TransferRelationCheck {
  sourcePrinciple: string;
  targetSystem: string;
  mappingClause: string;
  consistencyVerdict: 'pass' | 'fail' | 'unverifiable';
  reasonDe: string;
}

export interface CompetenceEvidenceEvent {
  id: string;
  timestamp: string;
  entryId: string;
  channel: EvidenceChannel;
  eventType: CompetenceEventType;
  summaryDe: string; // Abstrahierte fachliche Evidenz, keine privaten Chat-Inhalte
  score?: number;
  levelBefore: CompetenceLevel;
  levelAfter: CompetenceLevel;
  dedupKey: string;
  stage?: 'accepted';
  validationMethod?: EvidenceValidationMethod;
  validationSummaryDe?: string;
}

/**
 * Leonie 4.3.2: Preserves genuine technical chat evidences that could not be
 * assigned unambiguously or have not yet passed strict domain validation
 * (never misassigned, silently dropped, or auto-passed).
 */
export interface PendingChatEvidence {
  id: string;
  timestamp: string;
  assignmentStatus: 'unassigned' | 'ambiguous';
  eventType: Extract<
    CompetenceEventType,
    'mistake' | 'correction' | 'comprehension' | 'apply' | 'transfer'
  >;
  topicHint: string;
  summaryDe: string;
  score?: number;
  mistake?: string;
  correction?: string;
  reasonDe: string;
  dedupKey: string;
  stage?: 'detected' | 'validated';
  validationVerdict?: EvidenceValidationVerdict;
  validationMethod?: EvidenceValidationMethod;
  errorOrigin?: EvidenceErrorOrigin;
  validationChecks?: ValidationCheckDetail[];
  transferRelation?: TransferRelationCheck;
}

export type PendingEvidenceResolutionStatus = 'assigned' | 'dismissed';

export type PendingEvidenceResolutionOutcome =
  | 'validated-applied'
  | 'linked-only'
  | 'dismissed';

/**
 * Leonie 4.3.2-E: Auditable resolution log for pending chat evidences.
 * Prevents dismissed items from silently reappearing via dedupKey and
 * preserves full rationale for every manual assignment or dismissal.
 */
export interface PendingEvidenceResolution {
  id: string;
  pendingId: string;
  dedupKey: string;
  status: PendingEvidenceResolutionStatus;
  outcome: PendingEvidenceResolutionOutcome;
  resolvedAt: string;
  eventType: PendingChatEvidence['eventType'];
  topicHint: string;
  summaryDe: string;
  reasonDe: string;
  targetEntryId?: string;
  targetEntryTitle?: string;
  evidenceId?: string;
  original: PendingChatEvidence;
}

export interface KnowledgeCompetenceRecord {
  level: CompetenceLevel;
  explainedAt?: string;
  appliedTasks: AppliedTaskEv[];
  verifiedQuizzes: VerifiedQuizEv[];
  transferEvaluations: TransferEvalEv[];
  lastReviewedAt: string;
  reviewCount: number;
  decayScore: number; // 0.0 (fresh) to 1.0 (stale)
  confidenceGrade: number; // 0..100
  mistakesLogged: MistakeLogEv[];
  understandingProfile?: UnderstandingProfile;
  evidenceHistory?: CompetenceEvidenceEvent[];
}

export const COMPETENCE_LEVEL_LABELS_DE: Record<CompetenceLevel, string> = {
  unknown: 'Unbekannt',
  learned: 'Gelernt',
  applied: 'Angewendet',
  verified: 'Überprüft',
  mastered: 'Beherrscht',
};

export const EVIDENCE_CHANNEL_LABELS_DE: Record<EvidenceChannel, string> = {
  chat: 'Chat',
  quiz: 'Quiz',
  'learning-task': 'Lernaufgabe',
  verification: 'Prüfmodul',
  'autonomous-cycle': 'Autonomer Zyklus',
};

export const COMPETENCE_LEVEL_COLORS: Record<CompetenceLevel, { badge: string; text: string }> = {
  unknown: { badge: 'border-white/[0.1] bg-white/[0.04] text-[#8E95A2]', text: 'text-[#8E95A2]' },
  learned: { badge: 'border-sky-500/25 bg-sky-500/10 text-sky-300', text: 'text-sky-300' },
  applied: { badge: 'border-violet-500/25 bg-violet-500/10 text-violet-300', text: 'text-violet-300' },
  verified: { badge: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300', text: 'text-emerald-300' },
  mastered: { badge: 'border-[#D48A6A]/35 bg-[#D48A6A]/15 text-[#F0C6B3]', text: 'text-[#F0C6B3]' },
};
