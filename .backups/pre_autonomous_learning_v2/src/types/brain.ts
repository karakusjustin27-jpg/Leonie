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
