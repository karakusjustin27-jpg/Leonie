import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SandboxPatchHunk } from '../src/types/sandbox.ts';
import {
  SANDBOX_PATCH_ALLOWLIST_FILES,
  SANDBOX_PATCH_ALLOWLIST_PREFIX,
} from '../src/types/sandbox.ts';
import { isSecretOrExcludedName, readAllowlistedFile } from './codeAnalyzer.ts';

const ALLOWLIST_SET = new Set(SANDBOX_PATCH_ALLOWLIST_FILES);

const FORBIDDEN_PATCH_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  { rx: /\beval\s*\(/, reason: 'eval() ist in Sandbox-Patches verboten.' },
  { rx: /\bnew\s+Function\s*\(/, reason: 'new Function() ist in Sandbox-Patches verboten.' },
  { rx: /child_process/, reason: 'Import von child_process ist in Brain-Patches verboten.' },
  { rx: /node:fs|from\s+['"]fs['"]/, reason: 'Direkter Dateisystemzugriff ist in Brain-Patches verboten.' },
  { rx: /node:http|node:https|node:net/, reason: 'Direkter Netzwerkzugriff ist in Brain-Patches verboten.' },
  { rx: /process\.env/, reason: 'Zugriff auf process.env ist in Brain-Patches verboten.' },
  { rx: /dangerouslySetInnerHTML/, reason: 'dangerouslySetInnerHTML ist verboten.' },
  { rx: /\.innerHTML\s*=|\.outerHTML\s*=/, reason: 'Direkte HTML-Injektion ist verboten.' },
  { rx: /document\.cookie/, reason: 'Zugriff auf document.cookie ist verboten.' },
  { rx: /window\.open\s*\(/, reason: 'window.open() ist verboten.' },
  { rx: /GEMINI_API_KEY|AIza[0-9A-Za-z_-]{10,}/, reason: 'Potenzielle Secret-/API-Key-Referenz blockiert.' },
];

export interface PatchValidationResult {
  ok: boolean;
  errors: string[];
  patchedContents: Map<string, string>;
  changedFiles: string[];
}

export function isAllowlistedPatchFile(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  if (filePath.includes('\\') || filePath.includes('..') || path.isAbsolute(filePath)) return false;
  if (isSecretOrExcludedName(filePath)) return false;
  if (!filePath.startsWith(SANDBOX_PATCH_ALLOWLIST_PREFIX)) return false;
  return ALLOWLIST_SET.has(filePath);
}

export function validatePatchHunks(
  projectRoot: string,
  hunks: SandboxPatchHunk[]
): PatchValidationResult {
  const errors: string[] = [];
  const patchedContents = new Map<string, string>();
  const changedFilesSet = new Set<string>();

  if (!Array.isArray(hunks) || hunks.length === 0) {
    return {
      ok: false,
      errors: ['Es wurden keine konkreten Änderungsblöcke (Hunks) übergeben.'],
      patchedContents,
      changedFiles: [],
    };
  }

  if (hunks.length > 10) {
    return {
      ok: false,
      errors: ['Maximal 10 Änderungsblöcke pro Sandbox-Vorschlag erlaubt.'],
      patchedContents,
      changedFiles: [],
    };
  }

  for (let i = 0; i < hunks.length; i++) {
    const h = hunks[i];
    const label = `Hunk #${i + 1}`;
    if (!h || typeof h.filePath !== 'string' || typeof h.search !== 'string' || typeof h.replace !== 'string') {
      errors.push(`${label}: Ungültige Struktur (filePath, search, replace erforderlich).`);
      continue;
    }

    const filePath = h.filePath.trim();
    if (!isAllowlistedPatchFile(filePath)) {
      errors.push(
        `${label}: Datei „${filePath}“ ist in Stufe 3.5 schreibgeschützt oder außerhalb der Brain-Positivliste.`
      );
      continue;
    }

    if (h.search.length === 0) {
      errors.push(`${label}: Suchblock darf nicht leer sein.`);
      continue;
    }

    if (h.search.length > 20_000 || h.replace.length > 25_000) {
      errors.push(`${label}: Block überschreitet die Sicherheitsgrenze.`);
      continue;
    }

    for (const rule of FORBIDDEN_PATCH_PATTERNS) {
      if (rule.rx.test(h.replace)) {
        errors.push(`${label}: ${rule.reason}`);
      }
    }

    let current = patchedContents.get(filePath);
    if (current === undefined) {
      const loaded = readAllowlistedFile(projectRoot, filePath);
      if (loaded === null) {
        errors.push(`${label}: Originaldatei „${filePath}“ konnte nicht sicher gelesen werden.`);
        continue;
      }
      current = loaded;
    }

    const firstIdx = current.indexOf(h.search);
    if (firstIdx === -1) {
      errors.push(`${label}: Suchblock wurde in „${filePath}“ nicht exakt gefunden.`);
      continue;
    }
    const secondIdx = current.indexOf(h.search, firstIdx + h.search.length);
    if (secondIdx !== -1) {
      errors.push(`${label}: Suchblock ist in „${filePath}“ nicht eindeutig (mehrfach gefunden).`);
      continue;
    }

    const updated = current.slice(0, firstIdx) + h.replace + current.slice(firstIdx + h.search.length);
    if (updated !== current) {
      patchedContents.set(filePath, updated);
      changedFilesSet.add(filePath);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    patchedContents,
    changedFiles: Array.from(changedFilesSet).sort(),
  };
}

/** Computes a real unified diff using git diff --no-index (shell: false, isolated temp files). */
export function generateUnifiedDiff(
  originals: Map<string, string>,
  patched: Map<string, string>
): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leonie_diff_'));
  const chunks: string[] = [];

  try {
    for (const [relPath, newText] of patched.entries()) {
      const oldText = originals.get(relPath) ?? '';
      if (oldText === newText) continue;

      const safeName = relPath.replace(/[^a-zA-Z0-9._-]/g, '_');
      const oldFile = path.join(tmpDir, `a_${safeName}`);
      const newFile = path.join(tmpDir, `b_${safeName}`);
      fs.writeFileSync(oldFile, oldText, 'utf8');
      fs.writeFileSync(newFile, newText, 'utf8');

      const res = spawnSync(
        'git',
        ['diff', '--no-index', '--unified=3', '--no-color', oldFile, newFile],
        {
          encoding: 'utf8',
          shell: false,
          timeout: 5_000,
          maxBuffer: 256 * 1024,
        }
      );

      let diffText = res.stdout || '';
      if (diffText) {
        diffText = diffText
          .replaceAll(`a${oldFile}`, `a/${relPath}`)
          .replaceAll(`b${newFile}`, `b/${relPath}`)
          .replaceAll(oldFile, relPath)
          .replaceAll(newFile, relPath);
        chunks.push(diffText.trimEnd());
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const combined = chunks.join('\n\n');
  return combined.length > 32_000 ? `${combined.slice(0, 32_000)}\n… (Diff gekürzt)` : combined;
}
