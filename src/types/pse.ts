/**
 * LEONIE 4.3.2 – Phase 2.1: Persistent Scientific Exploration (PSE) Types
 *
 * Defines the compact, structured ResearchCase staging model stored separately
 * from the verified Knowledge Store. A ResearchCase is a research dossier and
 * MUST NEVER be treated as verified knowledge automatically.
 */

import type { KnowledgeDomain } from './brain';

export type ResearchCaseStage =
  | 'gap-detected'
  | 'question-framed'
  | 'plan-ready'
  | 'researching'
  | 'evidence-collected'
  | 'hypothesis-formed'
  | 'critiqued'
  | 'validated'
  | 'integrated'
  | 'review-scheduled'
  | 'parked-insufficient'
  | 'rejected';

export type ResearchSubQuestionStatus =
  | 'open'
  | 'researching'
  | 'answered-provisional'
  | 'blocked'
  | 'skipped';

export interface ResearchSubQuestion {
  id: string;
  question: string;
  status: ResearchSubQuestionStatus;
  answerSummary?: string;
  budgetCost: number;
}

export type ResearchSourceKind =
  | 'primary-paper'
  | 'textbook'
  | 'official'
  | 'web'
  | 'model-only';

export interface ResearchSource {
  id: string;
  url?: string;
  title: string;
  domainHost?: string;
  sourceKind: ResearchSourceKind;
  retrievedAt: string;
  /** Research sources start provisional until explicitly validated. */
  provisional: boolean;
  confidenceCap: number; // 0..100 (model-only capped at 72)
  claims: string[];
  conflictFlag: boolean;
}

export type ResearchEvidenceVerdict =
  | 'provisional'
  | 'supported'
  | 'contested'
  | 'refuted'
  | 'insufficient';

export type ResearchValidationMethod =
  | 'pending'
  | 'deterministic-calc'
  | 'graph-check'
  | 'multi-source'
  | 'online-llm';

export interface ResearchEvidenceClaim {
  id: string;
  statementDe: string;
  sourceIds: string[];
  /** Explicit flag ensuring provisional research evidence is separated from verified knowledge. */
  provisional: boolean;
  verdict: ResearchEvidenceVerdict;
  validationMethod: ResearchValidationMethod;
  recordedAt: string;
  noteDe?: string;
}

export type ResearchHypothesisStatus =
  | 'draft'
  | 'tested-supported'
  | 'tested-contradicted'
  | 'inconclusive';

export interface ResearchHypothesisRecord {
  id: string;
  statementDe: string;
  causalMechanismDe?: string;
  falsificationCriteria: string;
  status: ResearchHypothesisStatus;
  linkedEntryId?: string;
  createdAt: string;
}

export type ResearchPerspective = 'scientist' | 'critic' | 'developer' | 'examiner';

export interface ResearchPerspectiveNote {
  id: string;
  perspective: ResearchPerspective;
  timestamp: string;
  summaryDe: string;
  blockingIssues: string[];
  nextAction?: string;
}

export interface ResearchErrorEntry {
  id: string;
  timestamp: string;
  stage: ResearchCaseStage;
  message: string;
  recoverable: boolean;
}

export interface ResearchCase {
  id: string;
  title: string;
  domain: KnowledgeDomain;
  relatedDomains: KnowledgeDomain[];
  createdAt: string;
  updatedAt: string;
  stage: ResearchCaseStage;
  researchQuestion: string;
  subQuestions: ResearchSubQuestion[];
  linkedGoalId?: string;
  linkedEntryIds: string[];
  sources: ResearchSource[];
  evidenceClaims: ResearchEvidenceClaim[];
  hypotheses: ResearchHypothesisRecord[];
  perspectiveNotes: ResearchPerspectiveNote[];
  nextReviewAt?: string;
  apiCallsUsed: number;
  maxApiCalls: number;
  errorHistory: ResearchErrorEntry[];
  derivedFromGapId?: string;
}

export const RESEARCH_CASE_STAGES: readonly ResearchCaseStage[] = [
  'gap-detected',
  'question-framed',
  'plan-ready',
  'researching',
  'evidence-collected',
  'hypothesis-formed',
  'critiqued',
  'validated',
  'integrated',
  'review-scheduled',
  'parked-insufficient',
  'rejected',
] as const;

export const RESEARCH_STAGE_LABELS_DE: Record<ResearchCaseStage, string> = {
  'gap-detected': 'Lücke erkannt',
  'question-framed': 'Leitfrage formuliert',
  'plan-ready': 'Forschungsplan bereit',
  researching: 'In Recherche',
  'evidence-collected': 'Evidenz gesammelt (vorläufig)',
  'hypothesis-formed': 'Hypothese gebildet',
  critiqued: 'Kritisch geprüft',
  validated: 'Validiert',
  integrated: 'Integriert',
  'review-scheduled': 'Wiedervorlage geplant',
  'parked-insufficient': 'Zurückgestellt (unzureichend)',
  rejected: 'Verworfen',
};

export const PSE_LIMITS = {
  maxCases: 40,
  maxTitleLen: 140,
  maxQuestionLen: 320,
  maxShortTextLen: 240,
  maxSummaryLen: 500,
  maxUrlLen: 360,
  maxRelatedDomains: 6,
  maxSubQuestions: 12,
  maxLinkedEntryIds: 20,
  maxSources: 20,
  maxSourceClaims: 8,
  maxEvidenceClaims: 30,
  maxClaimSourceIds: 10,
  maxHypotheses: 12,
  maxPerspectiveNotes: 24,
  maxBlockingIssues: 8,
  maxErrorHistory: 20,
  defaultMaxApiCalls: 4,
  hardMaxApiCalls: 10,
} as const;
