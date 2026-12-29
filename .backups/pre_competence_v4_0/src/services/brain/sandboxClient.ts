import type {
  CodebaseAnalysisReport,
  SandboxChangeProposal,
  SandboxRunReport,
  SandboxRunnerCapabilities,
  SandboxStateSnapshot,
} from '../../types/sandbox';
import { resolveApiUrl } from '../chatClient';

export const SANDBOX_STORAGE_KEY = 'leonie_v35_sandbox_state_v1';

const EMPTY_SANDBOX_STATE: SandboxStateSnapshot = {
  lastAnalysis: null,
  proposals: [],
  runs: [],
  capabilities: null,
};

function canUseStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function loadSandboxState(): SandboxStateSnapshot {
  if (!canUseStorage()) return { ...EMPTY_SANDBOX_STATE };
  try {
    const raw = window.localStorage.getItem(SANDBOX_STORAGE_KEY);
    if (!raw) return { ...EMPTY_SANDBOX_STATE };
    const parsed = JSON.parse(raw) as Partial<SandboxStateSnapshot>;
    return {
      lastAnalysis: parsed.lastAnalysis && typeof parsed.lastAnalysis === 'object' ? parsed.lastAnalysis : null,
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals.slice(0, 20) : [],
      runs: Array.isArray(parsed.runs) ? parsed.runs.slice(0, 20) : [],
      capabilities: parsed.capabilities && typeof parsed.capabilities === 'object' ? parsed.capabilities : null,
    };
  } catch {
    return { ...EMPTY_SANDBOX_STATE };
  }
}

export function saveSandboxState(state: SandboxStateSnapshot): boolean {
  if (!canUseStorage()) return false;
  try {
    const trimmed: SandboxStateSnapshot = {
      lastAnalysis: state.lastAnalysis,
      proposals: state.proposals.slice(0, 20),
      runs: state.runs.slice(0, 20),
      capabilities: state.capabilities,
    };
    window.localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number
): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(resolveApiUrl(path), {
      ...init,
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Serverfehler (${res.status})`;
      throw new Error(msg);
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Zeitlimit für die Sandbox-Anfrage erreicht.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchSandboxCapabilities(): Promise<SandboxRunnerCapabilities> {
  return fetchJsonWithTimeout<SandboxRunnerCapabilities>(
    '/api/sandbox/capabilities',
    { method: 'GET' },
    10_000
  );
}

export async function runCodebaseAnalysis(): Promise<CodebaseAnalysisReport> {
  return fetchJsonWithTimeout<CodebaseAnalysisReport>(
    '/api/sandbox/analyze',
    { method: 'POST', body: JSON.stringify({}) },
    20_000
  );
}

export async function generateSandboxProposal(
  targetFile: string,
  goal: string
): Promise<SandboxChangeProposal> {
  return fetchJsonWithTimeout<SandboxChangeProposal>(
    '/api/sandbox/propose',
    {
      method: 'POST',
      body: JSON.stringify({ targetFile, goal }),
    },
    30_000
  );
}

export async function executeSandboxRun(input: {
  proposal: SandboxChangeProposal;
  autoRepair: boolean;
  maxRepairAttempts: number;
  runBuild?: boolean;
}): Promise<{ report: SandboxRunReport; repairApiCallsUsed: number }> {
  return fetchJsonWithTimeout<{ report: SandboxRunReport; repairApiCallsUsed: number }>(
    '/api/sandbox/run',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    160_000
  );
}

export function exportProposalPatchFile(proposal: SandboxChangeProposal, run?: SandboxRunReport | null): string {
  const payload = {
    schema: 'leonie-sandbox-patch-v3.5',
    exportedAt: new Date().toISOString(),
    applyToProduction: 'manual-review-required',
    proposal,
    ...(run ? { latestRun: run } : {}),
  };
  return JSON.stringify(payload, null, 2);
}
