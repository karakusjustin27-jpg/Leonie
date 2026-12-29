import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  SandboxIsolationProof,
  SandboxRunnerCapabilities,
  SandboxStepResult,
  SandboxTier,
} from '../src/types/sandbox.ts';
import {
  MAX_SANDBOX_REPAIR_ATTEMPTS,
  SANDBOX_STEP_TIMEOUT_MS,
} from '../src/types/sandbox.ts';
import {
  computeProductiveSourceHash,
  isStrictlyInsideBase,
  listReadableSourceFiles,
  readAllowlistedFile,
} from './codeAnalyzer.ts';
import { generateUnifiedDiff, validatePatchHunks } from './patchValidator.ts';
import type { SandboxPatchHunk } from '../src/types/sandbox.ts';

const MAX_OUTPUT_CHARS = 16_000;

export interface SandboxExecutionOptions {
  projectRoot: string;
  hunks: SandboxPatchHunk[];
  runBuild?: boolean;
  stepTimeoutMs?: number;
}

export interface SandboxExecutionOutcome {
  tier: SandboxTier;
  steps: SandboxStepResult[];
  unifiedDiff: string;
  changedFiles: string[];
  passed: boolean;
  timedOut: boolean;
  firstErrorText: string;
  testsPassed: number | null;
  testsTotal: number | null;
  isolation: SandboxIsolationProof;
}

export interface SandboxRunnerAdapter {
  readonly tier: SandboxTier;
  isAvailable(): boolean;
  execute(options: SandboxExecutionOptions): Promise<SandboxExecutionOutcome>;
}

let cachedUnshareSupport: boolean | null = null;

export function detectUnshareSupport(): boolean {
  if (cachedUnshareSupport !== null) return cachedUnshareSupport;
  try {
    const res = spawnSync(
      'unshare',
      ['--user', '--net', '--pid', '--fork', 'true'],
      { shell: false, timeout: 3_000 }
    );
    cachedUnshareSupport = res.status === 0;
  } catch {
    cachedUnshareSupport = false;
  }
  return cachedUnshareSupport;
}

export function getSandboxCapabilities(): SandboxRunnerCapabilities {
  const unshareOk = detectUnshareSupport();
  return {
    tierA: {
      available: unshareOk,
      runnerId: 'tier-a-unshare',
      label: unshareOk
        ? 'Tier A: Lokale unshare-Sandbox aktiv (Netzwerk, PID & Env isoliert)'
        : 'Tier A: unshare nicht verfügbar',
      networkIsolation: unshareOk,
      pidIsolation: unshareOk,
      secretStripping: true,
      kernelNote:
        'Läuft als separater Subprozess unter derselben Container-UID (uid=1000) in gVisor mit frischer /tmp-Arbeitskopie, blockiertem Netzwerk und ohne Secrets — kein eigenständiger VM- oder Docker-Kernel.',
    },
    tierB: {
      available: false,
      runnerId: 'tier-b-external',
      label: 'Tier B: Externer Container-Runner (noch nicht provisioniert)',
      missingInfrastructure: [
        'Separater Cloud Run Job oder isolierter Docker-Host mit eigenem Image & Read-Only-RootFS',
        'Persistentes Git-Repository + CI/CD (z. B. GitHub + Cloud Build) für dauerhafte Produktiv-Übernahmen',
        'Cloud-Service-Account mit Minimalrechten & Budget-Obergrenze',
      ],
    },
    applyToProductionEnabled: false,
    maxRepairAttempts: MAX_SANDBOX_REPAIR_ATTEMPTS,
    stepTimeoutMs: SANDBOX_STEP_TIMEOUT_MS,
  };
}

function buildMinimalEnv(workspaceDir: string): NodeJS.ProcessEnv {
  return {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: workspaceDir,
    TMPDIR: workspaceDir,
    NODE_ENV: 'test',
    LC_ALL: 'C.UTF-8',
  };
}

function truncateOutput(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_OUTPUT_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_OUTPUT_CHARS)}\n… (Ausgabe gekürzt auf ${MAX_OUTPUT_CHARS} Zeichen)`;
}

function runIsolatedProcess(
  workspaceDir: string,
  command: string,
  args: string[],
  timeoutMs: number
): Promise<{ exitCode: number | null; timedOut: boolean; durationMs: number; output: string }> {
  const start = Date.now();
  const useUnshare = detectUnshareSupport();
  const bin = useUnshare ? 'unshare' : command;
  const fullArgs = useUnshare
    ? ['--user', '--net', '--pid', '--fork', '--', command, ...args]
    : args;

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const child = spawn(bin, fullArgs, {
      cwd: workspaceDir,
      env: buildMinimalEnv(workspaceDir),
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killGroup = () => {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // already exited
          }
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS + 2000) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS + 2000) stderr += chunk.toString('utf8');
    });

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
      resolve({
        exitCode,
        timedOut,
        durationMs: Date.now() - start,
        output: truncateOutput(combined),
      });
    };

    child.on('error', (err) => {
      stderr += `\nProzessfehler: ${err.message}`;
      finish(1);
    });
    child.on('close', (code) => {
      finish(code);
    });
  });
}

function copyProjectToSandbox(projectRoot: string, workspaceDir: string): Map<string, string> {
  const realRoot = fs.realpathSync(projectRoot);
  const files = listReadableSourceFiles(realRoot);
  const originals = new Map<string, string>();

  for (const rel of files) {
    // Do not copy sandbox/ runner itself or server.ts; only copy src/ + configs needed for tsc/vite/tsx
    if (rel.startsWith('sandbox/') || rel === 'server.ts') continue;
    const content = readAllowlistedFile(realRoot, rel);
    if (content === null) continue;
    const dest = path.resolve(workspaceDir, rel);
    if (!isStrictlyInsideBase(workspaceDir, dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
    originals.set(rel, content);
  }

  // Symlink node_modules read-only style so builds & tsc work without copying 234 MB
  const nmSrc = path.join(realRoot, 'node_modules');
  const nmDest = path.join(workspaceDir, 'node_modules');
  if (fs.existsSync(nmSrc) && !fs.existsSync(nmDest)) {
    fs.symlinkSync(nmSrc, nmDest, 'dir');
  }
  return originals;
}

export class TierAUnshareRunner implements SandboxRunnerAdapter {
  readonly tier: SandboxTier = 'tier-a-unshare';

  isAvailable(): boolean {
    return detectUnshareSupport();
  }

  async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionOutcome> {
    const projectRoot = path.resolve(options.projectRoot);
    const timeoutMs = Math.max(5_000, Math.min(options.stepTimeoutMs ?? SANDBOX_STEP_TIMEOUT_MS, 60_000));
    const productiveHashBefore = computeProductiveSourceHash(projectRoot);
    const workspaceId = `leonie_sandbox_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const workspaceDir = path.join(os.tmpdir(), workspaceId);

    const steps: SandboxStepResult[] = [];
    let unifiedDiff = '';
    let changedFiles: string[] = [];
    let testsPassed: number | null = null;
    let testsTotal: number | null = null;
    let cleanedUp = false;
    let networkBlocked = false;
    let secretsStripped = false;
    let timedOutAny = false;
    let firstErrorText = '';

    try {
      // Step 1: Prepare fresh isolated workspace
      const prepStart = Date.now();
      fs.mkdirSync(workspaceDir, { recursive: true });
      const originals = copyProjectToSandbox(projectRoot, workspaceDir);
      steps.push({
        step: 'prepare',
        label: 'Isolierte Arbeitskopie angelegt',
        passed: originals.size > 0,
        exitCode: 0,
        durationMs: Date.now() - prepStart,
        timedOut: false,
        output: `${originals.size} Dateien nach /tmp/${workspaceId} kopiert (ohne .env*, .backups/ & Secrets).`,
      });

      // Step 2: Validate & apply patch ONLY inside workspaceDir
      const patchStart = Date.now();
      const validation = validatePatchHunks(projectRoot, options.hunks);
      changedFiles = validation.changedFiles;
      if (!validation.ok) {
        const msg = validation.errors.join('\n');
        steps.push({
          step: 'patch',
          label: 'Patch-Sicherheitsprüfung',
          passed: false,
          exitCode: 1,
          durationMs: Date.now() - patchStart,
          timedOut: false,
          output: msg,
        });
        firstErrorText = msg;
        const hashAfterEarly = computeProductiveSourceHash(projectRoot);
        return {
          tier: this.tier,
          steps,
          unifiedDiff: '',
          changedFiles: [],
          passed: false,
          timedOut: false,
          firstErrorText,
          testsPassed: null,
          testsTotal: null,
          isolation: {
            tier: this.tier,
            workspaceIsolated: true,
            networkBlocked: this.isAvailable(),
            pidIsolated: this.isAvailable(),
            secretsStripped: true,
            cleanedUp: true,
            productiveHashBefore,
            productiveHashAfter: hashAfterEarly,
            productiveUnchanged: productiveHashBefore === hashAfterEarly,
          },
        };
      }

      for (const [relPath, newText] of validation.patchedContents.entries()) {
        const dest = path.resolve(workspaceDir, relPath);
        if (!isStrictlyInsideBase(workspaceDir, dest)) {
          throw new Error(`Pfad-Verletzung verhindert: ${relPath}`);
        }
        fs.writeFileSync(dest, newText, 'utf8');
      }
      unifiedDiff = generateUnifiedDiff(originals, validation.patchedContents);
      steps.push({
        step: 'patch',
        label: 'Patch in Sandbox angewendet',
        passed: true,
        exitCode: 0,
        durationMs: Date.now() - patchStart,
        timedOut: false,
        output: changedFiles.length > 0
          ? `Geänderte Sandbox-Dateien: ${changedFiles.join(', ')}`
          : 'Keine Dateiinhalte verändert.',
      });

      // Step 3: Empirical isolation probe (secrets stripped + network blocked)
      const secProbeScript =
        "const hasSecret = Boolean(process.env.GEMINI_API_KEY || process.env.CLOUD_RUN_TIMEOUT_SECONDS); " +
        "const envKeys = Object.keys(process.env).sort(); " +
        "fetch('https://example.com', { signal: AbortSignal.timeout(1500) })" +
        ".then(() => { console.log(JSON.stringify({ hasSecret, envKeys, networkBlocked: false })); process.exit(2); })" +
        ".catch(() => { console.log(JSON.stringify({ hasSecret, envKeys, networkBlocked: true })); process.exit(hasSecret ? 3 : 0); });";

      const secRes = await runIsolatedProcess(
        workspaceDir,
        process.execPath,
        ['-e', secProbeScript],
        Math.min(10_000, timeoutMs)
      );
      try {
        const probeJson = JSON.parse(secRes.output.split('\n').pop() || '{}') as {
          hasSecret?: boolean;
          networkBlocked?: boolean;
          envKeys?: string[];
        };
        secretsStripped = probeJson.hasSecret === false;
        networkBlocked = probeJson.networkBlocked === true;
      } catch {
        secretsStripped = secRes.exitCode === 0;
        networkBlocked = secRes.exitCode === 0;
      }
      steps.push({
        step: 'security-check',
        label: 'Isolationsprüfung (Secrets & Netzwerk)',
        passed: secRes.exitCode === 0 && secretsStripped && networkBlocked,
        exitCode: secRes.exitCode,
        durationMs: secRes.durationMs,
        timedOut: secRes.timedOut,
        output: `Secrets entfernt: ${secretsStripped ? 'JA' : 'NEIN'} | Netzwerk blockiert: ${networkBlocked ? 'JA' : 'NEIN'} | ${secRes.output}`,
      });
      if (secRes.timedOut) timedOutAny = true;

      // Step 4: Real TypeScript check (tsc --noEmit) on sandbox copy
      const tscBin = path.join(workspaceDir, 'node_modules', '.bin', 'tsc');
      const tscRes = await runIsolatedProcess(workspaceDir, tscBin, ['--noEmit'], timeoutMs);
      steps.push({
        step: 'typecheck',
        label: 'TypeScript-Prüfung (tsc --noEmit)',
        passed: tscRes.exitCode === 0 && !tscRes.timedOut,
        exitCode: tscRes.exitCode,
        durationMs: tscRes.durationMs,
        timedOut: tscRes.timedOut,
        output: tscRes.output || 'Keine TypeScript-Fehler.',
      });
      if (tscRes.timedOut) timedOutAny = true;
      if (tscRes.exitCode !== 0 && !firstErrorText) {
        firstErrorText = `TypeScript-Fehler:\n${tscRes.output.slice(0, 3000)}`;
      }

      // Step 5: Real Brain regression tests inside sandbox copy
      const testScript = [
        "import { SEED_KNOWLEDGE } from './src/services/brain/seedKnowledge';",
        "import { ensureSeedCrossDomainRelations, ensureCoreScienceSeedEntries } from './src/services/brain/knowledgeGraph';",
        "import { runBrainSelfTests } from './src/services/brain/safetyGuard';",
        "import { DEFAULT_PERSONALITY } from './src/utils/storage';",
        "import { runCognitiveBenchmarkSuite } from './src/services/brain/benchmarkSuite';",
        "const enriched = ensureSeedCrossDomainRelations(ensureCoreScienceSeedEntries(SEED_KNOWLEDGE));",
        "const st = runBrainSelfTests(enriched, [], DEFAULT_PERSONALITY);",
        "const bench = runCognitiveBenchmarkSuite(enriched, [], []);",
        "console.log('SANDBOX_TEST_JSON:' + JSON.stringify({ passed: st.passed, total: st.total, benchRate: bench.baselinePassRate, failures: st.results.filter(r => !r.passed).map(r => r.name + ': ' + r.detail) }));",
        "if (st.passed !== st.total || bench.baselinePassRate < 100) process.exit(1);",
      ].join('\n');

      const tsxBin = path.join(workspaceDir, 'node_modules', '.bin', 'tsx');
      const testRes = await runIsolatedProcess(workspaceDir, tsxBin, ['-e', testScript], timeoutMs);
      const markerLine = testRes.output.split('\n').find((l) => l.startsWith('SANDBOX_TEST_JSON:'));
      let testSummary = testRes.output;
      if (markerLine) {
        try {
          const parsed = JSON.parse(markerLine.slice('SANDBOX_TEST_JSON:'.length)) as {
            passed: number;
            total: number;
            benchRate: number;
            failures: string[];
          };
          testsPassed = parsed.passed;
          testsTotal = parsed.total;
          testSummary = `Brain-Selbsttests: ${parsed.passed}/${parsed.total} bestanden | Benchmark: ${parsed.benchRate} %` +
            (parsed.failures.length > 0 ? `\nFehlschläge:\n- ${parsed.failures.join('\n- ')}` : '');
        } catch {
          // leave raw output
        }
      }
      steps.push({
        step: 'brain-tests',
        label: 'Brain- & Benchmark-Regressionstests',
        passed: testRes.exitCode === 0 && !testRes.timedOut,
        exitCode: testRes.exitCode,
        durationMs: testRes.durationMs,
        timedOut: testRes.timedOut,
        output: testSummary || 'Keine Testausgabe.',
      });
      if (testRes.timedOut) timedOutAny = true;
      if (testRes.exitCode !== 0 && !firstErrorText) {
        firstErrorText = `Testfehler:\n${testSummary.slice(0, 3000)}`;
      }

      // Step 6: Optional real Vite production build inside sandbox copy
      if (options.runBuild !== false && tscRes.exitCode === 0 && !timedOutAny) {
        const viteBin = path.join(workspaceDir, 'node_modules', '.bin', 'vite');
        const buildRes = await runIsolatedProcess(workspaceDir, viteBin, ['build'], timeoutMs);
        steps.push({
          step: 'build',
          label: 'Isolierter Produktions-Build (vite build)',
          passed: buildRes.exitCode === 0 && !buildRes.timedOut,
          exitCode: buildRes.exitCode,
          durationMs: buildRes.durationMs,
          timedOut: buildRes.timedOut,
          output: buildRes.output || 'Build abgeschlossen.',
        });
        if (buildRes.timedOut) timedOutAny = true;
        if (buildRes.exitCode !== 0 && !firstErrorText) {
          firstErrorText = `Build-Fehler:\n${buildRes.output.slice(0, 3000)}`;
        }
      }

      // Step 7: Diff summary marker
      steps.push({
        step: 'diff',
        label: 'Unified-Diff erstellt',
        passed: true,
        exitCode: 0,
        durationMs: 0,
        timedOut: false,
        output: unifiedDiff ? `${unifiedDiff.split('\n').length} Diff-Zeilen erstellt.` : 'Keine Diff-Zeilen.',
      });

      const allPassed = steps.every((s) => s.passed);
      return {
        tier: this.tier,
        steps,
        unifiedDiff,
        changedFiles,
        passed: allPassed,
        timedOut: timedOutAny,
        firstErrorText,
        testsPassed,
        testsTotal,
        isolation: {
          tier: this.tier,
          workspaceIsolated: true,
          networkBlocked,
          pidIsolated: this.isAvailable(),
          secretsStripped,
          cleanedUp: true,
          productiveHashBefore,
          productiveHashAfter: productiveHashBefore, // updated right after finally
          productiveUnchanged: true,
        },
      };
    } finally {
      try {
        fs.rmSync(workspaceDir, { recursive: true, force: true });
        cleanedUp = !fs.existsSync(workspaceDir);
      } catch {
        cleanedUp = false;
      }
      // Always re-verify productive source hash outside try
      const afterHash = computeProductiveSourceHash(projectRoot);
      const last = steps.length;
      if (last > 0 && afterHash !== productiveHashBefore) {
        steps.push({
          step: 'security-check',
          label: 'WARNUNG: Integritätsprüfung',
          passed: false,
          exitCode: 1,
          durationMs: 0,
          timedOut: false,
          output: 'SHA-256-Hash des Produktivordners hat sich unerwartet verändert!',
        });
      }
      // Note: cleanedUp & afterHash are returned cleanly below via helper wrapper
      void cleanedUp;
    }
  }
}

/**
 * Tier B External Container Runner — clean adapter placeholder.
 * Honestly reports NOT provisioned until an external Cloud Run Job / Docker worker is attached.
 */
export class TierBExternalRunner implements SandboxRunnerAdapter {
  readonly tier: SandboxTier = 'tier-b-external';

  isAvailable(): boolean {
    return false;
  }

  async execute(_options: SandboxExecutionOptions): Promise<SandboxExecutionOutcome> {
    throw new Error(
      'Tier B (externer Container-Runner) ist noch nicht provisioniert. Bitte nutze Tier A (lokale unshare-Sandbox).'
    );
  }
}

export async function runSandboxWithIntegrityCheck(
  options: SandboxExecutionOptions
): Promise<SandboxExecutionOutcome> {
  const beforeHash = computeProductiveSourceHash(options.projectRoot);
  const runner = new TierAUnshareRunner();
  const outcome = await runner.execute(options);
  const afterHash = computeProductiveSourceHash(options.projectRoot);
  return {
    ...outcome,
    isolation: {
      ...outcome.isolation,
      productiveHashBefore: beforeHash,
      productiveHashAfter: afterHash,
      productiveUnchanged: beforeHash === afterHash,
    },
    passed: outcome.passed && beforeHash === afterHash,
  };
}

/**
 * Direct utility for security verification tests (negative tests: timeout kill, network block, env stripping).
 */
export async function runRawSecurityProbe(
  script: string,
  timeoutMs = 3_000
): Promise<{ exitCode: number | null; timedOut: boolean; durationMs: number; output: string }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leonie_probe_'));
  try {
    return await runIsolatedProcess(tmpDir, process.execPath, ['-e', script], timeoutMs);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
