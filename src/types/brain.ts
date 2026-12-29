import type {
  CompetenceLevel,
  KnowledgeCompetenceRecord,
  PendingChatEvidence,
  PendingEvidenceResolution,
} from './competence';
import type { ResearchCase, ResearchSourceKind } from './pse';

export type { CompetenceLevel, KnowledgeCompetenceRecord };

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
  // Cognitive Intelligence 3.0 (optional for backward compatibility)
  relations?: KnowledgeRelation[];
  revisions?: RevisionEntry[];
  // Competence & Evaluation System 4.0 (optional for backward compatibility)
  competence?: KnowledgeCompetenceRecord;
  // Scientific Reasoning & Hypothesis Layer 4.2 (optional for backward compatibility)
  scientificMeta?: ScientificKnowledgeMeta;
}

export type ScientificEpistemicTier =
  | 'verified-fact'
  | 'supported-theory'
  | 'hypothesis'
  | 'open-research-question';

export interface ScientificEvidenceRef {
  entryId?: string;
  title: string;
  url?: string;
  verified: boolean;
  // Phase 4.4-A: Optional provenance metadata (backward compatible)
  sourceKind?: ResearchSourceKind;
  retrievedAt?: string;
  conflictFlag?: boolean;
}

export interface ScientificConflictRecord {
  topicDe: string;
  summaryDe: string;
  sourceUrls: string[];
  detectedAt: string;
}

export interface ScientificKnowledgeMeta {
  epistemicTier: ScientificEpistemicTier;
  causalMechanismDe?: string;
  falsificationCriteria?: string;
  derivedFromGapId?: string;
  hypothesisTestStatus?: 'untested' | 'supported' | 'contradicted';
  evidenceSources: ScientificEvidenceRef[];
  // Phase 4.4-A: Optional grounding & conflict metadata (backward compatible)
  groundingStatus?: 'grounded' | 'insufficient' | 'model-only';
  insufficientGrounding?: boolean;
  searchError?: boolean;
  retrievedAt?: string;
  conflicts?: ScientificConflictRecord[];
}

export type RelationType =
  | 'depends-on'
  | 'explains'
  | 'applied-in'
  | 'contradicts'
  | 'part-of'
  | 'related';

export interface KnowledgeRelation {
  fromId: string;
  toId: string;
  type: RelationType;
  note?: string;
  confidence: number; // 0..100
  origin: 'seed' | 'auto' | 'user';
}

export interface RevisionEntry {
  timestamp: string;
  previousCategory: EpistemicCategory;
  previousStatus: KnowledgeStatus;
  reason: string;
  source?: string;
  correctedBy: 'self-check' | 'quiz' | 'verify' | 'user';
  // Phase 4.4-A: Optional revision snapshot fields (backward compatible)
  previousContent?: string;
  previousConfidence?: number;
  previousSource?: string;
  conflictDetected?: boolean;
}

export interface LearningGoal {
  id: string;
  title: string;
  domain: KnowledgeDomain;
  relatedDomains: KnowledgeDomain[];
  rationale: string;
  importanceScore: number; // 0..100
  urgencyScore: number; // 0..100
  estimatedApiCalls: number;
  status: 'active' | 'paused' | 'completed';
  linkedTaskIds: string[];
  targetMastery: number; // 0..100
  createdAt: string;
  updatedAt: string;
}

export type VerificationMode =
  | 'comprehension'
  | 'transfer'
  | 'contradiction'
  | 'self-critique'
  | 'hypothesis-check';

export interface VerificationRecord {
  id: string;
  entryId: string;
  entryTitle: string;
  domain: KnowledgeDomain;
  relatedDomains?: KnowledgeDomain[];
  mode: VerificationMode;
  prompt: string;
  givenAnswer: string;
  outcome: QuizOutcome;
  score: number; // 0..100
  transferScore?: number; // 0..100
  reasoningCheck: string;
  contradictionsFound: string[];
  correctionHint?: string;
  createdAt: string;
}

export interface ImpactAssessment {
  affectedModules: string[];
  touchesCoreGuarded: boolean;
  riskScore: number; // 0..100
  expectedBenefit: string;
  rollbackPlan: string;
  estimatedCost: string;
}

export interface BenchmarkItem {
  id: string;
  area: 'Wissen' | 'Logik' | 'Cross-Domain' | 'Widerspruch' | 'Budget' | 'Schutz';
  name: string;
  passed: boolean;
  detail: string;
}

export interface BenchmarkComparison {
  id: string;
  timestamp: string;
  label: string;
  baselinePassRate: number; // 0..100
  candidatePassRate: number | null; // 0..100 (null until future sandbox run)
  transferPassRate: number | null;
  contradictionRate: number | null;
  avgLatencyMs: number | null;
  regressions: string[];
  items: BenchmarkItem[];
}

export interface CodebaseManifestModule {
  id: string;
  name: string;
  responsibility: string;
  scope: EvolutionScope;
  dependencies: string[];
  riskLevel: 'low' | 'medium' | 'high';
  readOnlyInStage3: true;
}

export interface CodebaseManifest {
  schemaVersion: '3.0.0';
  stage: '3.0-cognitive-readonly';
  writeAccess: false;
  approvalTokenRequired: true;
  generatedAt: string;
  modules: CodebaseManifestModule[];
}

export interface SandboxRunContract {
  id: string;
  proposalId: string;
  targetModules: string[];
  writeAccess: false;
  isolatedRunnerRequired: true;
  maxRepairIterations: number;
  approvalTokenRequired: true;
  rollbackSnapshotId?: string;
  status: 'contract-ready' | 'awaiting-runner';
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
  impact?: ImpactAssessment;
  sandboxContract?: SandboxRunContract;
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
  stage: '2.0-autonomous-learning-readonly' | '3.0-cognitive-readonly' | '3.5-sandbox-isolated-readonly';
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
  // Optional Cognitive Intelligence 3.0 snapshot fields
  goals?: LearningGoal[];
  verifications?: VerificationRecord[];
  benchmarks?: BenchmarkComparison[];
  // Optional Leonie 4.3.2 snapshot field
  pendingChatEvidences?: PendingChatEvidence[];
  // Optional Leonie 4.3.2-E auditable resolution log snapshot field
  pendingEvidenceResolutions?: PendingEvidenceResolution[];
  // Optional Leonie 4.3.2 Phase 2.1 PSE research memory snapshot field
  researchCases?: ResearchCase[];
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
  goals?: LearningGoal[];
  verifications?: VerificationRecord[];
  benchmarks?: BenchmarkComparison[];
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

export const RELATION_LABELS_DE: Record<RelationType, string> = {
  'depends-on': 'basiert auf',
  explains: 'erklärt',
  'applied-in': 'angewendet in',
  contradicts: 'widerspricht',
  'part-of': 'Teil von',
  related: 'verwandt mit',
};

export const VERIFICATION_MODE_LABELS_DE: Record<VerificationMode, string> = {
  comprehension: 'Begriffsverständnis (Warum & Wie)',
  transfer: 'Transferaufgabe',
  contradiction: 'Widerspruchs- & Fehlersuche',
  'self-critique': 'Erklärungs-Selbstkritik',
  'hypothesis-check': 'Hypothesenprüfung',
};

export const SCIENTIFIC_TIER_LABELS_DE: Record<ScientificEpistemicTier, string> = {
  'verified-fact': 'Gesicherte Erkenntnis',
  'supported-theory': 'Gut gestützte Theorie',
  hypothesis: 'Überprüfbare Hypothese',
  'open-research-question': 'Offene Forschungsfrage',
};

export const CORE_SCIENCE_DOMAINS: KnowledgeDomain[] = [
  'Mathematik',
  'Physik',
  'Chemie',
  'Biologie',
  'Astronomie',
  'Informatik',
  'Technik',
];
