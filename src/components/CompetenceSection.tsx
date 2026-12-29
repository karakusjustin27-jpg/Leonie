import { useState } from 'react';
import { SCIENTIFIC_TIER_LABELS_DE, type KnowledgeEntry } from '../types/brain';
import {
  COMPETENCE_LEVEL_COLORS,
  COMPETENCE_LEVEL_LABELS_DE,
  EVIDENCE_CHANNEL_LABELS_DE,
  type CompetenceLevel,
  type PendingChatEvidence,
  type PendingEvidenceResolution,
} from '../types/competence';
import {
  computeDecayScore,
  ensureCompetenceRecord,
  suggestReviewCandidates,
} from '../services/brain/competenceEngine';
import {
  evaluatePendingAssignmentCompatibility,
  evaluatePendingCompetenceEligibility,
} from '../services/brain/chatEvidenceEngine';
import { classifyScientificTier } from '../services/brain/scientificSynthesis';
import {
  Award,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';

interface CompetenceSectionProps {
  knowledge: KnowledgeEntry[];
  pendingChatEvidences?: PendingChatEvidence[];
  pendingEvidenceResolutions?: PendingEvidenceResolution[];
  onAssignPendingEvidence?: (pendingId: string, targetEntryId: string) => void;
  onDismissPendingEvidence?: (pendingId: string) => void;
  onRestorePendingEvidence?: (resolutionId: string) => void;
  onSelectKnowledgeForReview?: (entry: KnowledgeEntry) => void;
  onToast: (msg: string) => void;
}

export function CompetenceSection({
  knowledge,
  pendingChatEvidences = [],
  pendingEvidenceResolutions = [],
  onAssignPendingEvidence,
  onDismissPendingEvidence,
  onRestorePendingEvidence,
  onSelectKnowledgeForReview,
}: CompetenceSectionProps) {
  const [filterDomain, setFilterDomain] = useState<string>('all');
  const [filterLevel, setFilterLevel] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [expandedPendingId, setExpandedPendingId] = useState<string | null>(null);
  const [selectedTargets, setSelectedTargets] = useState<Record<string, string>>({});
  const [showAllPending, setShowAllPending] = useState(false);
  const [showResolutionLog, setShowResolutionLog] = useState(false);

  const records = knowledge.map((k) => ({
    entry: k,
    comp: ensureCompetenceRecord(k),
  }));

  const filtered = records.filter(({ entry, comp }) => {
    if (filterDomain !== 'all' && entry.domain !== filterDomain) return false;
    if (filterLevel !== 'all' && comp.level !== filterLevel) return false;
    return true;
  });

  const candidates = suggestReviewCandidates(knowledge);
  const topCandidates = candidates.slice(0, 4);

  const counts: Record<CompetenceLevel, number> = {
    unknown: records.filter((r) => r.comp.level === 'unknown').length,
    learned: records.filter((r) => r.comp.level === 'learned').length,
    applied: records.filter((r) => r.comp.level === 'applied').length,
    verified: records.filter((r) => r.comp.level === 'verified').length,
    mastered: records.filter((r) => r.comp.level === 'mastered').length,
  };

  return (
    <section className="rounded-2xl border border-[#B92531]/22 bg-[#0B0D12] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-[15px] font-semibold text-[#F2EFEA] flex items-center gap-2">
            <Award className="h-4 w-4 text-[#D93848]" />
            Kompetenz- & Bewertungssystem (Modul 4.0)
          </h2>
          <p className="text-[12.5px] text-[#8E95A2] max-w-2xl">
            Unterscheidet wissenschaftlich zwischen erklärter Theorie, praktischer Anwendung,
            bestandener Überprüfung und dauerhaft beherrschtem Wissen.
          </p>
        </div>
      </div>

      {/* Level Counts Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[12px]">
        {(['unknown', 'learned', 'applied', 'verified', 'mastered'] as CompetenceLevel[]).map((lvl) => {
          const cfg = COMPETENCE_LEVEL_COLORS[lvl];
          return (
            <div key={lvl} className={`rounded-xl border ${cfg.badge} p-3 flex flex-col justify-between gap-1`}>
              <div className="font-medium text-[11.5px]">{COMPETENCE_LEVEL_LABELS_DE[lvl]}</div>
              <div className="text-[18px] font-semibold tabular-nums">{counts[lvl]}</div>
            </div>
          );
        })}
      </div>

      {/* Spaced Repetition Recommendations */}
      {topCandidates.length > 0 && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.05] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[13px] font-medium text-amber-200 flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              Empfohlene Wiederholungen (Spaced Repetition)
            </div>
            <span className="text-[11px] text-[#8E95A2]">Nach Alter & Fehlern priorisiert</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {topCandidates.map(({ entry, reasonDe, urgencyScore }) => (
              <div key={entry.id} className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 space-y-1.5 text-[12.5px] flex flex-col justify-between">
                <div>
                  <div className="font-medium text-[#F2EFEA] flex items-center justify-between gap-2">
                    <span className="truncate">[{entry.domain}] {entry.title}</span>
                    <span className="text-[11px] text-amber-300 shrink-0">Dringlichkeit {urgencyScore}</span>
                  </div>
                  <div className="text-[11.5px] text-[#9A9FA9]">{reasonDe}</div>
                </div>
                {onSelectKnowledgeForReview && (
                  <button
                    type="button"
                    onClick={() => onSelectKnowledgeForReview(entry)}
                    className="self-start mt-1 rounded-lg border border-[#B92531]/35 bg-[#A8202B]/15 hover:bg-[#A8202B]/25 px-2.5 py-1 text-[11.5px] text-[#F2AEB5] cursor-pointer"
                  >
                    Wissen überprüfen
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter & List */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <div className="font-medium text-[#F0ECE6]">Kompetenz-Matrix aller Einträge ({filtered.length})</div>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Nach Fachgebiet filtern"
              value={filterDomain}
              onChange={(e) => setFilterDomain(e.target.value)}
              className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1 text-[12px] text-[#F2EFEA]"
            >
              <option value="all">Alle Fachgebiete</option>
              {Array.from(new Set(knowledge.map((k) => k.domain))).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              aria-label="Nach Kompetenzstufe filtern"
              value={filterLevel}
              onChange={(e) => setFilterLevel(e.target.value)}
              className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1 text-[12px] text-[#F2EFEA]"
            >
              <option value="all">Alle Stufen</option>
              {(['unknown', 'learned', 'applied', 'verified', 'mastered'] as CompetenceLevel[]).map((lvl) => (
                <option key={lvl} value={lvl}>{COMPETENCE_LEVEL_LABELS_DE[lvl]}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2 max-h-80 overflow-auto pr-1">
          {filtered.map(({ entry, comp }) => {
            const cfg = COMPETENCE_LEVEL_COLORS[comp.level];
            const tier = classifyScientificTier(entry);
            const up = comp.understandingProfile;
            const history = comp.evidenceHistory ?? [];
            const unresolvedCount = comp.mistakesLogged.filter((m) => !m.resolvedAt).length;
            const resolvedCount = comp.mistakesLogged.length - unresolvedCount;
            const isExpanded = expandedId === entry.id;
            const hasAuditDetails = history.length > 0 || comp.mistakesLogged.length > 0;
            return (
                <div
                  key={entry.id}
                  data-entry-id={entry.id}
                  className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12.5px] space-y-2"
                >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="font-medium text-[#F0ECE6] flex flex-wrap items-center gap-2">
                      <span className="truncate">[{entry.domain}] {entry.title}</span>
                      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${cfg.badge}`}>
                        {COMPETENCE_LEVEL_LABELS_DE[comp.level]}
                      </span>
                      <span className="inline-flex items-center rounded-md border border-white/[0.09] bg-white/[0.04] px-2 py-0.5 text-[10px] text-[#C8CCD4]">
                        {SCIENTIFIC_TIER_LABELS_DE[tier]}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[#9A9FA9] truncate">{entry.content}</div>
                    <div className="text-[11px] text-[#7E8592] flex flex-wrap gap-3">
                      <span>Vertrauen: {comp.confidenceGrade}%</span>
                      <span>Verfalls-Index: {Math.round(computeDecayScore(comp.lastReviewedAt) * 100)}%</span>
                      <span>Erklären: {up?.explainScore !== null && up?.explainScore !== undefined ? `${up.explainScore}%` : '—'}</span>
                      <span>Anwenden: {up?.applyScore !== null && up?.applyScore !== undefined ? `${up.applyScore}%` : '—'}</span>
                      <span>Übertragen: {up?.transferScore !== null && up?.transferScore !== undefined ? `${up.transferScore}%` : '—'}</span>
                      {unresolvedCount > 0 && (
                        <span className="text-rose-300">Offene Fehler: {unresolvedCount}</span>
                      )}
                      {resolvedCount > 0 && (
                        <span className="text-emerald-300">Korrigiert: {resolvedCount}</span>
                      )}
                    </div>
                  </div>
                  {hasAuditDetails && (
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      className="self-start sm:self-center inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#1E222B] hover:bg-[#262B36] px-2.5 py-1 text-[11px] text-[#C8CCD4] cursor-pointer shrink-0"
                    >
                      Belege ({history.length})
                      {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>
                  )}
                </div>
                {isExpanded && (
                  <div className="border-t border-white/[0.06] pt-2 space-y-1.5 text-[11px]">
                    <div className="text-[#8E95A2] font-mono">Eintrags-ID: {entry.id}</div>
                    {comp.mistakesLogged.map((m, idx) => (
                      <div
                        key={m.id || `${entry.id}_m_${idx}`}
                        className={`rounded-lg border px-2.5 py-1.5 ${
                          m.resolvedAt
                            ? 'border-emerald-500/20 bg-emerald-500/[0.05] text-emerald-200'
                            : 'border-rose-500/25 bg-rose-500/[0.07] text-rose-200'
                        }`}
                      >
                        <div className="font-medium">
                          {m.resolvedAt ? 'Korrigierter Fehler' : 'Offener Fehler'}: {m.mistake}
                        </div>
                        <div className="text-[#C8CCD4]">Korrektur: {m.correction}</div>
                        <div className="text-[10px] font-mono text-[#8E95A2] mt-0.5">
                          {m.id ? `Fehler-ID: ${m.id} · ` : ''}{m.date}
                        </div>
                      </div>
                    ))}
                    {history.slice(0, 8).map((ev) => (
                      <div
                        key={ev.id}
                        data-evidence-id={ev.id}
                        className="rounded-lg border border-white/[0.05] bg-[#0B0D12] px-2.5 py-1.5 space-y-0.5 text-[#C8CCD4]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="truncate">
                            <span className="text-[#E58E96]">[{EVIDENCE_CHANNEL_LABELS_DE[ev.channel]} · {ev.eventType}]</span>{' '}
                            {ev.summaryDe}
                          </span>
                          <span className="text-[10.5px] font-mono text-[#8E95A2] shrink-0">
                            {ev.levelBefore}→{ev.levelAfter}
                            {typeof ev.score === 'number' ? ` · ${ev.score}%` : ''}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-[#7E8592] flex flex-wrap gap-3">
                          <span>Evidenz-ID: {ev.id}</span>
                          <span>Zeit: {ev.timestamp}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Leonie 4.3.2-E: Pending / Unassigned Chat Evidences with traceable Assign / Dismiss */}
      {pendingChatEvidences.length > 0 && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3.5 space-y-2.5 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-amber-200 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              Offene / ungeprüfte Chat-Evidenzen ({pendingChatEvidences.length})
            </div>
            <span className="text-[11px] text-[#8E95A2]">
              Zuordnung ist kein automatischer Kompetenznachweis
            </span>
          </div>
          <div className="space-y-2 max-h-96 overflow-auto pr-1">
            {(showAllPending ? pendingChatEvidences : pendingChatEvidences.slice(0, 12)).map(
              (pev) => {
                const isDetailsOpen = expandedPendingId === pev.id;
                const eligibility = evaluatePendingCompetenceEligibility(pev);
                const rankedTargets = knowledge
                  .map((entry) => ({
                    entry,
                    compat: evaluatePendingAssignmentCompatibility(pev, entry),
                  }))
                  .sort((a, b) => {
                    const rank = (s: string) =>
                      s === 'compatible' ? 2 : s === 'weak' ? 1 : 0;
                    const diff = rank(b.compat.status) - rank(a.compat.status);
                    return diff !== 0 ? diff : b.compat.score - a.compat.score;
                  });
                const defaultTarget =
                  rankedTargets.find((r) => r.compat.status === 'compatible')?.entry.id ?? '';
                const currentTargetId = selectedTargets[pev.id] ?? defaultTarget;
                const currentTargetCompat = rankedTargets.find(
                  (r) => r.entry.id === currentTargetId
                )?.compat;

                return (
                  <div
                    key={pev.id}
                    data-pending-evidence-id={pev.id}
                    className="rounded-lg border border-white/[0.06] bg-[#0B0D12] p-2.5 space-y-1.5 text-[#C8CCD4]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-amber-300 font-medium">
                            [{pev.assignmentStatus === 'ambiguous' ? 'mehrdeutig' : 'offen'} ·{' '}
                            {pev.eventType}
                            {pev.stage ? ` · ${pev.stage}` : ''}
                            {pev.validationVerdict ? `/${pev.validationVerdict}` : ''}]
                          </span>
                          <span className="text-[10.5px] text-[#9A9FA9]">Quelle: Chat</span>
                          <span
                            className={`text-[10.5px] ${
                              eligibility.canApply ? 'text-emerald-300' : 'text-[#8E95A2]'
                            }`}
                          >
                            {eligibility.canApply
                              ? 'Validiert anwendbar'
                              : 'Nur Verknüpfung (ohne Kompetenzänderung)'}
                          </span>
                        </div>
                        <div className="text-[#F0ECE6]">{pev.summaryDe || pev.topicHint}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {typeof pev.score === 'number' && (
                          <span className="text-[10.5px] font-mono text-[#8E95A2]">
                            {pev.score}%
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedPendingId(isDetailsOpen ? null : pev.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#1E222B] hover:bg-[#262B36] px-2 py-0.5 text-[10.5px] text-[#C8CCD4] cursor-pointer"
                        >
                          Details
                          {isDetailsOpen ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="text-[10.5px] text-[#8E95A2]">{pev.reasonDe}</div>

                    {isDetailsOpen && (
                      <div className="rounded-md border border-white/[0.05] bg-[#07080B] px-2.5 py-2 space-y-1 text-[10.5px] text-[#9A9FA9]">
                        <div className="font-mono flex flex-wrap gap-3 text-[#7E8592]">
                          <span>Pending-ID: {pev.id}</span>
                          {pev.topicHint && <span>Thema: {pev.topicHint}</span>}
                          {pev.validationMethod && <span>Methode: {pev.validationMethod}</span>}
                          {pev.errorOrigin && <span>Ursache: {pev.errorOrigin}</span>}
                          <span>Zeit: {pev.timestamp}</span>
                        </div>
                        {pev.mistake && (
                          <div className="text-rose-200">Fehler: {pev.mistake}</div>
                        )}
                        {pev.correction && (
                          <div className="text-emerald-200">Korrektur: {pev.correction}</div>
                        )}
                        {pev.transferRelation && (
                          <div className="space-y-0.5 text-[#C8CCD4]">
                            <div>
                              Transfer ({pev.transferRelation.consistencyVerdict}):{' '}
                              {pev.transferRelation.sourcePrinciple} →{' '}
                              {pev.transferRelation.targetSystem}
                            </div>
                            {pev.transferRelation.mappingClause && (
                              <div className="text-[#8E95A2]">
                                Mapping: {pev.transferRelation.mappingClause}
                              </div>
                            )}
                            <div className="text-[#8E95A2]">
                              {pev.transferRelation.reasonDe}
                            </div>
                          </div>
                        )}
                        {pev.validationChecks && pev.validationChecks.length > 0 && (
                          <div className="space-y-0.5 pt-1 border-t border-white/[0.05]">
                            {pev.validationChecks.map((chk, idx) => (
                              <div key={`${pev.id}_chk_${idx}`} className="flex flex-wrap gap-2">
                                <span className="font-mono text-[#C8CCD4]">
                                  [{chk.criterion}: {chk.status}]
                                </span>
                                <span>{chk.detailDe}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {(onAssignPendingEvidence || onDismissPendingEvidence) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {onAssignPendingEvidence && (
                          <>
                            <select
                              aria-label="Ziel-Wissenseintrag auswählen"
                              value={currentTargetId}
                              onChange={(e) =>
                                setSelectedTargets((prev) => ({
                                  ...prev,
                                  [pev.id]: e.target.value,
                                }))
                              }
                              className="min-w-0 flex-1 rounded-md border border-white/[0.09] bg-[#07080B] px-2 py-1 text-[11px] text-[#F2EFEA]"
                            >
                              <option value="">Wissenseintrag wählen…</option>
                              {rankedTargets.map(({ entry, compat }) => (
                                <option
                                  key={entry.id}
                                  value={entry.id}
                                  disabled={compat.status === 'blocked'}
                                >
                                  [{entry.domain}] {entry.title}
                                  {compat.status === 'compatible'
                                    ? ' (passend)'
                                    : compat.status === 'blocked'
                                      ? ' (widerlegt — gesperrt)'
                                      : ' (schwache Passung)'}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={
                                !currentTargetId || currentTargetCompat?.status === 'blocked'
                              }
                              onClick={() =>
                                onAssignPendingEvidence(pev.id, currentTargetId)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed px-2.5 py-1 text-[11px] text-emerald-200 cursor-pointer shrink-0"
                            >
                              <Check className="h-3 w-3" />
                              Zuordnen
                            </button>
                          </>
                        )}
                        {onDismissPendingEvidence && (
                          <button
                            type="button"
                            onClick={() => onDismissPendingEvidence(pev.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3 w-3" />
                            Verwerfen
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              }
            )}
          </div>
          {pendingChatEvidences.length > 12 && (
            <button
              type="button"
              onClick={() => setShowAllPending((v) => !v)}
              className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
            >
              {showAllPending
                ? 'Weniger anzeigen'
                : `Alle ${pendingChatEvidences.length} offenen Evidenzen anzeigen`}
            </button>
          )}
        </div>
      )}

      {/* Leonie 4.3.2-E: Auditable Resolution History */}
      {pendingEvidenceResolutions.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#07080B] p-3 text-[11.5px] space-y-2">
          <button
            type="button"
            onClick={() => setShowResolutionLog((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-[#C8CCD4] hover:text-[#F2EFEA] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <History className="h-3.5 w-3.5 text-[#9A9FA9]" />
              Entscheidungsverlauf offener Evidenzen ({pendingEvidenceResolutions.length})
            </span>
            {showResolutionLog ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          {showResolutionLog && (
            <div className="space-y-1.5 max-h-60 overflow-auto pr-1 pt-1 border-t border-white/[0.06]">
              {pendingEvidenceResolutions.map((res) => (
                <div
                  key={res.id}
                  data-resolution-id={res.id}
                  className="rounded-lg border border-white/[0.06] bg-[#0B0D12] px-2.5 py-2 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className={
                          res.outcome === 'validated-applied'
                            ? 'text-emerald-300 font-medium'
                            : res.outcome === 'linked-only'
                              ? 'text-sky-300 font-medium'
                              : 'text-rose-300 font-medium'
                        }
                      >
                        [
                        {res.outcome === 'validated-applied'
                          ? 'Validiert übernommen'
                          : res.outcome === 'linked-only'
                            ? 'Nur verknüpft'
                            : 'Verworfen'}{' '}
                        · {res.eventType}]
                      </span>
                      <span className="text-[#F0ECE6] truncate">
                        {res.summaryDe || res.topicHint}
                      </span>
                    </div>
                    {res.outcome !== 'validated-applied' && onRestorePendingEvidence ? (
                      <button
                        type="button"
                        onClick={() => onRestorePendingEvidence(res.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-[#1E222B] hover:bg-[#262B36] px-2 py-0.5 text-[10.5px] text-[#C8CCD4] cursor-pointer shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Wiederherstellen
                      </button>
                    ) : (
                      <span className="text-[10px] text-[#7E8592] shrink-0">
                        Rollback per Schnappschuss
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-[#8E95A2]">{res.reasonDe}</div>
                  <div className="text-[10px] font-mono text-[#7E8592] flex flex-wrap gap-3">
                    <span>Entscheidung: {res.id}</span>
                    <span>Pending-ID: {res.pendingId}</span>
                    {res.targetEntryTitle && (
                      <span>Ziel: {res.targetEntryTitle}</span>
                    )}
                    <span>Zeit: {res.resolvedAt}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
