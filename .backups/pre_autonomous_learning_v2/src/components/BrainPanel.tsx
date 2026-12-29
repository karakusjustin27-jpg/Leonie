import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cpu,
  FlaskConical,
  History,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  EPISTEMIC_DESCRIPTIONS_DE,
  EPISTEMIC_LABELS_DE,
  KNOWLEDGE_DOMAINS,
  type BrainSnapshot,
  type EpistemicCategory,
  type ImprovementProposal,
  type KnowledgeDomain,
  type KnowledgeEntry,
  type LearningErrorRecord,
  type LearningTask,
  type SelfTestReport,
} from '../types/brain';
import type { MemoryItem, PersonalitySettings } from '../types/leonie';
import {
  getKnowledgePartitionCounts,
  promoteToVerifiedGate,
} from '../services/brain/knowledgeStore';
import { analyzeProblemLocally } from '../services/brain/reasoningEngine';
import { getDueReviews } from '../services/brain/learningEngine';
import { verifyCoreIntegrity } from '../services/brain/safetyGuard';

type BrainTab = 'overview' | 'knowledge' | 'learning' | 'safety';

interface BrainPanelProps {
  isOnline: boolean;
  memories: MemoryItem[];
  personality: PersonalitySettings;
  knowledge: KnowledgeEntry[];
  tasks: LearningTask[];
  errors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
  snapshots: BrainSnapshot[];
  lastSelfTest: SelfTestReport | null;
  onAddOrUpdateKnowledge: (input: {
    id?: string;
    domain: KnowledgeDomain;
    title: string;
    content: string;
    category: EpistemicCategory;
    confidence: number;
    source: string;
    status?: KnowledgeEntry['status'];
    correctionNote?: string;
  }) => void;
  onDeleteKnowledge: (id: string) => void;
  onAddLearningTask: (domain: KnowledgeDomain, question: string) => void;
  onRunLearningTask: (taskId: string) => Promise<void>;
  onDeleteLearningTask: (taskId: string) => void;
  onMarkReviewed: (entryId: string) => void;
  onAddErrorRecord: (topic: string, mistake: string, lesson: string) => void;
  onAddProposal: (title: string, description: string, area: ImprovementProposal['area']) => void;
  onUpdateProposalStatus: (id: string, status: ImprovementProposal['status']) => void;
  onCreateSnapshot: (label: string) => void;
  onRestoreSnapshot: (snapshot: BrainSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
  onRunSelfTests: () => void;
  onToast: (msg: string) => void;
}

const CATEGORY_BADGE: Record<EpistemicCategory, string> = {
  fact: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  assumption: 'border-amber-500/25 bg-amber-500/10 text-amber-300',
  'open-question': 'border-sky-500/25 bg-sky-500/10 text-sky-300',
  hypothesis: 'border-violet-500/25 bg-violet-500/10 text-violet-300',
  refuted: 'border-rose-500/25 bg-rose-500/10 text-rose-300',
};

function formatDateDe(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function BrainPanel({
  isOnline,
  memories,
  personality,
  knowledge,
  tasks,
  errors,
  proposals,
  snapshots,
  lastSelfTest,
  onAddOrUpdateKnowledge,
  onDeleteKnowledge,
  onAddLearningTask,
  onRunLearningTask,
  onDeleteLearningTask,
  onMarkReviewed,
  onAddErrorRecord,
  onAddProposal,
  onUpdateProposalStatus,
  onCreateSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onRunSelfTests,
  onToast,
}: BrainPanelProps) {
  const [tab, setTab] = useState<BrainTab>('overview');

  // Logic tester state
  const [logicQuery, setLogicQuery] = useState('');
  const logicTrace = useMemo(
    () => (logicQuery.trim() ? analyzeProblemLocally(logicQuery, knowledge) : null),
    [logicQuery, knowledge]
  );

  // Knowledge filter & form state
  const [domainFilter, setDomainFilter] = useState<'all' | KnowledgeDomain>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | EpistemicCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newDomain, setNewDomain] = useState<KnowledgeDomain>('Physik');
  const [newCategory, setNewCategory] = useState<EpistemicCategory>('assumption');
  const [newConfidence, setNewConfidence] = useState(70);
  const [newSource, setNewSource] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');

  // Learning state
  const [taskDomain, setTaskDomain] = useState<KnowledgeDomain>('Physik');
  const [taskQuestion, setTaskQuestion] = useState('');
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [errTopic, setErrTopic] = useState('');
  const [errMistake, setErrMistake] = useState('');
  const [errLesson, setErrLesson] = useState('');
  const [propTitle, setPropTitle] = useState('');
  const [propDesc, setPropDesc] = useState('');
  const [propArea, setPropArea] = useState<ImprovementProposal['area']>('Logik');

  // Safety state
  const [snapLabel, setSnapLabel] = useState('');

  const partitions = useMemo(() => getKnowledgePartitionCounts(knowledge), [knowledge]);
  const dueReviews = useMemo(() => getDueReviews(knowledge, 30), [knowledge]);
  const integrity = useMemo(
    () => verifyCoreIntegrity(personality, memories, knowledge),
    [personality, memories, knowledge]
  );

  const filteredKnowledge = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return knowledge.filter((entry) => {
      if (domainFilter !== 'all' && entry.domain !== domainFilter) return false;
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (q) {
        const hay = `${entry.title} ${entry.content} ${entry.domain} ${entry.source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [knowledge, domainFilter, categoryFilter, searchQuery]);

  const handleSaveKnowledge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim()) {
      onToast('Bitte Titel und Inhalt ausfüllen.');
      return;
    }
    onAddOrUpdateKnowledge({
      id: editingId ?? undefined,
      domain: newDomain,
      title: newTitle.trim(),
      content: newContent.trim(),
      category: newCategory,
      confidence: newConfidence,
      source: newSource.trim() || 'Eigene Notiz (vorläufig)',
      correctionNote: editingId ? correctionNote.trim() || undefined : undefined,
    });
    setEditingId(null);
    setNewTitle('');
    setNewContent('');
    setNewSource('');
    setCorrectionNote('');
    setNewConfidence(70);
  };

  const handleStartEdit = (entry: KnowledgeEntry) => {
    setEditingId(entry.id);
    setNewTitle(entry.title);
    setNewContent(entry.content);
    setNewDomain(entry.domain);
    setNewCategory(entry.category);
    setNewConfidence(entry.confidence);
    setNewSource(entry.source);
    setCorrectionNote(entry.correctionNote ?? '');
    setTab('knowledge');
  };

  const handleTryVerify = (entry: KnowledgeEntry) => {
    const gate = promoteToVerifiedGate(entry);
    if (!gate.allowed) {
      onToast(gate.reason);
      return;
    }
    onAddOrUpdateKnowledge({
      id: entry.id,
      domain: entry.domain,
      title: entry.title,
      content: entry.content,
      category: entry.category,
      confidence: entry.confidence,
      source: entry.source,
      status: 'verified',
    });
    onToast(`„${entry.title}“ als verifiziert bestätigt.`);
  };

  const handleExecuteTask = async (taskId: string) => {
    if (!isOnline) {
      onToast('Online-Lernen braucht gerade eine Internetverbindung.');
      return;
    }
    setRunningTaskId(taskId);
    try {
      await onRunLearningTask(taskId);
    } finally {
      setRunningTaskId(null);
    }
  };

  const tabs: Array<{ id: BrainTab; label: string; icon: typeof Cpu }> = [
    { id: 'overview', label: 'Übersicht & Logik', icon: Cpu },
    { id: 'knowledge', label: 'Wissen', icon: BookOpen },
    { id: 'learning', label: 'Lernen', icon: Sparkles },
    { id: 'safety', label: 'Schutz & Tests', icon: ShieldCheck },
  ];

  return (
    <div className="chat-scroll flex-1 min-h-0 px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-6 pb-8">
        {/* Header */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-[26px] font-semibold tracking-tight text-[#F0ECE6]">
              Leonies Gehirn · Version 1.0
            </h1>
            <p className="mt-1 text-[14px] text-[#9A9FA9] max-w-2xl leading-[1.5]">
              Modulare Erweiterung für logisches Denken, wissenschaftliches Wissen und
              Wahrheitsprüfung. Deine Persönlichkeit, Stimme und Erinnerungen bleiben unangetastet.
            </p>
          </div>
          <div className="text-[12px] text-[#7E8592] whitespace-nowrap">
            {isOnline ? 'Online · Recherche aktiv' : 'Offline · Lokales Denken & Wissen'}
          </div>
        </div>

        {/* Tab switcher */}
        <div className="flex gap-1.5 overflow-x-auto pb-1 border-b border-white/[0.07]">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[40px] rounded-xl px-3.5 inline-flex items-center gap-2 text-[13.5px] whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#D48A6A]/16 text-[#F3EAE3] font-medium border border-[#D48A6A]/30'
                    : 'text-[#9A9FA9] hover:bg-white/[0.05] hover:text-[#E8E4DE] border border-transparent'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#D48A6A]' : 'text-[#777E8C]'}`} />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: OVERVIEW & LOGIC */}
        {tab === 'overview' && (
          <div className="space-y-6">
            {/* 5-Way Separation Cards */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                5-teilige Trennung von Gedächtnis & Wissen
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                Persönliche Erinnerungen und wissenschaftliche Fakten werden in getrennten Speichern
                geführt, damit nichts vermischt wird.
              </p>
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Persönl. Erinnerungen</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#F0ECE6]">
                    {memories.length}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Gesprächskontext</div>
                  <div className="mt-1 text-[13px] font-medium text-[#D2CEC8]">Getrennt</div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Erlerntes Wissen</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#D48A6A]">
                    {partitions.learnedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Belegte Fakten</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-emerald-300">
                    {partitions.verifiedScientific}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-[#8E95A2]">Vorläufig / Offen</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-amber-300">
                    {partitions.provisionalAssumptions}
                  </div>
                </div>
              </div>
            </section>

            {/* 8 Scientific Domains */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Abdeckung der 8 Wissensgebiete
              </h2>
              <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {partitions.domainCoverage.map((item) => (
                  <button
                    key={item.domain}
                    type="button"
                    onClick={() => {
                      setDomainFilter(item.domain);
                      setTab('knowledge');
                    }}
                    className="rounded-xl border border-white/[0.06] bg-[#171A21] hover:bg-[#1E222B] px-3 py-2.5 text-left transition-colors cursor-pointer"
                  >
                    <div className="text-[13px] font-medium text-[#E8E4DE] truncate">
                      {item.domain}
                    </div>
                    <div className="text-[11.5px] text-[#7E8592] tabular-nums">
                      {item.count} {item.count === 1 ? 'Eintrag' : 'Einträge'}
                    </div>
                  </button>
                ))}
              </div>
            </section>

            {/* Interactive Offline Logic Analyzer */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
                  <FlaskConical className="h-4 w-4 text-[#D48A6A]" />
                  Logisches Denken testen (lokal & offline)
                </h2>
              </div>
              <p className="text-[13px] text-[#8E95A2]">
                Prüft systematisch Ursache-Wirkung, Widersprüche, fehlende Informationen und
                abgeglichenes Wissen — komplett ohne Internet.
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  'Kann man ein Perpetuum mobile bauen, weil Energie sich ja nur umwandelt?',
                  'Wenn die Reibung steigt, dann sinkt der Wirkungsgrad.',
                  'Was ist besser: Option A oder Option B?',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setLogicQuery(sample)}
                    className="rounded-lg border border-white/[0.08] bg-[#191C22] hover:bg-[#22262E] px-2.5 py-1.5 text-[12px] text-[#C8CCD4] transition-colors cursor-pointer text-left"
                  >
                    {sample}
                  </button>
                ))}
              </div>
              <textarea
                value={logicQuery}
                onChange={(e) => setLogicQuery(e.target.value)}
                rows={2}
                placeholder="Frage oder Behauptung eingeben, um Leonies Logikprüfung live zu sehen …"
                className="w-full rounded-xl border border-white/[0.09] bg-[#0E1014] px-3.5 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
              />

              {logicTrace && (
                <div className="rounded-xl border border-white/[0.07] bg-[#0E1014] p-4 space-y-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#9A9FA9]">
                    <span>
                      Analyse-Modus:{' '}
                      <strong className="text-[#F0ECE6]">
                        {logicTrace.needsReasoning ? 'Aktiv' : 'Normaler Chat (keine Verzögerung)'}
                      </strong>
                    </span>
                    {logicTrace.detectedDomains.length > 0 && (
                      <span>· Gebiete: {logicTrace.detectedDomains.join(', ')}</span>
                    )}
                  </div>

                  <div className="space-y-1 text-[#C8CCD4]">
                    {logicTrace.steps.map((step) => (
                      <div key={step}>{step}</div>
                    ))}
                  </div>

                  {logicTrace.contradictions.length > 0 && (
                    <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-rose-200 space-y-1">
                      <div className="font-medium flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Widerspruch erkannt
                      </div>
                      {logicTrace.contradictions.map((c) => (
                        <div key={c}>{c}</div>
                      ))}
                    </div>
                  )}

                  {logicTrace.missingInfoQuestions.length > 0 && (
                    <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-amber-200 space-y-1">
                      <div className="font-medium">Fehlende Informationen (Rückfrage):</div>
                      {logicTrace.missingInfoQuestions.map((q) => (
                        <div key={q}>• {q}</div>
                      ))}
                    </div>
                  )}

                  <div className="text-[12.5px] text-[#9A9FA9] border-t border-white/[0.06] pt-2">
                    <strong className="text-[#E8E4DE]">Wahrheitseinordnung:</strong>{' '}
                    {logicTrace.epistemicSummary}
                  </div>
                  <div className="text-[12.5px] text-[#D4A089]">
                    Leitlinie: {logicTrace.conclusionHint}
                  </div>
                </div>
              )}
            </section>

            {/* Honest Online vs Offline Status */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 grid gap-3 sm:grid-cols-2 text-[13px]">
              <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.05] p-3.5 space-y-1.5">
                <div className="font-medium text-emerald-300">Offline sofort nutzbar</div>
                <p className="text-[#C8CCD4] leading-[1.5]">
                  Gespeichertes Wissen, persönliche Erinnerungen, Widerspruchs- & Logikprüfung,
                  Wahrheitssperre, Schnappschüsse und alle 10 Selbsttests funktionieren ohne Internet.
                </p>
              </div>
              <div className="rounded-xl border border-amber-500/15 bg-amber-500/[0.05] p-3.5 space-y-1.5">
                <div className="font-medium text-amber-300">Nur online möglich</div>
                <p className="text-[#C8CCD4] leading-[1.5]">
                  Neues Wissen im Web recherchieren & prüfen erfordert Internet (Gemini + Suche).
                  Echte Hintergrund-Jobs bei geschlossener iPhone-PWA erlaubt iOS technisch nicht.
                </p>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: KNOWLEDGE BASE */}
        {tab === 'knowledge' && (
          <div className="space-y-5">
            {/* Add / Edit Form */}
            <form
              onSubmit={handleSaveKnowledge}
              className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                  {editingId ? 'Wissenseintrag korrigieren' : 'Neues Wissen speichern'}
                </h2>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setNewTitle('');
                      setNewContent('');
                      setNewSource('');
                      setCorrectionNote('');
                    }}
                    className="text-[12px] text-[#9A9FA9] hover:text-[#F0ECE6] cursor-pointer"
                  >
                    Abbrechen
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Titel (z. B. Zweiter Hauptsatz der Thermodynamik)"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
                />
                <select
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value as KnowledgeDomain)}
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2.5 text-[14px] text-[#F0ECE6] focus:outline-none focus:border-[#D48A6A]/60"
                >
                  {KNOWLEDGE_DOMAINS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                rows={2}
                placeholder="Klar formulierte Erklärung oder Behauptung …"
                className="w-full rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
              />

              <div className="grid gap-3 sm:grid-cols-3">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as EpistemicCategory)}
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2.5 text-[13.5px] text-[#F0ECE6] focus:outline-none focus:border-[#D48A6A]/60"
                >
                  {(Object.keys(EPISTEMIC_LABELS_DE) as EpistemicCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {EPISTEMIC_LABELS_DE[cat]}
                    </option>
                  ))}
                </select>
                <input
                  value={newSource}
                  onChange={(e) => setNewSource(e.target.value)}
                  placeholder="Quelle (z. B. Lehrbuch, Studie)"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2.5 text-[13.5px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
                />
                <label className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#C8CCD4]">
                  <span className="tabular-nums whitespace-nowrap">Sicherheit: {newConfidence}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={newConfidence}
                    onChange={(e) => setNewConfidence(Number(e.target.value))}
                    className="w-20 accent-[#D48A6A]"
                  />
                </label>
              </div>

              {editingId && (
                <input
                  value={correctionNote}
                  onChange={(e) => setCorrectionNote(e.target.value)}
                  placeholder="Korrekturhinweis (warum wurde der Eintrag geändert?)"
                  className="w-full rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
                />
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-[12px] text-[#7E8592]">
                  {EPISTEMIC_DESCRIPTIONS_DE[newCategory]}
                </span>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#D48A6A] hover:bg-[#DE997B] px-4 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#0A0B0D] whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  {editingId ? 'Änderung speichern' : 'Speichern'}
                </button>
              </div>
            </form>

            {/* Filters */}
            <div className="flex flex-wrap gap-2">
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Wissen durchsuchen …"
                className="flex-1 min-w-[180px] rounded-xl border border-white/[0.09] bg-[#12151A] px-3 py-2 text-[13.5px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
              />
              <select
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value as 'all' | KnowledgeDomain)}
                className="rounded-xl border border-white/[0.09] bg-[#12151A] px-3 py-2 text-[13px] text-[#E8E4DE]"
              >
                <option value="all">Alle 8 Gebiete</option>
                {KNOWLEDGE_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'all' | EpistemicCategory)}
                className="rounded-xl border border-white/[0.09] bg-[#12151A] px-3 py-2 text-[13px] text-[#E8E4DE]"
              >
                <option value="all">Alle 5 Kategorien</option>
                {(Object.keys(EPISTEMIC_LABELS_DE) as EpistemicCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {EPISTEMIC_LABELS_DE[cat]}
                  </option>
                ))}
              </select>
            </div>

            {/* Entries */}
            <div className="space-y-3">
              {filteredKnowledge.length === 0 ? (
                <div className="rounded-xl border border-white/[0.06] bg-[#12151A] p-6 text-center text-[13.5px] text-[#8E95A2]">
                  Keine passenden Wissenseinträge gefunden.
                </div>
              ) : (
                filteredKnowledge.map((entry) => (
                  <article
                    key={entry.id}
                    className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11.5px] text-[#9A9FA9]">{entry.domain}</span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${CATEGORY_BADGE[entry.category]}`}
                          >
                            {EPISTEMIC_LABELS_DE[entry.category]}
                          </span>
                          <span className="text-[11px] text-[#7E8592] tabular-nums">
                            {entry.confidence} % · {entry.status === 'verified' ? 'Verifiziert' : entry.status === 'refuted' ? 'Widerlegt' : entry.status === 'needs-review' ? 'Prüfbedarf' : 'Vorläufig'}
                          </span>
                        </div>
                        <h3 className="text-[15px] font-medium text-[#F0ECE6]">{entry.title}</h3>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {entry.status !== 'verified' && entry.category !== 'refuted' && (
                          <button
                            type="button"
                            onClick={() => handleTryVerify(entry)}
                            title="Als verifiziert prüfen"
                            className="min-h-[34px] rounded-lg border border-white/[0.08] bg-[#191C22] hover:bg-[#232832] px-2.5 text-[11.5px] text-[#D2CEC8] cursor-pointer"
                          >
                            Prüfen
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStartEdit(entry)}
                          className="min-h-[34px] rounded-lg border border-white/[0.08] bg-[#191C22] hover:bg-[#232832] px-2.5 text-[11.5px] text-[#D2CEC8] cursor-pointer"
                        >
                          Bearbeiten
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteKnowledge(entry.id)}
                          aria-label={`Eintrag ${entry.title} löschen`}
                          className="min-h-[34px] min-w-[34px] rounded-lg inline-flex items-center justify-center text-[#7E8592] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-[13.5px] text-[#C8CCD4] leading-[1.55]">{entry.content}</p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#7E8592] pt-1">
                      <span>Quelle: {entry.source}</span>
                      {entry.sourceUrl && (
                        <a
                          href={entry.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#D4A089] hover:underline"
                        >
                          Link öffnen
                        </a>
                      )}
                      {entry.relatedIds.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Link2 className="h-3 w-3" />
                          {entry.relatedIds.length} Verknüpfung(en)
                        </span>
                      )}
                      {entry.correctionNote && (
                        <span className="text-amber-300/90">Korrektur: {entry.correctionNote}</span>
                      )}
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: SELF-LEARNING */}
        {tab === 'learning' && (
          <div className="space-y-6">
            {/* Add & run learning tasks */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Lernfragen & geprüfte Online-Recherche
              </h2>
              <p className="text-[13px] text-[#8E95A2]">
                Erkannte Wissenslücken oder eigene Fragen werden online über Gemini + Websuche
                geprüft und mit Wahrheitskategorie, Quelle und Konfidenz gespeichert.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <select
                  value={taskDomain}
                  onChange={(e) => setTaskDomain(e.target.value as KnowledgeDomain)}
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2.5 text-[13.5px] text-[#F0ECE6]"
                >
                  {KNOWLEDGE_DOMAINS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <input
                  value={taskQuestion}
                  onChange={(e) => setTaskQuestion(e.target.value)}
                  placeholder="Was soll Leonie sauber lernen und prüfen?"
                  className="flex-1 rounded-xl border border-white/[0.09] bg-[#0E1014] px-3.5 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#D48A6A]/60"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!taskQuestion.trim()) {
                      onToast('Bitte gib eine Lernfrage ein.');
                      return;
                    }
                    onAddLearningTask(taskDomain, taskQuestion.trim());
                    setTaskQuestion('');
                  }}
                  className="min-h-[42px] rounded-xl bg-[#D48A6A] hover:bg-[#DE997B] px-4 text-[13.5px] font-medium text-[#0A0B0D] whitespace-nowrap cursor-pointer"
                >
                  Merken
                </button>
              </div>

              <div className="space-y-2 pt-1">
                {tasks.length === 0 ? (
                  <div className="text-[13px] text-[#7E8592]">
                    Noch keine offenen Lernaufgaben. Lege oben eine Frage an.
                  </div>
                ) : (
                  tasks.map((task) => (
                    <div
                      key={task.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[#8E95A2]">
                          {task.domain} ·{' '}
                          {task.status === 'done'
                            ? 'Gelernt'
                            : task.status === 'failed'
                              ? 'Fehlgeschlagen'
                              : 'Offen'}
                        </div>
                        <div className="text-[13.5px] text-[#F0ECE6]">{task.question}</div>
                        {task.errorNote && (
                          <div className="text-[12px] text-rose-300 mt-0.5">{task.errorNote}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {task.status !== 'done' && (
                          <button
                            type="button"
                            disabled={!isOnline || runningTaskId === task.id}
                            onClick={() => void handleExecuteTask(task.id)}
                            className="min-h-[36px] rounded-lg bg-[#D48A6A]/18 hover:bg-[#D48A6A]/28 border border-[#D48A6A]/30 disabled:opacity-50 px-3 inline-flex items-center gap-1.5 text-[12.5px] text-[#F0C6B3] cursor-pointer"
                          >
                            {runningTaskId === task.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            {isOnline ? 'Jetzt prüfen & lernen' : 'Offline'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteLearningTask(task.id)}
                          className="min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center text-[#7E8592] hover:text-rose-300 cursor-pointer"
                          aria-label="Lernaufgabe löschen"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Scheduled Foreground Review Check */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Fällige Überprüfungen (bei geöffneter App)
              </h2>
              <p className="text-[12.5px] text-[#8E95A2]">
                Hinweis: Auf dem iPhone erlaubt iOS keine versteckten Hintergrund-Jobs bei
                geschlossener Web-App. Überprüfungen laufen deshalb transparent im Vordergrund.
              </p>
              {dueReviews.length === 0 ? (
                <div className="text-[13px] text-emerald-300">
                  Alles aktuell geprüft — keine offenen Einträge überfällig.
                </div>
              ) : (
                <div className="space-y-2">
                  {dueReviews.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[#8E95A2]">
                          {entry.domain} · {EPISTEMIC_LABELS_DE[entry.category]}
                        </div>
                        <div className="text-[13.5px] text-[#E8E4DE] truncate">{entry.title}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onMarkReviewed(entry.id)}
                        className="min-h-[34px] rounded-lg border border-white/[0.1] bg-[#1F242D] hover:bg-[#282E3A] px-3 text-[12px] text-[#F0ECE6] whitespace-nowrap cursor-pointer"
                      >
                        Als geprüft markieren
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Learning Error Log */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">Fehlerprotokoll & Lehren</h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  value={errTopic}
                  onChange={(e) => setErrTopic(e.target.value)}
                  placeholder="Thema"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
                <input
                  value={errMistake}
                  onChange={(e) => setErrMistake(e.target.value)}
                  placeholder="Was war falsch?"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
                <input
                  value={errLesson}
                  onChange={(e) => setErrLesson(e.target.value)}
                  placeholder="Was wird künftig besser gemacht?"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!errTopic.trim() || !errMistake.trim() || !errLesson.trim()) {
                    onToast('Bitte Thema, Fehler und Lehre ausfüllen.');
                    return;
                  }
                  onAddErrorRecord(errTopic.trim(), errMistake.trim(), errLesson.trim());
                  setErrTopic('');
                  setErrMistake('');
                  setErrLesson('');
                }}
                className="min-h-[38px] rounded-xl border border-white/[0.1] bg-[#1B1F27] hover:bg-[#252A34] px-4 text-[13px] text-[#F0ECE6] cursor-pointer"
              >
                Lernfehler festhalten
              </button>
              {errors.length > 0 && (
                <div className="space-y-2 pt-1">
                  {errors.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 text-[13px] space-y-0.5"
                    >
                      <div className="text-[11.5px] text-[#8E95A2]">
                        {rec.topic} · {formatDateDe(rec.createdAt)}
                      </div>
                      <div className="text-rose-200/90">Fehler: {rec.mistake}</div>
                      <div className="text-emerald-200/90">Lehre: {rec.lesson}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Improvement Proposals (never auto-applied!) */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Verbesserungsvorschläge (nur mit deiner Freigabe)
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  value={propTitle}
                  onChange={(e) => setPropTitle(e.target.value)}
                  placeholder="Vorschlag-Titel"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
                <select
                  value={propArea}
                  onChange={(e) => setPropArea(e.target.value as ImprovementProposal['area'])}
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6]"
                >
                  <option value="Logik">Logik</option>
                  <option value="Wissen">Wissen</option>
                  <option value="Lernen">Lernen</option>
                  <option value="Schutz">Schutz</option>
                </select>
                <input
                  value={propDesc}
                  onChange={(e) => setPropDesc(e.target.value)}
                  placeholder="Kurze Beschreibung"
                  className="rounded-xl border border-white/[0.09] bg-[#0E1014] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!propTitle.trim() || !propDesc.trim()) {
                    onToast('Bitte Titel und Beschreibung angeben.');
                    return;
                  }
                  onAddProposal(propTitle.trim(), propDesc.trim(), propArea);
                  setPropTitle('');
                  setPropDesc('');
                }}
                className="min-h-[38px] rounded-xl border border-white/[0.1] bg-[#1B1F27] hover:bg-[#252A34] px-4 text-[13px] text-[#F0ECE6] cursor-pointer"
              >
                Vorschlag speichern
              </button>
              {proposals.length > 0 && (
                <div className="space-y-2 pt-1">
                  {proposals.map((prop) => (
                    <div
                      key={prop.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[#8E95A2]">
                          {prop.area} ·{' '}
                          {prop.status === 'approved'
                            ? 'Freigegeben'
                            : prop.status === 'rejected'
                              ? 'Abgelehnt'
                              : 'Wartet auf Freigabe'}
                        </div>
                        <div className="text-[13.5px] text-[#F0ECE6]">{prop.title}</div>
                        <div className="text-[12.5px] text-[#9A9FA9]">{prop.description}</div>
                      </div>
                      {prop.status === 'proposed' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onUpdateProposalStatus(prop.id, 'approved')}
                            className="min-h-[34px] rounded-lg border border-emerald-500/30 bg-emerald-500/12 px-2.5 inline-flex items-center gap-1 text-[12px] text-emerald-200 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Freigeben
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateProposalStatus(prop.id, 'rejected')}
                            className="min-h-[34px] rounded-lg border border-rose-500/30 bg-rose-500/12 px-2.5 inline-flex items-center gap-1 text-[12px] text-rose-200 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Ablehnen
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: SAFETY, SNAPSHOTS & SELF-TESTS */}
        {tab === 'safety' && (
          <div className="space-y-6">
            {/* Core Integrity */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  Kernschutz & Integritätsprüfung
                </h2>
                <span
                  className={`text-[12px] font-medium ${
                    integrity.ok ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {integrity.ok ? 'Alles geschützt' : 'Prüfung nötig'}
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {integrity.checks.map((chk) => (
                  <div
                    key={chk.name}
                    className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 text-[13px]"
                  >
                    <div className="flex items-center gap-2 font-medium text-[#F0ECE6]">
                      {chk.ok ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                      )}
                      {chk.name}
                    </div>
                    <p className="mt-1 text-[12.5px] text-[#9A9FA9]">{chk.detail}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Automated Self-Test Suite */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                    Automatisierte Funktionstests (10 Prüfungen)
                  </h2>
                  <p className="text-[12.5px] text-[#8E95A2]">
                    Testet Logik, Widersprüche, Wahrheitssperre, Wissenslücken, Abruf und Kernschutz
                    real im Browser.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onRunSelfTests}
                  className="min-h-[40px] rounded-xl bg-[#D48A6A] hover:bg-[#DE997B] px-4 text-[13.5px] font-medium text-[#0A0B0D] whitespace-nowrap cursor-pointer"
                >
                  Funktionstests starten
                </button>
              </div>

              {lastSelfTest && (
                <div className="space-y-2 pt-2">
                  <div className="text-[13px] text-[#E8E4DE]">
                    Ergebnis:{' '}
                    <strong
                      className={
                        lastSelfTest.passed === lastSelfTest.total
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }
                    >
                      {lastSelfTest.passed}/{lastSelfTest.total} bestanden
                    </strong>{' '}
                    · {formatDateDe(lastSelfTest.timestamp)}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {lastSelfTest.results.map((r) => (
                      <div
                        key={r.id}
                        className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 text-[12.5px]"
                      >
                        <div className="flex items-center gap-2 font-medium text-[#F0ECE6]">
                          {r.passed ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                          )}
                          {r.name}
                        </div>
                        <div className="mt-1 text-[#9A9FA9]">{r.detail}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Versioned Snapshots & Rollback */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#12151A] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
                <History className="h-4 w-4 text-[#D48A6A]" />
                Versionen & Rollback
              </h2>
              <p className="text-[12.5px] text-[#8E95A2]">
                Sichert den aktuellen Wissensstand lokal auf diesem Gerät (ohne persönliche
                Erinnerungen oder Chats zu überschreiben).
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  value={snapLabel}
                  onChange={(e) => setSnapLabel(e.target.value)}
                  placeholder="Bezeichnung (z. B. Vor neuem Physik-Import)"
                  className="flex-1 rounded-xl border border-white/[0.09] bg-[#0E1014] px-3.5 py-2.5 text-[13.5px] text-[#F0ECE6]"
                />
                <button
                  type="button"
                  onClick={() => {
                    onCreateSnapshot(snapLabel.trim() || 'Manuelle Sicherung');
                    setSnapLabel('');
                  }}
                  className="min-h-[42px] rounded-xl border border-white/[0.1] bg-[#1B1F27] hover:bg-[#252A34] px-4 text-[13.5px] text-[#F0ECE6] whitespace-nowrap cursor-pointer"
                >
                  Schnappschuss anlegen
                </button>
              </div>
              {snapshots.length === 0 ? (
                <div className="text-[13px] text-[#7E8592]">
                  Noch keine Schnappschüsse angelegt.
                </div>
              ) : (
                <div className="space-y-2">
                  {snapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="rounded-xl border border-white/[0.06] bg-[#171A21] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="text-[13px]">
                        <div className="font-medium text-[#F0ECE6]">{snap.label}</div>
                        <div className="text-[11.5px] text-[#8E95A2]">
                          {formatDateDe(snap.createdAt)} · {snap.knowledgeCount} Wissenseinträge ·{' '}
                          {snap.memoryCount} Erinnerungen (unberührt)
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRestoreSnapshot(snap)}
                          className="min-h-[34px] rounded-lg border border-[#D48A6A]/30 bg-[#D48A6A]/15 px-3 text-[12px] text-[#F0C6B3] cursor-pointer"
                        >
                          Wiederherstellen
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSnapshot(snap.id)}
                          aria-label="Schnappschuss löschen"
                          className="min-h-[34px] min-w-[34px] rounded-lg inline-flex items-center justify-center text-[#7E8592] hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
