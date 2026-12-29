import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CodebaseAnalysisReport,
  SandboxAccessLevel,
  SandboxModuleNode,
  SandboxRunnerCapabilities,
  SandboxStaticFinding,
} from '../src/types/sandbox.ts';
import { SANDBOX_PATCH_ALLOWLIST_FILES } from '../src/types/sandbox.ts';

export const ANALYZER_EXCLUDED_PATTERNS = [
  '.env*',
  '.backups/**',
  'node_modules/**',
  'dist/**',
  '.git/**',
  '*.key / *.pem / *.json secrets',
  'dotfiles',
];

const ALLOWLIST_SET = new Set(SANDBOX_PATCH_ALLOWLIST_FILES);

const READABLE_ROOT_FILES = [
  'server.ts',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'index.html',
];

const ALLOWED_EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.json', '.html']);

function normalizePosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

export function isStrictlyInsideBase(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget === resolvedBase) return true;
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

export function isSecretOrExcludedName(relPosix: string): boolean {
  const segments = relPosix.split('/');
  for (const seg of segments) {
    if (!seg) continue;
    if (seg === 'node_modules' || seg === 'dist' || seg === '.backups' || seg === '.git') {
      return true;
    }
    if (seg.startsWith('.env')) return true;
    if (seg.startsWith('.') && seg !== '.') return true;
    if (/\.(pem|key|p12|pfx|crt)$/i.test(seg)) return true;
  }
  return false;
}

export function classifyAccessLevel(relPosix: string): SandboxAccessLevel {
  if (ALLOWLIST_SET.has(relPosix)) return 'allowlisted-brain';
  if (
    relPosix.includes('safetyGuard') ||
    relPosix.includes('knowledgeStore') ||
    relPosix.includes('storage.ts') ||
    relPosix.includes('Personality') ||
    relPosix.includes('Voice') ||
    relPosix.includes('Memory') ||
    relPosix.includes('Chat') ||
    relPosix.includes('Offline') ||
    relPosix.startsWith('sandbox/') ||
    relPosix === 'server.ts' ||
    relPosix === 'package.json'
  ) {
    return 'core-guarded';
  }
  return 'read-only-app';
}

function inferResponsibility(relPosix: string): string {
  if (relPosix === 'src/services/brain/autonomousPlanner.ts') return 'Lernaufgaben-Priorisierung, Duplikatschutz & API-Tagesbudget.';
  if (relPosix === 'src/services/brain/benchmarkSuite.ts') return 'Lokale Benchmark-Suite, Code-Manifest & Impact-Bewertung.';
  if (relPosix === 'src/services/brain/evolutionLab.ts') return 'Fähigkeitsanalyse & Änderungsvorschläge (Read-Only-Metadaten).';
  if (relPosix === 'src/services/brain/goalPlanner.ts') return 'Eigenständige Lernziele & Nutzen-/Dringlichkeits-Scoring.';
  if (relPosix === 'src/services/brain/knowledgeGraph.ts') return 'Typisierte Cross-Domain-Relationen & Erklärpfade (BFS).';
  if (relPosix === 'src/services/brain/knowledgeStore.ts') return 'Wissensspeicher, Wahrheits-Gate & Revisionshistorie (geschützt).';
  if (relPosix === 'src/services/brain/learningEngine.ts') return 'Lücken-Erkennung, Lernaufrufe, Quiz & Metadaten-Speicher.';
  if (relPosix === 'src/services/brain/reasoningEngine.ts') return 'Fachgebietserkennung, Ursache-Wirkung & Widerspruchsanalyse.';
  if (relPosix === 'src/services/brain/safetyGuard.ts') return 'Schnappschüsse, Rollback & 22+ Selbsttests (strikt geschützt).';
  if (relPosix === 'src/services/brain/seedKnowledge.ts') return 'Verifiziertes Basiswissen über alle 7+ Kern-Fachgebiete.';
  if (relPosix === 'src/services/brain/verificationEngine.ts') return 'Transferaufgaben, Widerspruchsprüfung & Selbstkritik-Client.';
  if (relPosix === 'src/services/brain/sandboxClient.ts') return 'Client-Schnittstelle & Persistenz für Sandbox-Läufe (geschützt).';
  if (relPosix.startsWith('src/components/')) return 'React-Oberflächenkomponente (nur lesbar in 3.5).';
  if (relPosix.startsWith('src/types/')) return 'TypeScript-Datenmodelle und Schnittstellenverträge.';
  if (relPosix.startsWith('src/utils/')) return 'Hilfsfunktionen & Backup-/Speicherverwaltung (geschützt).';
  if (relPosix.startsWith('src/services/')) return 'App-Dienst / API-Client (nur lesbar in 3.5).';
  if (relPosix === 'server.ts') return 'Express-API-Server & KI-Proxy-Endpunkte (strikt geschützt).';
  if (relPosix.startsWith('sandbox/')) return 'Isolierte Sandbox- & Analyse-Engine (strikt geschützt).';
  return 'Projektkonfiguration / Einstiegspunkt.';
}

export function listReadableSourceFiles(projectRoot: string): string[] {
  const realRoot = fs.realpathSync(projectRoot);
  const results: string[] = [];

  const walk = (absDir: string) => {
    if (!fs.existsSync(absDir)) return;
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.backups') continue;
      const absChild = path.join(absDir, ent.name);
      const relPosix = normalizePosix(path.relative(realRoot, absChild));
      if (isSecretOrExcludedName(relPosix)) continue;
      let realChild: string;
      try {
        realChild = fs.realpathSync(absChild);
      } catch {
        continue;
      }
      if (!isStrictlyInsideBase(realRoot, realChild)) continue;
      if (ent.isDirectory()) {
        walk(realChild);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name);
        if (ALLOWED_EXTENSIONS.has(ext)) {
          results.push(relPosix);
        }
      }
    }
  };

  walk(path.join(realRoot, 'src'));
  for (const rf of READABLE_ROOT_FILES) {
    const abs = path.join(realRoot, rf);
    if (fs.existsSync(abs)) {
      const real = fs.realpathSync(abs);
      if (isStrictlyInsideBase(realRoot, real) && fs.statSync(real).isFile()) {
        results.push(rf);
      }
    }
  }
  return Array.from(new Set(results)).sort();
}

export function readAllowlistedFile(projectRoot: string, relPosix: string): string | null {
  if (!relPosix || isSecretOrExcludedName(relPosix)) return null;
  if (relPosix.includes('..') || path.isAbsolute(relPosix)) return null;
  const realRoot = fs.realpathSync(projectRoot);
  const absCandidate = path.resolve(realRoot, relPosix);
  if (!isStrictlyInsideBase(realRoot, absCandidate)) return null;
  if (!fs.existsSync(absCandidate)) return null;
  const realCandidate = fs.realpathSync(absCandidate);
  if (!isStrictlyInsideBase(realRoot, realCandidate)) return null;
  const stat = fs.statSync(realCandidate);
  if (!stat.isFile() || stat.size > 512_000) return null;
  return fs.readFileSync(realCandidate, 'utf8');
}

export function computeProductiveSourceHash(projectRoot: string): string {
  const files = listReadableSourceFiles(projectRoot);
  const hasher = crypto.createHash('sha256');
  for (const rel of files) {
    const content = readAllowlistedFile(projectRoot, rel);
    if (content === null) continue;
    hasher.update(rel);
    hasher.update('\0');
    hasher.update(content);
    hasher.update('\0');
  }
  return hasher.digest('hex');
}

function parseImports(content: string, fromFile: string, knownFiles: Set<string>): string[] {
  const imports = new Set<string>();
  const rx = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(content)) !== null) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const baseDir = path.posix.dirname(fromFile);
    const joined = path.posix.normalize(path.posix.join(baseDir, spec));
    const candidates = [
      joined,
      `${joined}.ts`,
      `${joined}.tsx`,
      `${joined}/index.ts`,
      `${joined}/index.tsx`,
    ];
    const resolved = candidates.find((c) => knownFiles.has(c));
    if (resolved) imports.add(resolved);
  }
  return Array.from(imports).sort();
}

function parseExports(content: string): string[] {
  const out = new Set<string>();
  const rx = /export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(content)) !== null) {
    out.add(m[1]);
  }
  return Array.from(out).slice(0, 24);
}

function detectCircularDependencies(modules: SandboxModuleNode[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const mod of modules) adj.set(mod.path, mod.imports);

  const visited = new Set<string>();
  const inStack = new Set<string>();
  const cycles: string[][] = [];
  const seenKey = new Set<string>();

  const dfs = (node: string, stack: string[]) => {
    visited.add(node);
    inStack.add(node);
    stack.push(node);

    for (const next of adj.get(node) || []) {
      if (!visited.has(next)) {
        dfs(next, stack);
      } else if (inStack.has(next)) {
        const idx = stack.indexOf(next);
        if (idx >= 0) {
          const cycle = [...stack.slice(idx), next];
          const key = [...cycle].slice(0, -1).sort().join('|');
          if (!seenKey.has(key) && cycles.length < 12) {
            seenKey.add(key);
            cycles.push(cycle);
          }
        }
      }
    }

    stack.pop();
    inStack.delete(node);
  };

  for (const mod of modules) {
    if (!visited.has(mod.path)) dfs(mod.path, []);
  }
  return cycles;
}

function collectStaticFindings(
  modules: SandboxModuleNode[],
  contents: Map<string, string>,
  cycles: string[][]
): SandboxStaticFinding[] {
  const findings: SandboxStaticFinding[] = [];
  let seq = 1;
  const nextId = () => `find_${seq++}`;

  for (const cycle of cycles) {
    findings.push({
      id: nextId(),
      filePath: cycle[0],
      severity: 'warning',
      category: 'circular-dependency',
      message: `Zyklische Abhängigkeit erkannt: ${cycle.join(' → ')}`,
      suggestion: 'Gemeinsame Typen oder Hilfsfunktionen in ein eigenständiges Basismodul auslagern.',
    });
  }

  for (const mod of modules) {
    const content = contents.get(mod.path) || '';
    const lines = content.split('\n');

    if (mod.path.endsWith('.ts') || mod.path.endsWith('.tsx')) {
      if (mod.lines > 750 && mod.accessLevel !== 'core-guarded') {
        findings.push({
          id: nextId(),
          filePath: mod.path,
          severity: 'info',
          category: 'large-file',
          message: `Großes Modul (${mod.lines} Zeilen).`,
          suggestion: 'Bei künftigen Änderungen schrittweise in kleinere, testbare Module aufteilen.',
        });
      }

      if (mod.accessLevel === 'allowlisted-brain') {
        const coreImports = mod.imports.filter(
          (imp) => imp.includes('Personality') || imp.includes('Voice') || imp.includes('Memory')
        );
        if (coreImports.length > 0) {
          findings.push({
            id: nextId(),
            filePath: mod.path,
            severity: 'risk',
            category: 'core-coupling',
            message: `Brain-Modul importiert geschützten Kernbereich: ${coreImports.join(', ')}`,
            suggestion: 'Abhängigkeit entkoppeln, damit Kernfunktionen unabhängig bleiben.',
          });
        }

        // Check for empty catch blocks
        lines.forEach((line, idx) => {
          if (/TODO|FIXME|HACK/.test(line)) {
            findings.push({
              id: nextId(),
              filePath: mod.path,
              line: idx + 1,
              severity: 'info',
              category: 'todo-marker',
              message: `Offene Markierung gefunden: ${line.trim().slice(0, 90)}`,
              suggestion: 'Offene Aufgabe prüfen und in einem Sandbox-Vorschlag sauber abschließen.',
            });
          }
          if (/\bcatch\s*(\([^)]*\))?\s*\{\s*\}/.test(line)) {
            findings.push({
              id: nextId(),
              filePath: mod.path,
              line: idx + 1,
              severity: 'warning',
              category: 'error-handling',
              message: 'Leerer catch-Block ohne Fehlerbehandlung oder Hinweis.',
              suggestion: 'Fehler zumindest typisiert auswerten oder einen sicheren Fallback dokumentieren.',
            });
          }
          if (/\beval\s*\(|new\s+Function\s*\(/.test(line)) {
            findings.push({
              id: nextId(),
              filePath: mod.path,
              line: idx + 1,
              severity: 'risk',
              category: 'unsafe-pattern',
              message: 'Dynamische Codeausführung (eval/Function) erkannt.',
              suggestion: 'Durch statische, typsichere Logik ersetzen.',
            });
          }
        });
      }
    }
  }

  return findings.slice(0, 40);
}

export function analyzeCodebase(
  projectRoot: string,
  runnerCapabilities: SandboxRunnerCapabilities
): CodebaseAnalysisReport {
  const files = listReadableSourceFiles(projectRoot);
  const fileSet = new Set(files);
  const contents = new Map<string, string>();
  const modules: SandboxModuleNode[] = [];

  let totalLines = 0;
  let allowlistedCount = 0;
  let coreGuardedCount = 0;
  const baselineHasher = crypto.createHash('sha256');

  for (const rel of files) {
    const content = readAllowlistedFile(projectRoot, rel);
    if (content === null) continue;
    contents.set(rel, content);
    const lines = content.split('\n').length;
    totalLines += lines;
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    const accessLevel = classifyAccessLevel(rel);
    if (accessLevel === 'allowlisted-brain') allowlistedCount++;
    if (accessLevel === 'core-guarded') coreGuardedCount++;

    baselineHasher.update(rel);
    baselineHasher.update('\0');
    baselineHasher.update(content);
    baselineHasher.update('\0');

    modules.push({
      path: rel,
      lines,
      bytes: Buffer.byteLength(content, 'utf8'),
      sha256,
      accessLevel,
      imports: rel.endsWith('.ts') || rel.endsWith('.tsx') ? parseImports(content, rel, fileSet) : [],
      exports: rel.endsWith('.ts') || rel.endsWith('.tsx') ? parseExports(content) : [],
      responsibility: inferResponsibility(rel),
    });
  }

  const circularDependencies = detectCircularDependencies(modules);
  const findings = collectStaticFindings(modules, contents, circularDependencies);

  return {
    id: `analysis_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    generatedAt: new Date().toISOString(),
    baselineHash: baselineHasher.digest('hex'),
    totalFiles: modules.length,
    totalLines,
    allowlistedCount,
    coreGuardedCount,
    excludedPatterns: ANALYZER_EXCLUDED_PATTERNS,
    modules,
    circularDependencies,
    findings,
    runnerCapabilities,
  };
}
