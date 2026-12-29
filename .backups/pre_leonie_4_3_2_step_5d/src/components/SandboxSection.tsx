import { useState } from 'react';
import type {
  CodebaseAnalysisReport,
  SandboxChangeProposal,
  SandboxRunReport,
  SandboxRunnerCapabilities,
  SandboxStateSnapshot,
} from '../types/sandbox';
import {
  SANDBOX_CORE_GUARDED_NOTE,
  SANDBOX_PATCH_ALLOWLIST_FILES,
} from '../types/sandbox';
import { exportProposalPatchFile } from '../services/brain/sandboxClient';

interface SandboxSectionProps {
  sandboxState: SandboxStateSnapshot;
  isOnline: boolean;
  budgetRemaining: number;
  budgetLimit: number;
  onRefreshCapabilities: () => Promise<SandboxRunnerCapabilities | null>;
  onAnalyzeCodebase: () => Promise<CodebaseAnalysisReport | null>;
  onProposeChange: (targetFile: string, goal: string) => Promise<SandboxChangeProposal | null>;
  onRunProposal: (
    proposal: SandboxChangeProposal,
    autoRepair: boolean,
    maxRepairAttempts: number
  ) => Promise<SandboxRunReport | null>;
  onDeleteProposal: (proposalId: string) => void;
  onMarkProposalExported: (proposalId: string) => void;
}

function formatDateDe(iso: string): string {
  try {
    return new Date(iso).toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function DiffViewer({ diff }: { diff: string }) {
  if (!diff.trim()) {
    return <div className="text-[12px] text-[#8E95A2]">Kein Diff verfügbar.</div>;
  }
  const lines = diff.split('\n');
  return (
    <pre className="max-h-64 overflow-auto rounded-xl border border-white/[0.08] bg-[#0B0D11] p-3 text-[11.5px] leading-relaxed font-mono whitespace-pre">
      {lines.map((line, i) => {
        const cls = line.startsWith('+') && !line.startsWith('+++')
          ? 'text-emerald-300'
          : line.startsWith('-') && !line.startsWith('---')
            ? 'text-rose-300'
            : line.startsWith('@@')
              ? 'text-sky-300'
              : 'text-[#9A9FA9]';
        return (
          <div key={i} className={cls}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

export function SandboxSection({
  sandboxState,
  isOnline,
  budgetRemaining,
  budgetLimit,
  onRefreshCapabilities,
  onAnalyzeCodebase,
  onProposeChange,
  onRunProposal,
  onDeleteProposal,
  onMarkProposalExported,
}: SandboxSectionProps) {
  const [analyzing, setAnalyzing] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [targetFile, setTargetFile] = useState<string>(SANDBOX_PATCH_ALLOWLIST_FILES[3] || SANDBOX_PATCH_ALLOWLIST_FILES[0]);
  const [goal, setGoal] = useState('');
  const [autoRepair, setAutoRepair] = useState(true);
  const [showAllFindings, setShowAllFindings] = useState(false);

  const caps = sandboxState.capabilities;
  const analysis = sandboxState.lastAnalysis;
  const proposals = sandboxState.proposals;
  const runs = sandboxState.runs;

  const handleDownloadPatch = (proposal: SandboxChangeProposal) => {
    const latestRun = runs.find((r) => r.proposalId === proposal.id) ?? null;
    const json = exportProposalPatchFile(proposal, latestRun);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leonie-sandbox-patch-${proposal.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onMarkProposalExported(proposal.id);
  };

  return (
    <section className="rounded-2xl border border-[#B92531]/22 bg-[#0B0D12] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-[15px] font-semibold text-[#F2EFEA]">
            Self-Development & Sandbox (Stufe 3.5 · Produktivcode schreibgeschützt)
          </h2>
          <p className="text-[12.5px] text-[#8E95A2] max-w-2xl">
            Analysiert eine lesbare Kopie des eigenen Quellcodes, entwirft gezielte Patches für
            freigegebene Brain-Module und testet sie in einer isolierten Arbeitskopie ohne Netzwerk
            und ohne API-Keys. Keine automatische Übernahme in den Produktivcode.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={analyzing}
            onClick={() => {
              setAnalyzing(true);
              void Promise.all([onRefreshCapabilities(), onAnalyzeCodebase()]).finally(() =>
                setAnalyzing(false)
              );
            }}
            className="min-h-[40px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-50 px-4 text-[12.5px] font-medium text-[#FAF6F6] whitespace-nowrap cursor-pointer transition-colors"
          >
            {analyzing ? 'Analysiere …' : 'Quellcode analysieren'}
          </button>
        </div>
      </div>

      {/* Honest Two-Tier Runner Status */}
      <div className="grid gap-2.5 sm:grid-cols-2 text-[12px]">
        <div className="rounded-xl border border-white/[0.07] bg-[#07080B] p-3 space-y-1">
          <div className="font-medium text-emerald-300">
            {caps?.tierA.available ? 'Tier A aktiv (lokale unshare-Sandbox)' : 'Tier A (Status per Analyse prüfen)'}
          </div>
          <div className="text-[#9A9FA9]">
            {caps?.tierA.kernelNote ||
              'Frische /tmp-Arbeitskopie, blockiertes Netzwerk (unshare --net), PID-Isolation und bereinigte Umgebung ohne Secrets.'}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.07] bg-[#07080B] p-3 space-y-1">
          <div className="font-medium text-amber-200">
            Tier B nicht provisioniert (externer Container-Runner)
          </div>
          <div className="text-[#9A9FA9]">
            Fehlende Infrastruktur: separater Cloud Run Job / Docker-Host, persistentes Git-Repo + CI/CD für dauerhafte Produktiv-Rollouts.
          </div>
        </div>
      </div>

      {/* Analysis Summary */}
      {analysis && (
        <div className="rounded-xl border border-white/[0.07] bg-[#07080B] p-3.5 space-y-3 text-[12.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#F2EFEA]">
              Letzte Codeanalyse ({analysis.totalFiles} Dateien · {analysis.totalLines.toLocaleString('de-DE')} Zeilen)
            </span>
            <span className="text-[11px] text-[#8E95A2]">
              {formatDateDe(analysis.generatedAt)} · SHA-256: {analysis.baselineHash.slice(0, 12)}…
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
            <div className="rounded-lg bg-[#0B0D12] px-3 py-2">
              <div className="text-[#8E95A2]">Freigegebene Brain-Module</div>
              <div className="text-[#F2EFEA] font-semibold">{analysis.allowlistedCount}</div>
            </div>
            <div className="rounded-lg bg-[#0B0D12] px-3 py-2">
              <div className="text-[#8E95A2]">Geschützte Kern-Dateien</div>
              <div className="text-[#F2EFEA] font-semibold">{analysis.coreGuardedCount}</div>
            </div>
            <div className="rounded-lg bg-[#0B0D12] px-3 py-2">
              <div className="text-[#8E95A2]">Zyklische Importe</div>
              <div className={analysis.circularDependencies.length > 0 ? 'text-amber-300 font-semibold' : 'text-emerald-300 font-semibold'}>
                {analysis.circularDependencies.length}
              </div>
            </div>
            <div className="rounded-lg bg-[#0B0D12] px-3 py-2">
              <div className="text-[#8E95A2]">Hinweise / Befunde</div>
              <div className="text-[#F2EFEA] font-semibold">{analysis.findings.length}</div>
            </div>
          </div>

          {analysis.findings.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-[#D2CEC8]">Gefundene Hinweise</span>
                {analysis.findings.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllFindings((v) => !v)}
                    className="text-[11.5px] text-[#E58E96] hover:underline cursor-pointer"
                  >
                    {showAllFindings ? 'Weniger zeigen' : `Alle ${analysis.findings.length} zeigen`}
                  </button>
                )}
              </div>
              {(showAllFindings ? analysis.findings : analysis.findings.slice(0, 4)).map((f) => (
                <div key={f.id} className="rounded-lg border border-white/[0.05] bg-[#0B0D12] px-3 py-2 text-[11.5px]">
                  <span className={f.severity === 'risk' ? 'text-rose-300 font-medium' : f.severity === 'warning' ? 'text-amber-300 font-medium' : 'text-[#9A9FA9]'}>
                    [{f.severity}]
                  </span>{' '}
                  <span className="text-[#D2CEC8]">{f.filePath}{f.line ? `:${f.line}` : ''}</span> —{' '}
                  <span className="text-[#9A9FA9]">{f.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Proposal Builder */}
      <div className="rounded-xl border border-white/[0.07] bg-[#07080B] p-3.5 space-y-2.5">
        <div className="text-[13.5px] font-medium text-[#F2EFEA]">
          Verbesserungsvorschlag für die Sandbox erstellen
        </div>
        <div className="text-[11.5px] text-[#8E95A2]">{SANDBOX_CORE_GUARDED_NOTE}</div>
        <div className="grid gap-2 sm:grid-cols-3">
          <select
            aria-label="Zielmodul für Sandbox auswählen"
            value={targetFile}
            onChange={(e) => setTargetFile(e.target.value)}
            className="rounded-xl border border-white/[0.09] bg-[#0B0D12] px-3 py-2 text-[12.5px] text-[#F2EFEA]"
          >
            {SANDBOX_PATCH_ALLOWLIST_FILES.map((f) => (
              <option key={f} value={f}>
                {f.replace('src/services/brain/', '')}
              </option>
            ))}
          </select>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Kurzes Verbesserungsziel (z. B. Lesbarkeit, Grenzfall-Check) …"
            className="sm:col-span-2 rounded-xl border border-white/[0.09] bg-[#0B0D12] px-3.5 py-2 text-[12.5px] text-[#F2EFEA]"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[12px] text-[#9A9FA9] cursor-pointer">
            <input
              type="checkbox"
              checked={autoRepair}
              onChange={(e) => setAutoRepair(e.target.checked)}
              className="accent-[#B92531]"
            />
            Begrenzte Auto-Korrektur bei Fehlern (max. 2 Versuche)
          </label>
          <button
            type="button"
            disabled={!isOnline || proposing || goal.trim().length < 6 || budgetRemaining <= 0}
            onClick={() => {
              setProposing(true);
              void onProposeChange(targetFile, goal.trim())
                .then((res) => {
                  if (res) setGoal('');
                })
                .finally(() => setProposing(false));
            }}
            className="min-h-[38px] rounded-xl border border-[#B92531]/35 bg-[#A8202B]/18 hover:bg-[#A8202B]/28 disabled:opacity-50 px-4 text-[12.5px] text-[#F2AEB5] whitespace-nowrap cursor-pointer"
          >
            {proposing ? 'Entwerfe Patch …' : `Vorschlag erzeugen (Budget ${budgetLimit - budgetRemaining}/${budgetLimit})`}
          </button>
        </div>
      </div>

      {/* Proposals with Diff & Sandbox Trigger */}
      {proposals.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-[13px] font-medium text-[#F2EFEA]">
            Sandbox-Vorschläge ({proposals.length})
          </div>
          {proposals.map((p) => {
            const busy = runningId === p.id;
            return (
              <div key={p.id} className="rounded-xl border border-white/[0.07] bg-[#07080B] p-3.5 space-y-2.5 text-[12.5px]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-medium text-[#F2EFEA]">
                      {p.title}{' '}
                      <span className={p.validationOk ? 'text-[11px] text-emerald-300' : 'text-[11px] text-rose-300'}>
                        · {p.validationOk ? 'Validator OK' : 'Validierung fehlgeschlagen'}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[#8E95A2]">
                      {p.targetFile} · Risiko: {p.riskLevel} · {formatDateDe(p.createdAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busy || Boolean(runningId) || !p.validationOk}
                      onClick={() => {
                        setRunningId(p.id);
                        void onRunProposal(p, autoRepair, Math.min(2, Math.max(0, budgetRemaining))).finally(() =>
                          setRunningId(null)
                        );
                      }}
                      className="min-h-[34px] rounded-lg bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-50 px-3 text-[12px] font-medium text-[#FAF6F6] cursor-pointer transition-colors"
                    >
                      {busy ? 'Sandbox läuft …' : 'In Sandbox testen'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadPatch(p)}
                      className="min-h-[34px] rounded-lg border border-white/[0.12] bg-[#101218] hover:bg-[#181C26] px-3 text-[12px] text-[#D2CEC8] cursor-pointer"
                    >
                      Patch exportieren
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProposal(p.id)}
                      className="min-h-[32px] rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-[12px] text-rose-200 cursor-pointer"
                    >
                      Verwerfen
                    </button>
                  </div>
                </div>
                <div className="text-[#9A9FA9]">{p.rationale}</div>
                <div className="text-[11.5px] text-[#8E95A2]">
                  Nutzen: {p.expectedBenefit} · Auswirkung: {p.impactSummary}
                </div>
                {p.validationErrors.length > 0 && (
                  <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
                    {p.validationErrors.join(' | ')}
                  </div>
                )}
                {p.unifiedDiff && <DiffViewer diff={p.unifiedDiff} />}
              </div>
            );
          })}
        </div>
      )}

      {/* Sandbox Run Reports (Before/After Comparison) */}
      {runs.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-[13px] font-medium text-[#F2EFEA]">
            Vorher-Nachher-Prüfberichte ({runs.length})
          </div>
          {runs.slice(0, 5).map((r) => (
            <div key={r.id} className="rounded-xl border border-white/[0.07] bg-[#07080B] p-3.5 space-y-2.5 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-[#F2EFEA]">
                  {r.proposalTitle}{' '}
                  <span
                    className={
                      r.status === 'passed'
                        ? 'text-emerald-300'
                        : r.status === 'blocked'
                          ? 'text-amber-300'
                          : 'text-rose-300'
                    }
                  >
                    · {r.status === 'passed' ? 'Bestanden' : r.status === 'blocked' ? 'Blockiert' : r.status === 'timeout' ? 'Timeout' : 'Fehlgeschlagen'}
                  </span>
                </div>
                <span className="text-[11px] text-[#8E95A2]">
                  {formatDateDe(r.completedAt)} · {(r.totalDurationMs / 1000).toFixed(1)} s · {r.tier}
                </span>
              </div>
              <div className="text-[#9A9FA9]">{r.summary}</div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {r.steps.map((s, idx) => (
                  <div key={`${r.id}_${idx}`} className="rounded-lg bg-[#0B0D12] px-2.5 py-1.5 text-[11.5px]">
                    <span className={s.passed ? 'text-emerald-300' : 'text-rose-300'}>
                      {s.passed ? 'OK' : 'FAIL'}
                    </span>{' '}
                    <span className="text-[#D2CEC8]">{s.label}</span>{' '}
                    <span className="text-[#7E8592]">({s.durationMs} ms)</span>
                  </div>
                ))}
              </div>
              <div className="text-[11.5px] text-[#8E95A2]">
                Isolation: Netzwerk blockiert {r.isolation.networkBlocked ? '✓' : '✗'} · Secrets entfernt{' '}
                {r.isolation.secretsStripped ? '✓' : '✗'} · Produktiv-Hash unverändert{' '}
                {r.isolation.productiveUnchanged ? '✓' : '✗'} · Arbeitskopie aufgeräumt{' '}
                {r.isolation.cleanedUp ? '✓' : '✗'}
              </div>
              {r.repairAttempts.length > 0 && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11.5px] text-amber-100 space-y-1">
                  <div className="font-medium">Korrekturversuche ({r.repairAttempts.length}):</div>
                  {r.repairAttempts.map((a) => (
                    <div key={a.attempt}>
                      Versuch #{a.attempt}: {a.diagnosis} ({a.passed ? 'bestanden' : a.stoppedReason || 'fehlgeschlagen'})
                    </div>
                  ))}
                </div>
              )}
              <div className="text-[11px] text-[#7E8592]">{r.applyBlockedReason}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
