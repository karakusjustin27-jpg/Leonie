import type {
  BenchmarkComparison,
  BrainSnapshot,
  BrainVersionMeta,
  CodebaseManifest,
  EvolutionChangeProposal,
  ImprovementProposal,
  KnowledgeEntry,
  LearningBudgetState,
  LearningErrorRecord,
  LearningGoal,
  LearningLogEntry,
  LearningTask,
  QuizRecord,
  SelfTestReport,
  VerificationRecord,
} from './brain';
import type { SandboxStateSnapshot } from './sandbox';
import type {
  PendingChatEvidence,
  PendingEvidenceResolution,
} from './competence';
import type { ResearchCase } from './pse';

export interface SourceCitation {
  url: string;
  title?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  sources?: SourceCitation[];
  origin?: 'online' | 'local-llm' | 'offline-tool' | 'error';
  usedWebSearch?: boolean;
  isStreaming?: boolean;
  error?: boolean;
}

export interface ChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export type MemoryCategory =
  | 'Persönlich'
  | 'Alltag'
  | 'Musik & Film'
  | 'Autos & Reisen'
  | 'Geld & Job'
  | 'Beziehungen'
  | 'Sonstiges';

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  source: 'manual' | 'auto';
  createdAt: string;
  updatedAt: string;
  syncStatus?: 'synced' | 'pending';
}

export interface PersonalitySettings {
  arrogance: number;
  warmth: number;
  sarcasm: number;
  playfulness: number;
  initiative: number;
  replyLength: 'kurz' | 'normal' | 'ausfuehrlich';
  autoMemory: boolean;
  autoStarter: boolean;
  webSearchMode: 'auto' | 'on' | 'off';
}

export interface VoiceSettings {
  voiceURI: string;
  rate: number;
  pitch: number;
  volume: number;
  autoSpeak: boolean;
  wakeWordEnabled: boolean;
  wakeWordAction: 'voice-mode' | 'focus-chat';
  provider: 'browser-de' | 'custom-voice';
  ttsMode?: 'auto' | 'device' | 'server';
  sttMode?: 'auto' | 'device' | 'server';
}

export interface CustomVoiceStatus {
  configured: boolean;
  provider: string;
  note: string;
  requirements: string[];
}

export interface DeviceCapabilityReport {
  isIOS: boolean;
  isIPhone: boolean;
  isSafari: boolean;
  isStandalone: boolean;
  hasWebGPU: boolean;
  gpuAdapterName: string | null;
  maxStorageBufferMB: number | null;
  hasWebAssembly: boolean;
  hasSpeechRecognition: boolean;
  hasSpeechSynthesis: boolean;
  storageQuotaMB: number | null;
  storageUsageMB: number | null;
  storagePersisted: boolean | null;
  deviceMemoryGB: number | null;
  verdict: 'ready' | 'limited' | 'unsupported';
  verdictTitle: string;
  verdictDetail: string;
}

export interface LocalModelSpec {
  id: string;
  label: string;
  sizeMB: number;
  version: string;
  minRamNote: string;
  germanQuality: string;
  iPhoneWarning: string;
}

export interface OfflineModelMeta {
  modelId: string;
  sizeMB: number;
  version: string;
  installedAt: string;
}

export type LocalAIStatus = 'active' | 'loading' | 'cached' | 'unavailable';

export interface ConnectionDiagnostic {
  id: string;
  timestamp: string;
  mode: 'sse' | 'json-fallback' | 'health';
  endpoint: string;
  ok: boolean;
  httpStatus?: number;
  elapsedMs: number;
  isStandalone: boolean;
  onlineFlag: boolean;
  swControlled: boolean;
  detail: string;
}

export type ActivePanel =
  | 'chat'
  | 'memories'
  | 'brain'
  | 'voice'
  | 'personality'
  | 'offline';

export interface BrainBackupProgress {
  totalEntries: number;
  learnedEntries: number;
  verifiedEntries: number;
  completedTasks: number;
  errorCount: number;
  quizCount?: number;
  quizPassedCount?: number;
  goalCount?: number;
  verificationCount?: number;
  relationCount?: number;
  sandboxRunCount?: number;
  masteredCount?: number;
  verifiedCount?: number;
  lastUpdatedAt: string;
}

export interface PersistedBrainBackup {
  version: number;
  knowledge: KnowledgeEntry[];
  tasks: LearningTask[];
  errors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
  snapshots: BrainSnapshot[];
  lastSelfTest: SelfTestReport | null;
  progress: BrainBackupProgress;
  // Autonomous Learning 2.0 (optional for backward compatibility)
  quizzes?: QuizRecord[];
  logs?: LearningLogEntry[];
  budget?: LearningBudgetState;
  evolutionProposals?: EvolutionChangeProposal[];
  versionMeta?: BrainVersionMeta;
  // Cognitive Intelligence 3.0 (optional for backward compatibility with v1-v3)
  goals?: LearningGoal[];
  verifications?: VerificationRecord[];
  benchmarks?: BenchmarkComparison[];
  codebaseManifest?: CodebaseManifest;
  // Self-Development & Sandbox 3.5 (optional for backward compatibility with v1-v4)
  sandbox?: SandboxStateSnapshot;
  // Leonie 4.3.2: Preserved unassigned/ambiguous chat evidences (optional for v1-v6 compatibility)
  pendingChatEvidences?: PendingChatEvidence[];
  // Leonie 4.3.2-E: Auditable resolution log (optional for v1-v6 compatibility)
  pendingEvidenceResolutions?: PendingEvidenceResolution[];
  // Leonie 4.3.2 Phase 2.1: Persistent PSE research cases (optional for v1-v6 compatibility)
  researchCases?: ResearchCase[];
}

export interface PersistedBackup {
  version: number;
  exportedAt: string;
  threads: ChatThread[];
  memories: MemoryItem[];
  personality: PersonalitySettings;
  voice: VoiceSettings;
  brain?: PersistedBrainBackup;
}
