import { useState, useMemo } from 'react';
import type { KnowledgeEntry } from '../types/brain';
import type { BrainMetaState } from '../services/brain/learningEngine';
import {
  analyzeKnowledgeGaps,
  type IdentifiedKnowledgeGap,
  type GapAnalysisReport,
} from '../services/brain/autonomousGapDetector';
import type { AutonomousCycleResult } from '../services/brain/autonomousLearningCycle';
import {
  Sparkles,
  Play,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Brain,
  ShieldCheck,
  ChevronRight,
  Loader2,
} from 'lucide-react';

interface AutonomousLearningSectionProps {
  knowledge: KnowledgeEntry[];
  brainMeta: BrainMetaState;
  onExecuteCycle: (gap: IdentifiedKnowledgeGap) => Promise<AutonomousCycleResult | null>;
  isOnline: boolean;
  onToast: (msg: string) => void;
}

export function AutonomousLearningSection({
  knowledge,
  brainMeta,
  onExecuteCycle,
  isOnline,
  onToast,
}: AutonomousLearningSectionProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [lastCycleResult, setLastCycleResult] = useState<AutonomousCycleResult | null>(null);

  // Compute live gap report based on real knowledge and brainMeta data
  const gapReport: GapAnalysisReport = useMemo(() => {
    return analyzeKnowledgeGaps(knowledge, brainMeta);
  }, [knowledge, brainMeta]);

  const handleRunAutonomousStep = async (targetGap?: IdentifiedKnowledgeGap) => {
    const gapToRun = targetGap || gapReport.selectedGoal;
    if (!gapToRun) {
      onToast('Keine dringenden Wissenslücken identifiziert.');
      return;
    }
    setIsRunning(true);
    try {
      const res = await onExecuteCycle(gapToRun);
      if (res) {
        setLastCycleResult(res);
        onToast(res.summaryDe);
      }
    } catch (err) {
      onToast('Fehler beim Ausführen des autonomen Lernschritts.');
    } finally {
      setIsRunning(false);
    }
  };

  const getCategoryBadge = (cat: IdentifiedKnowledgeGap['category']) => {
    switch (cat) {
      case 'decay':
        return <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/25"><Flame className="h-3 w-3" /> Verfall / Decay</span>;
      case 'mistake':
        return <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium bg-rose-500/15 text-rose-300 border border-rose-500/25"><AlertTriangle className="h-3 w-3" /> Korrektur nötig</span>;
      case 'persistent-gap':
        return <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium bg-purple-500/15 text-purple-300 border border-purple-500/25"><RotateCcw className="h-3 w-3" /> Hartnäckige Lücke</span>;
      case 'domain-deficit':
        return <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/25"><Brain className="h-3 w-3" /> Fachbereichs-Defizit</span>;
      default:
        return <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium bg-blue-500/15 text-blue-300 border border-blue-500/25"><ShieldCheck className="h-3 w-3" /> Unverifiziert</span>;
    }
  };

  return (
    <section className="rounded-2xl border border-cyan-500/25 bg-[#12151A] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-cyan-400" />
              Autonome Kognition & Selbstevaluation (Modul 4.1)
            </h2>
            <span className="rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 px-2 py-0.5 text-[10.5px] font-medium">
              Aktiv
            </span>
          </div>
          <p className="text-[12.5px] text-[#8E95A2] max-w-2xl">
            Leonie analysiert eigenständig ihre Wissensbasis, wählt das dringlichste Thema nach mathematischem Dringlichkeits-Score aus, führt den Lernschritt durch und aktualisiert ihren Kompetenzstand anhand von Transferaufgaben.
          </p>
        </div>

        {gapReport.selectedGoal && (
          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleRunAutonomousStep()}
            className="flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/20 hover:bg-cyan-500/30 px-3.5 py-2 text-[12.5px] font-medium text-cyan-200 transition-all cursor-pointer disabled:opacity-50"
          >
            {isRunning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Lernschritt läuft …
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                Selbstgesteuerten Lernzyklus starten
              </>
            )}
          </button>
        )}
      </div>

      {/* Selected Goal & Justification */}
      {!gapReport.hasSufficientData ? (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3.5 space-y-1.5 text-[12.5px] text-amber-200">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 text-amber-300" />
            Keine ausreichenden Daten für mathematische Wissenslücken-Analyse
          </div>
          <div className="text-[12px] text-[#C8CCD4]">
            {gapReport.statusReasonDe}
          </div>
          <div className="text-[11px] text-[#8E95A2] pt-0.5">
            Tatsächlicher Datenbank-Status: {gapReport.totalEntriesAnalyzed} Einträge · {gapReport.totalMistakesFound} dokumentierte Fehler · {gapReport.totalDueReviewsFound} fällige Reviews (Decay &gt; 45%)
          </div>
        </div>
      ) : gapReport.selectedGoal ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#171A21] p-3.5 space-y-2 text-[12.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] font-semibold text-cyan-400 uppercase tracking-wider">
                Aktuelles Lernziel:
              </span>
              <span className="font-medium text-[#F0ECE6]">
                [{gapReport.selectedGoal.domain}] {gapReport.selectedGoal.topic}
              </span>
              {getCategoryBadge(gapReport.selectedGoal.category)}
            </div>
            <span className="text-[11.5px] text-amber-300 font-mono">
              Dringlichkeits-Score: {gapReport.selectedGoal.urgencyScore}/100
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8E95A2] font-mono">
            <span>
              {gapReport.selectedGoal.existingEntryId ? (
                <>Echte ID: <strong className="text-[#C8CCD4]">{gapReport.selectedGoal.existingEntryId}</strong></>
              ) : gapReport.selectedGoal.sourceTaskId ? (
                <>Task-ID: <strong className="text-[#C8CCD4]">{gapReport.selectedGoal.sourceTaskId}</strong> (kein Wissenseintrag)</>
              ) : (
                <>Echte ID: <strong className="text-[#C8CCD4]">Neu (noch nicht recherchiert)</strong></>
              )}
            </span>
            <span>·</span>
            <span>Berechnung: <strong className="text-[#C8CCD4]">{gapReport.selectedGoal.formulaBreakdownDe}</strong></span>
          </div>
          <div className="rounded-lg bg-black/25 p-2.5 text-[#C8CCD4] leading-relaxed border border-white/[0.04]">
            <span className="font-medium text-cyan-200">Begründung: </span>
            {gapReport.justificationDe}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-3 text-[12.5px] text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          Alle Wissensgebiete sind aktuell, geprüft und ausgewogen. Keine akuten Lücken gefunden.
        </div>
      )}

      {/* Top 3 Identified Gaps */}
      {gapReport.hasSufficientData && gapReport.topGaps.length > 0 && (
        <div className="space-y-2">
          <div className="text-[12px] font-medium text-[#9A9FA9]">
            Identifizierte Wissenslücken (nach berechneter Dringlichkeit priorisiert):
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {gapReport.topGaps.map((gap, index) => (
              <div
                key={gap.id}
                className="rounded-xl border border-white/[0.06] bg-[#15181F] p-3 space-y-2 text-[12px] flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-cyan-300">#{index + 1} {gap.domain}</span>
                    <span className="font-mono text-amber-400 text-[11px]">{gap.urgencyScore} Pkt.</span>
                  </div>
                  <div className="font-medium text-[#F0ECE6] line-clamp-1">{gap.topic}</div>
                  <div className="text-[10.5px] font-mono text-[#7E8592] truncate">
                    {gap.existingEntryId
                      ? `ID: ${gap.existingEntryId}`
                      : gap.sourceTaskId
                        ? `Task-ID: ${gap.sourceTaskId} (kein Eintrag)`
                        : 'Kein Wissenseintrag'}
                  </div>
                  <div className="text-[11px] text-[#8E95A2] leading-snug">{gap.reasonDe}</div>
                  <div className="text-[10px] font-mono text-cyan-400/80 bg-black/30 rounded px-1.5 py-0.5">
                    {gap.formulaBreakdownDe}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-white/[0.05]">
                  {getCategoryBadge(gap.category)}
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => void handleRunAutonomousStep(gap)}
                    className="inline-flex items-center gap-0.5 text-[11px] text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
                  >
                    Lernen <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Last Cycle Result Card */}
      {lastCycleResult && (
        <div className="rounded-xl border border-white/[0.08] bg-[#161A22] p-3.5 space-y-2.5 text-[12.5px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4" />
              Ergebnis des letzten autonomen Lernzyklus
            </span>
            <span className="text-[11.5px] text-[#8E95A2]">
              Transfer-Score:{' '}
              <strong className="text-[#F0ECE6]">
                {lastCycleResult.transferScore !== null ? `${lastCycleResult.transferScore}%` : '—'}
              </strong>
            </span>
          </div>
          {lastCycleResult.taskPrompt && (
            <div className="text-[#C8CCD4]">
              <strong>Aufgabe{lastCycleResult.modeUsed ? ` (${lastCycleResult.modeUsed})` : ''}:</strong> {lastCycleResult.taskPrompt}
            </div>
          )}
          {lastCycleResult.crossDomainNoteDe && (
            <div className="text-[11.5px] text-violet-300/90">
              <strong>Vernetzter Zusammenhang:</strong> {lastCycleResult.crossDomainNoteDe}
            </div>
          )}
          {lastCycleResult.solutionAttempt && (
            <div className="text-[#9A9FA9] text-[11.5px] italic">
              <strong>Antwort/Transfer:</strong> {lastCycleResult.solutionAttempt}
            </div>
          )}
          {lastCycleResult.mistakeDetected && (
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-2 text-rose-200 text-[11.5px]">
              <strong>Fehler erkannt:</strong> {lastCycleResult.mistakeDetected}
              <br />
              <strong>Korrekturmaßnahme:</strong> {lastCycleResult.correctionLesson}
            </div>
          )}
          <div className="flex items-center justify-between pt-1 text-[11.5px] text-[#8E95A2]">
            <span>
              Kompetenz-Entwicklung:{' '}
              <span className="text-amber-300">{lastCycleResult.competenceLevelBefore}</span> →{' '}
              <span className="text-emerald-300 font-semibold">{lastCycleResult.competenceLevelAfter}</span>
            </span>
            <span className="text-[#F0ECE6]">{lastCycleResult.summaryDe}</span>
          </div>
        </div>
      )}
    </section>
  );
}
