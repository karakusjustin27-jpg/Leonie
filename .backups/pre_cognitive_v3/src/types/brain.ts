export type KnowledgeDomain =
  | 'Mathematik'
  | 'Physik'
  | 'Chemie'
  | 'Biologie'
  | 'Astronomie'
  | 'Informatik'
  | 'Naturwissenschaften'
  | 'Technik';

export type EpistemicCategory =
  | 'fact'          // 1. Wissenschaftlich belegte Fakten
  | 'assumption'    // 2. Gut begründete Annahmen
  | 'open-question' // 3. Ungeklärte wissenschaftliche Fragen
  | 'hypothesis'    // 4. Hypothesen und Theorien
  | 'refuted';      // 5. Widerlegte Behauptungen

export type KnowledgeStatus =
  | 'verified'
  | 'provisional'
  | 'needs-review'
  | 'refuted';

export interface KnowledgeEntry {
  id: string;
  domain: KnowledgeDomain;
  title: string;
  content: string;
  category: EpistemicCategory;
  confidence: number; // 0..100
  status: KnowledgeStatus;
  source: string;
  sourceUrl?: string;
  relatedIds: string[];
  origin: 'seed' | 'learned' | 'user';
  createdAt: string;
  updatedAt: string;
  lastReviewedAt?: string;
  correctionNote?: string;
  // Autonomous Learning 2.0 (optional for backward compatibility)
  reviewIntervalDays?: number;
  nextReviewAt?: string;
  reviewCount?: number;
  masteryScore?: number; // 0..100 based on verified quiz results only
  lastQuizAt?: string;
}

export interface ReasoningTrace {
  query: string;
  needsReasoning: boolean;
  detectedDomains: KnowledgeDomain[];
  steps: string[];
  causeEffectLinks: string[];
  comparisonOptions: string[];
  contradictions: string[];
  missingInfoQuestions: string[];
  relevantKnowledge: KnowledgeEntry[];
  cautions: string[];
  conclusionHint: string;
  epistemicSummary: string;
}

export type TaskPriority = 'high' | 'medium' | 'low';

export type TaskSource =
  | 'chat-gap'
  | 'review'
  | 'followup'
  | 'manual'
  | 'capability-analysis';

export interface LearningTask {
  id: string;
  domain: KnowledgeDomain;
  question: string;
  reason: string;
  status: 'queued' | 'done' | 'failed';
  createdAt: string;
  completedAt?: string;
  resultEntryId?: string;
  errorNote?: string;
  // Autonomous Learning 2.0 planning fields
  priority?: TaskPriority;
  priorityReason?: string;
  source?: TaskSource;
  attempts?: number;
  lastAttemptAt?: string;
  persistentGap?: boolean;
  suggestedNextTopics?: string[];
  fingerprint?: string;
}

export interface LearningErrorRecord {
  id: string;
  topic: string;
  mistake: string;
  lesson: string;
  createdAt: string;
}

export interface ImprovementProposal {
  id: string;
  title: string;
  description: string;
  area: 'Logik' | 'Wissen' | 'Lernen' | 'Schutz';
  status: 'proposed' | 'approved' | 'rejected';
  createdAt: string;
}

export type QuizOutcome = 'passed' | 'partial' | 'failed';

export interface QuizRecord {
  id: string;
  entryId: string;
  entryTitle: string;
  domain: KnowledgeDomain;
  question: string;
  expectedPoints: string[];
  givenAnswer: string;
  outcome: QuizOutcome;
  score: number; // 0..100
  feedback: string;
  mistakeAnalysis?: string;
  correctionHint?: string;
  createdAt: string;
}

export type LearningLogType =
  | 'gap-detected'
  | 'task-created'
  | 'task-deduped'
  | 'learned'
  | 'linked'
  | 'reviewed'
  | 'quiz-passed'
  | 'quiz-failed'
  | 'failed'
  | 'budget-limited'
  | 'proposal-generated'
  | 'next-step-suggested';

export interface LearningLogEntry {
  id: string;
  timestamp: string;
  type: LearningLogType;
  domain?: KnowledgeDomain;
  message: string;
  ok: boolean;
  refId?: string;
}

export interface LearningBudgetState {
  date: string; // YYYY-MM-DD
  callsUsedToday: number;
  dailyLimit: number;
  lastRunAt?: string;
}

export type EvolutionScope = 'brain-module' | 'app-module' | 'core-guarded';

export type EvolutionLifecycleStage =
  | 'proposed'
  | 'sandbox-planned'
  | 'sandbox-coding'
  | 'sandbox-tested'
  | 'repairing'
  | 'awaiting-approval'
  | 'approved'
  | 'applied'
  | 'rejected'
  | 'rolled-back';

export interface EvolutionComparisonReport {
  baselineTestsPassed: number;
  baselineTestsTotal: number;
  candidateTestsPassed: number | null;
  candidateTestsTotal: number | null;
  latencyDeltaMs: number | null;
  regressions: string[];
  verdict: 'pending-sandbox' | 'improved' | 'no-gain' | 'regression';
}

export interface EvolutionChangeProposal {
  id: string;
  title: string;
  description: string;
  area: 'Logik' | 'Wissen' | 'Lernen' | 'Schutz';
  targetModule: string;
  scope: EvolutionScope;
  riskLevel: 'low' | 'medium' | 'high';
  lifecycleStage: EvolutionLifecycleStage;
  evidence: string;
  patchOutline: string;
  repairIterations: number;
  acceptanceCriteria: string[];
  comparison: EvolutionComparisonReport;
  requiresExplicitApproval: true;
  extraIntegrityCheck: boolean;
  rollbackSnapshotId?: string;
  stage2ReadOnly: true;
  createdAt: string;
  updatedAt: string;
}

export interface ModuleCapabilityMetric {
  moduleName: string;
  scope: EvolutionScope;
  status: 'healthy' | 'needs-attention' | 'limited';
  summary: string;
  metricValue: string;
}

export interface CapabilityReport {
  generatedAt: string;
  modules: ModuleCapabilityMetric[];
  weakDomains: KnowledgeDomain[];
  persistentGapCount: number;
  quizPassRate: number | null;
  strengths: string[];
  limitations: string[];
}

export interface BrainVersionMeta {
  schemaVersion: string;
  policyChecksum: string;
  stage: '2.0-autonomous-learning-readonly';
  lastStableSnapshotId?: string;
  activeProposalCount: number;
  updatedAt: string;
}

export interface BrainSnapshot {
  id: string;
  label: string;
  createdAt: string;
  knowledgeCount: number;
  memoryCount: number;
  personalityHash: string;
  knowledgeEntries: KnowledgeEntry[];
  learningTasks: LearningTask[];
  learningErrors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
  // Optional Autonomous Learning 2.0 snapshot fields
  quizzes?: QuizRecord[];
  logs?: LearningLogEntry[];
  budget?: LearningBudgetState;
  evolutionProposals?: EvolutionChangeProposal[];
  versionMeta?: BrainVersionMeta;
}

export interface SelfTestItem {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

export interface SelfTestReport {
  timestamp: string;
  passed: number;
  total: number;
  results: SelfTestItem[];
}

export interface BrainState {
  version: number;
  knowledge: KnowledgeEntry[];
  tasks: LearningTask[];
  errors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
  lastSelfTest: SelfTestReport | null;
  quizzes?: QuizRecord[];
  logs?: LearningLogEntry[];
  budget?: LearningBudgetState;
  evolutionProposals?: EvolutionChangeProposal[];
  versionMeta?: BrainVersionMeta;
}

export const KNOWLEDGE_DOMAINS: KnowledgeDomain[] = [
  'Mathematik',
  'Physik',
  'Chemie',
  'Biologie',
  'Astronomie',
  'Informatik',
  'Naturwissenschaften',
  'Technik',
];

export const EPISTEMIC_LABELS_DE: Record<EpistemicCategory, string> = {
  fact: 'Belegter Fakt',
  assumption: 'Gut begründete Annahme',
  'open-question': 'Ungeklärte Frage',
  hypothesis: 'Hypothese / Theorie',
  refuted: 'Widerlegte Behauptung',
};

export const EPISTEMIC_DESCRIPTIONS_DE: Record<EpistemicCategory, string> = {
  fact: 'Durch reproduzierbare Beobachtungen, Beweise oder breiten Konsens gesichert.',
  assumption: 'Plausibel aus Indizien abgeleitet, aber nicht endgültig bewiesen.',
  'open-question': 'Von der Forschung derzeit noch nicht abschließend beantwortet.',
  hypothesis: 'Überprüfbares Modell oder Erklärungsansatz mit aktuellem Prüfbedarf.',
  refuted: 'Durch eindeutige Belege oder Naturgesetze widerlegt.',
};
