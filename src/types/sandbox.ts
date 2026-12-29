/**
 * LEONIE 3.5 – Self-Development & Sandbox Types
 * Defines real code analysis, patch validation, isolated Tier-A/Tier-B runner contracts,
 * bounded auto-repair attempts, before/after comparison reports, and approval/rollback gates.
 */

export type SandboxTier = 'tier-a-unshare' | 'tier-b-external';

export type SandboxAccessLevel = 'allowlisted-brain' | 'read-only-app' | 'core-guarded';

export type SandboxFindingSeverity = 'info' | 'warning' | 'risk';

export interface SandboxStaticFinding {
  id: string;
  filePath: string;
  line?: number;
  severity: SandboxFindingSeverity;
  category:
    | 'large-file'
    | 'todo-marker'
    | 'circular-dependency'
    | 'core-coupling'
    | 'error-handling'
    | 'unsafe-pattern'
    | 'complexity';
  message: string;
  suggestion: string;
}

export interface SandboxModuleNode {
  path: string;
  lines: number;
  bytes: number;
  sha256: string;
  accessLevel: SandboxAccessLevel;
  imports: string[];
  exports: string[];
  responsibility: string;
}

export interface CodebaseAnalysisReport {
  id: string;
  generatedAt: string;
  baselineHash: string;
  totalFiles: number;
  totalLines: number;
  allowlistedCount: number;
  coreGuardedCount: number;
  excludedPatterns: string[];
  modules: SandboxModuleNode[];
  circularDependencies: string[][];
  findings: SandboxStaticFinding[];
  runnerCapabilities: SandboxRunnerCapabilities;
}

export interface SandboxRunnerCapabilities {
  tierA: {
    available: boolean;
    runnerId: 'tier-a-unshare';
    label: string;
    networkIsolation: boolean;
    pidIsolation: boolean;
    secretStripping: boolean;
    kernelNote: string;
  };
  tierB: {
    available: false;
    runnerId: 'tier-b-external';
    label: string;
    missingInfrastructure: string[];
  };
  applyToProductionEnabled: false;
  maxRepairAttempts: number;
  stepTimeoutMs: number;
}

export interface SandboxPatchHunk {
  filePath: string;
  search: string;
  replace: string;
  reason: string;
}

export interface SandboxChangeProposal {
  id: string;
  title: string;
  rationale: string;
  targetFile: string;
  impactSummary: string;
  riskLevel: 'low' | 'medium' | 'high';
  expectedBenefit: string;
  dependenciesAffected: string[];
  hunks: SandboxPatchHunk[];
  unifiedDiff: string;
  validationOk: boolean;
  validationErrors: string[];
  createdAt: string;
  origin: 'ai-generated' | 'manual-test';
}

export interface SandboxStepResult {
  step: 'prepare' | 'patch' | 'typecheck' | 'build' | 'brain-tests' | 'security-check' | 'diff';
  label: string;
  passed: boolean;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  output: string;
}

export interface SandboxRepairAttempt {
  attempt: number;
  triggerError: string;
  diagnosis: string;
  appliedHunks: SandboxPatchHunk[];
  passed: boolean;
  durationMs: number;
  stoppedReason?: 'passed' | 'repeated-error' | 'max-attempts' | 'validation-failed' | 'api-unavailable';
}

export interface SandboxIsolationProof {
  tier: SandboxTier;
  workspaceIsolated: boolean;
  networkBlocked: boolean;
  pidIsolated: boolean;
  secretsStripped: boolean;
  cleanedUp: boolean;
  productiveHashBefore: string;
  productiveHashAfter: string;
  productiveUnchanged: boolean;
}

export interface SandboxRunReport {
  id: string;
  proposalId: string;
  proposalTitle: string;
  targetFile: string;
  tier: SandboxTier;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  status: 'passed' | 'failed' | 'blocked' | 'timeout';
  summary: string;
  steps: SandboxStepResult[];
  repairAttempts: SandboxRepairAttempt[];
  unifiedDiff: string;
  changedFiles: string[];
  beforeTestsPassed: number | null;
  afterTestsPassed: number | null;
  beforeTestsTotal: number | null;
  afterTestsTotal: number | null;
  risks: string[];
  explanationDe: string;
  isolation: SandboxIsolationProof;
  approvalStatus: 'pending-review' | 'exported' | 'rejected';
  applyBlockedReason: string;
}

export interface SandboxStateSnapshot {
  lastAnalysis: CodebaseAnalysisReport | null;
  proposals: SandboxChangeProposal[];
  runs: SandboxRunReport[];
  capabilities: SandboxRunnerCapabilities | null;
}

/** Hard allowlist for AI-generated & sandbox-tested patches in Stage 3.5 */
export const SANDBOX_PATCH_ALLOWLIST_PREFIX = 'src/services/brain/';

export const SANDBOX_PATCH_ALLOWLIST_FILES: string[] = [
  'src/services/brain/autonomousPlanner.ts',
  'src/services/brain/benchmarkSuite.ts',
  'src/services/brain/evolutionLab.ts',
  'src/services/brain/goalPlanner.ts',
  'src/services/brain/knowledgeGraph.ts',
  'src/services/brain/learningEngine.ts',
  'src/services/brain/reasoningEngine.ts',
  'src/services/brain/seedKnowledge.ts',
  'src/services/brain/verificationEngine.ts',
];

export const SANDBOX_CORE_GUARDED_NOTE =
  'Persönlichkeit, Stimme, Erinnerungen, Chats, UI, Backup, safetyGuard.ts, knowledgeStore.ts, server.ts und die Sandbox selbst sind strikt schreibgeschützt.';

export const MAX_SANDBOX_REPAIR_ATTEMPTS = 3;
export const SANDBOX_STEP_TIMEOUT_MS = 45_000;
