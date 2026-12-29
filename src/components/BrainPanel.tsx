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
import { SandboxSection } from './SandboxSection';
import { CompetenceSection } from './CompetenceSection';
import { AutonomousLearningSection } from './AutonomousLearningSection';
import type { IdentifiedKnowledgeGap } from '../services/brain/autonomousGapDetector';
import type { AutonomousCycleResult } from '../services/brain/autonomousLearningCycle';
import type {
  CodebaseAnalysisReport,
  SandboxChangeProposal,
  SandboxRunReport,
  SandboxRunnerCapabilities,
  SandboxStateSnapshot,
} from '../types/sandbox';
import {
  CORE_SCIENCE_DOMAINS,
  EPISTEMIC_DESCRIPTIONS_DE,
  EPISTEMIC_LABELS_DE,
  KNOWLEDGE_DOMAINS,
  RELATION_LABELS_DE,
  SCIENTIFIC_TIER_LABELS_DE,
  VERIFICATION_MODE_LABELS_DE,
  type BenchmarkComparison,
  type BrainSnapshot,
  type EpistemicCategory,
  type EvolutionChangeProposal,
  type ImprovementProposal,
  type KnowledgeDomain,
  type KnowledgeEntry,
  type LearningBudgetState,
  type LearningErrorRecord,
  type LearningGoal,
  type LearningLogEntry,
  type LearningTask,
  type QuizRecord,
  type RelationType,
  type SelfTestReport,
  type VerificationMode,
  type VerificationRecord,
} from '../types/brain';
import type { MemoryItem, PersonalitySettings } from '../types/leonie';
import type {
  PendingChatEvidence,
  PendingEvidenceResolution,
} from '../types/competence';
import {
  getKnowledgePartitionCounts,
  promoteToVerifiedGate,
} from '../services/brain/knowledgeStore';
import { analyzeProblemLocally } from '../services/brain/reasoningEngine';
import type { GeneratedQuizQuestion } from '../services/brain/learningEngine';
import {
  getDueReviewEntries,
  normalizeBudgetForToday,
  sortTasksByPriority,
} from '../services/brain/autonomousPlanner';
import { analyzeCapabilities, MODULE_POLICY_REGISTRY } from '../services/brain/evolutionLab';
import { verifyCoreIntegrity } from '../services/brain/safetyGuard';
import {
  findCrossDomainPath,
  getDomainMaturityStats,
  getEntryRelations,
} from '../services/brain/knowledgeGraph';
import { buildCodebaseManifest } from '../services/brain/benchmarkSuite';
import type { GeneratedVerificationTask } from '../services/brain/verificationEngine';
import {
  classifyScientificTier,
  deriveResearchQuestionsFromGaps,
  discoverCrossDomainSynthesis,
} from '../services/brain/scientificSynthesis';

type BrainTab = 'overview' | 'knowledge' | 'learning' | 'safety';

interface BrainPanelProps {
  isOnline: boolean;
  memories: MemoryItem[];
  personality: PersonalitySettings;
  knowledge: KnowledgeEntry[];
  tasks: LearningTask[];
  errors: LearningErrorRecord[];
  proposals: ImprovementProposal[];
  quizzes: QuizRecord[];
  logs: LearningLogEntry[];
  budget: LearningBudgetState;
  evolutionProposals: EvolutionChangeProposal[];
  goals: LearningGoal[];
  verifications: VerificationRecord[];
  benchmarks: BenchmarkComparison[];
  pendingChatEvidences?: PendingChatEvidence[];
  pendingEvidenceResolutions?: PendingEvidenceResolution[];
  onAssignPendingEvidence?: (pendingId: string, targetEntryId: string) => void;
  onDismissPendingEvidence?: (pendingId: string) => void;
  onRestorePendingEvidence?: (resolutionId: string) => void;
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
  onSuggestNextStep: () => void;
  onRunControlledCycle: () => Promise<void>;
  onGenerateQuiz: (entryId: string) => Promise<GeneratedQuizQuestion | null>;
  onEvaluateQuiz: (
    entryId: string,
    question: string,
    expectedPoints: string[],
    givenAnswer: string
  ) => Promise<QuizRecord | null>;
  onSuggestGoals: () => void;
  onUpdateGoalStatus: (goalId: string, status: LearningGoal['status']) => void;
  onAddTypedRelation: (fromId: string, toId: string, type: RelationType, note?: string) => void;
  onSetDailyLimit: (limit: number) => void;
  onGenerateVerification: (
    entryId: string,
    mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'comprehension' | 'hypothesis-check'>
  ) => Promise<GeneratedVerificationTask | null>;
  onEvaluateVerification: (
    entryId: string,
    mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'self-critique' | 'comprehension' | 'hypothesis-check'>,
    prompt: string,
    expectedPoints: string[],
    givenAnswer: string
  ) => Promise<VerificationRecord | null>;
  onRunBenchmarks: () => void;
  onAnalyzeCapabilities: () => void;
  onUpdateEvolutionStatus: (id: string, status: EvolutionChangeProposal['lifecycleStage']) => void;
  onMarkReviewed: (entryId: string) => void;
  onAddErrorRecord: (topic: string, mistake: string, lesson: string) => void;
  onAddProposal: (title: string, description: string, area: ImprovementProposal['area']) => void;
  onUpdateProposalStatus: (id: string, status: ImprovementProposal['status']) => void;
  onCreateSnapshot: (label: string) => void;
  onRestoreSnapshot: (snapshot: BrainSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
  onRunSelfTests: () => void;
  sandboxState: SandboxStateSnapshot;
  onRefreshSandboxCaps: () => Promise<SandboxRunnerCapabilities | null>;
  onAnalyzeCodebase: () => Promise<CodebaseAnalysisReport | null>;
  onProposeSandboxChange: (targetFile: string, goal: string) => Promise<SandboxChangeProposal | null>;
  onRunSandboxProposal: (
    proposal: SandboxChangeProposal,
    autoRepair: boolean,
    maxRepairAttempts: number
  ) => Promise<SandboxRunReport | null>;
  onDeleteSandboxProposal: (proposalId: string) => void;
  onMarkSandboxProposalExported: (proposalId: string) => void;
  onExecuteAutonomousCycle?: (gap: IdentifiedKnowledgeGap) => Promise<AutonomousCycleResult | null>;
  onCreateHypothesis?: (input: {
    title: string;
    claimDe: string;
    domain: KnowledgeDomain;
    falsificationCriteria: string;
    supportingEntryIds: string[];
  }) => KnowledgeEntry;
  onVerifyHypothesis?: (entryId: string) => void;
  onAdoptResearchGoals?: () => void;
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
  quizzes,
  logs,
  budget,
  evolutionProposals,
  goals,
  verifications,
  benchmarks,
  snapshots,
  lastSelfTest,
  onAddOrUpdateKnowledge,
  onDeleteKnowledge,
  onAddLearningTask,
  onRunLearningTask,
  onDeleteLearningTask,
  onSuggestNextStep,
  onRunControlledCycle,
  onGenerateQuiz,
  onEvaluateQuiz,
  onSuggestGoals,
  onUpdateGoalStatus,
  onAddTypedRelation,
  onSetDailyLimit,
  onGenerateVerification,
  onEvaluateVerification,
  onRunBenchmarks,
  onAnalyzeCapabilities,
  onUpdateEvolutionStatus,
  onMarkReviewed,
  onAddErrorRecord,
  onAddProposal,
  onUpdateProposalStatus,
  onCreateSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onRunSelfTests,
  sandboxState,
  onRefreshSandboxCaps,
  onAnalyzeCodebase,
  onProposeSandboxChange,
  onRunSandboxProposal,
  onDeleteSandboxProposal,
  onMarkSandboxProposalExported,
  onExecuteAutonomousCycle,
  onCreateHypothesis,
  onVerifyHypothesis,
  onAdoptResearchGoals,
  pendingChatEvidences,
  pendingEvidenceResolutions,
  onAssignPendingEvidence,
  onDismissPendingEvidence,
  onRestorePendingEvidence,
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
  const [runningCycle, setRunningCycle] = useState(false);
  const [quizEntryId, setQuizEntryId] = useState<string>('');
  const [activeQuiz, setActiveQuiz] = useState<{ entryId: string; question: string; expectedPoints: string[] } | null>(null);
  const [quizAnswer, setQuizAnswer] = useState('');
  const [quizBusy, setQuizBusy] = useState(false);
  const [lastQuizResult, setLastQuizResult] = useState<QuizRecord | null>(null);
  const [errTopic, setErrTopic] = useState('');
  const [errMistake, setErrMistake] = useState('');
  const [errLesson, setErrLesson] = useState('');
  const [propTitle, setPropTitle] = useState('');
  const [propDesc, setPropDesc] = useState('');
  const [propArea, setPropArea] = useState<ImprovementProposal['area']>('Logik');

  // Safety state
  const [snapLabel, setSnapLabel] = useState('');

  // Cognitive Intelligence 3.0 state
  const [pathFromDomain, setPathFromDomain] = useState<KnowledgeDomain>('Physik');
  const [pathToDomain, setPathToDomain] = useState<KnowledgeDomain>('Technik');
  const [relFromId, setRelFromId] = useState('');
  const [relToId, setRelToId] = useState('');
  const [relType, setRelType] = useState<RelationType>('depends-on');
  const [relNote, setRelNote] = useState('');
  const [verMode, setVerMode] = useState<Extract<VerificationMode, 'transfer' | 'contradiction' | 'self-critique' | 'comprehension' | 'hypothesis-check'>>('transfer');
  const [verEntryId, setVerEntryId] = useState('');
  const [activeVerTask, setActiveVerTask] = useState<{ entryId: string; mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'comprehension' | 'hypothesis-check'>; prompt: string; expectedPoints: string[] } | null>(null);
  const [verAnswer, setVerAnswer] = useState('');
  const [verBusy, setVerBusy] = useState(false);
  const [lastVerResult, setLastVerResult] = useState<VerificationRecord | null>(null);

  // Leonie 4.2 Scientific Hypothesis & Synthesis UI state
  const [hypTitle, setHypTitle] = useState('');
  const [hypClaim, setHypClaim] = useState('');
  const [hypDomain, setHypDomain] = useState<KnowledgeDomain>('Physik');
  const [hypFalsification, setHypFalsification] = useState('');
  const [hypRefId, setHypRefId] = useState('');

  const partitions = useMemo(() => getKnowledgePartitionCounts(knowledge), [knowledge]);
  const dueReviews = useMemo(() => getDueReviewEntries(knowledge), [knowledge]);
  const sortedTasks = useMemo(() => sortTasksByPriority(tasks), [tasks]);
  const activeBudget = useMemo(() => normalizeBudgetForToday(budget), [budget]);
  const domainMaturity = useMemo(
    () => getDomainMaturityStats(knowledge, verifications),
    [knowledge, verifications]
  );
  const crossDomainPath = useMemo(
    () => findCrossDomainPath(knowledge, pathFromDomain, pathToDomain),
    [knowledge, pathFromDomain, pathToDomain]
  );
  const crossSynthesis = useMemo(
    () => discoverCrossDomainSynthesis(knowledge).slice(0, 4),
    [knowledge]
  );
  const derivedResearchQuestions = useMemo(
    () => deriveResearchQuestionsFromGaps(knowledge, { tasks, errors, proposals, quizzes, logs, budget, evolutionProposals, goals, verifications, benchmarks }),
    [knowledge, tasks, errors, proposals, quizzes, logs, budget, evolutionProposals, goals, verifications, benchmarks]
  );
  const hypothesisEntries = useMemo(
    () => knowledge.filter((k) => k.category === 'hypothesis'),
    [knowledge]
  );
  const codebaseManifest = useMemo(() => buildCodebaseManifest(), []);
  const capabilityReport = useMemo(
    () => analyzeCapabilities(knowledge, tasks, errors, quizzes, lastSelfTest),
    [knowledge, tasks, errors, quizzes, lastSelfTest]
  );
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
                className={`min-h-[42px] rounded-xl px-3.5 inline-flex items-center gap-2 text-[13.5px] whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#A8202B]/20 text-[#FAF6F6] font-medium border border-[#B92531]/40'
                    : 'text-[#9A9FA9] hover:bg-white/[0.05] hover:text-[#E8E4DE] border border-transparent'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#D93848]' : 'text-[#777E8C]'}`} />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: OVERVIEW & LOGIC */}
        {tab === 'overview' && (
          <div className="space-y-6">
            {/* 5-Way Separation Cards */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                5-teilige Trennung von Gedächtnis & Wissen
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                Persönliche Erinnerungen und wissenschaftliche Fakten werden in getrennten Speichern
                geführt, damit nichts vermischt wird.
              </p>
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Persönl. Erinnerungen</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#F0ECE6]">
                    {memories.length}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Gesprächskontext</div>
                  <div className="mt-1 text-[13px] font-medium text-[#D2CEC8]">Getrennt</div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Erlerntes Wissen</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#D93848]">
                    {partitions.learnedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3">
                  <div className="text-[11px] text-[#8E95A2]">Belegte Fakten</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-emerald-300">
                    {partitions.verifiedScientific}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-[#8E95A2]">Vorläufig / Offen</div>
                  <div className="mt-1 text-[20px] font-semibold tabular-nums text-amber-300">
                    {partitions.provisionalAssumptions}
                  </div>
                </div>
              </div>
            </section>

            {/* 8 Scientific Domains */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5">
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
                    className="rounded-xl border border-white/[0.06] bg-[#07080B] hover:bg-[#1E222B] px-3 py-2.5 text-left transition-colors cursor-pointer"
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
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
                  <FlaskConical className="h-4 w-4 text-[#D93848]" />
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
                className="w-full rounded-xl border border-white/[0.09] bg-[#07080B] px-3.5 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
              />

              {logicTrace && (
                <div className="rounded-xl border border-white/[0.07] bg-[#07080B] p-4 space-y-3 text-[13px]">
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
                  <div className="text-[12.5px] text-[#E58E96]">
                    Leitlinie: {logicTrace.conclusionHint}
                  </div>
                </div>
              )}
            </section>

            {/* Cognitive Intelligence 3.0: 7 Core Science Domains & Cross-Domain Path Explorer */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                  Wissenschafts-Reifegrad & Querverbindungen (3.0)
                </h2>
                <p className="text-[12.5px] text-[#8E95A2]">
                  Überblick über alle 7 Kerngebiete und kürzeste Erklärpfade im lokalen Wissensgraph (0 API-Kosten).
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {domainMaturity.map((stat) => (
                  <div key={stat.domain} className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12px] space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#F0ECE6]">{stat.domain}</span>
                      <span className="text-[#E58E96] tabular-nums">{stat.maturityScore} %</span>
                    </div>
                    <div className="text-[#8E95A2]">
                      {stat.verifiedEntries} verif. · {stat.crossDomainLinks} Links · Mastery {stat.avgMastery} %
                    </div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 space-y-2 text-[12.5px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#9A9FA9]">Pfad zwischen Fachgebieten:</span>
                  <select
                    value={pathFromDomain}
                    onChange={(e) => setPathFromDomain(e.target.value as KnowledgeDomain)}
                    className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1 text-[12.5px] text-[#F0ECE6]"
                  >
                    {CORE_SCIENCE_DOMAINS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <span className="text-[#8E95A2]">→</span>
                  <select
                    value={pathToDomain}
                    onChange={(e) => setPathToDomain(e.target.value as KnowledgeDomain)}
                    className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1 text-[12.5px] text-[#F0ECE6]"
                  >
                    {CORE_SCIENCE_DOMAINS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div className="text-[#E8E4DE]">
                  {pathFromDomain === pathToDomain
                    ? 'Bitte zwei unterschiedliche Fachgebiete wählen.'
                    : crossDomainPath
                      ? crossDomainPath.summary
                      : 'Aktuell kein direkter Pfad gespeichert.'}
                </div>
              </div>
            </section>

            {/* Leonie 4.1: Autonomous Learning & Gap Detector */}
            <AutonomousLearningSection
              knowledge={knowledge}
              brainMeta={{
                tasks,
                errors,
                proposals,
                quizzes,
                logs,
                budget,
                evolutionProposals,
                goals,
                verifications,
                benchmarks,
              }}
              onExecuteCycle={onExecuteAutonomousCycle || (async () => null)}
              isOnline={isOnline}
              onToast={onToast}
            />

            {/* Leonie 4.0: Competence & Evaluation System */}
            <CompetenceSection
              knowledge={knowledge}
              pendingChatEvidences={pendingChatEvidences}
              pendingEvidenceResolutions={pendingEvidenceResolutions}
              onAssignPendingEvidence={onAssignPendingEvidence}
              onDismissPendingEvidence={onDismissPendingEvidence}
              onRestorePendingEvidence={onRestorePendingEvidence}
              onSelectKnowledgeForReview={(entry) => {
                setEditingId(entry.id);
                setTab('knowledge');
              }}
              onToast={onToast}
            />

            {/* Honest Online vs Offline Status */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 grid gap-3 sm:grid-cols-2 text-[13px]">
              <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.05] p-3.5 space-y-1.5">
                <div className="font-medium text-emerald-300">Offline sofort nutzbar</div>
                <p className="text-[#C8CCD4] leading-[1.5]">
                  Gespeichertes Wissen, persönliche Erinnerungen, Widerspruchs- & Logikprüfung,
                  Wahrheitssperre, Schnappschüsse und alle 36 Selbsttests funktionieren ohne Internet.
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
              className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3"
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
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
                />
                <select
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value as KnowledgeDomain)}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[14px] text-[#F0ECE6] focus:outline-none focus:border-[#B92531]/60"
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
                className="w-full rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
              />

              <div className="grid gap-3 sm:grid-cols-3">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as EpistemicCategory)}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[13.5px] text-[#F0ECE6] focus:outline-none focus:border-[#B92531]/60"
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
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[13.5px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
                />
                <label className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#C8CCD4]">
                  <span className="tabular-nums whitespace-nowrap">Sicherheit: {newConfidence}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={newConfidence}
                    onChange={(e) => setNewConfidence(Number(e.target.value))}
                    className="w-20 accent-[#B92531]"
                  />
                </label>
              </div>

              {editingId && (
                <input
                  value={correctionNote}
                  onChange={(e) => setCorrectionNote(e.target.value)}
                  placeholder="Korrekturhinweis (warum wurde der Eintrag geändert?)"
                  className="w-full rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
                />
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-[12px] text-[#7E8592]">
                  {EPISTEMIC_DESCRIPTIONS_DE[newCategory]}
                </span>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] px-4 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#FAF6F6] whitespace-nowrap cursor-pointer shrink-0"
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
                className="flex-1 min-w-[180px] rounded-xl border border-white/[0.09] bg-[#0B0D12] px-3 py-2 text-[13.5px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
              />
              <select
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value as 'all' | KnowledgeDomain)}
                className="rounded-xl border border-white/[0.09] bg-[#0B0D12] px-3 py-2 text-[13px] text-[#E8E4DE]"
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
                className="rounded-xl border border-white/[0.09] bg-[#0B0D12] px-3 py-2 text-[13px] text-[#E8E4DE]"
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
                <div className="rounded-xl border border-white/[0.06] bg-[#0B0D12] p-6 text-center text-[13.5px] text-[#8E95A2]">
                  Keine passenden Wissenseinträge gefunden.
                </div>
              ) : (
                filteredKnowledge.map((entry) => (
                  <article
                    key={entry.id}
                    className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 space-y-2"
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
                          className="text-[#E58E96] hover:underline"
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
                      {entry.revisions && entry.revisions.length > 0 && (
                        <span className="text-sky-300/90">
                          {entry.revisions.length} Revision(en)
                        </span>
                      )}
                    </div>
                    {(() => {
                      const typedRels = getEntryRelations(entry, knowledge).slice(0, 4);
                      if (typedRels.length === 0) return null;
                      return (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {typedRels.map((r) => (
                            <span
                              key={`${r.toId}:${r.type}`}
                              title={r.note || r.targetTitle}
                              className="rounded-md border border-white/[0.07] bg-[#07080B] px-2 py-0.5 text-[11px] text-[#B8BDC7]"
                            >
                              {r.labelDe}: {r.targetTitle}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                  </article>
                ))
              )}
            </div>

            {/* Typed Cross-Domain Relation Builder */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div className="text-[14px] font-semibold text-[#F0ECE6]">
                Typisierte Querverbindung anlegen
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  value={relFromId}
                  onChange={(e) => setRelFromId(e.target.value)}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                >
                  <option value="">Ausgangs-Eintrag …</option>
                  {knowledge.map((k) => (
                    <option key={k.id} value={k.id}>[{k.domain}] {k.title}</option>
                  ))}
                </select>
                <select
                  value={relType}
                  onChange={(e) => setRelType(e.target.value as RelationType)}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                >
                  {(Object.keys(RELATION_LABELS_DE) as RelationType[]).map((rt) => (
                    <option key={rt} value={rt}>{RELATION_LABELS_DE[rt]}</option>
                  ))}
                </select>
                <select
                  value={relToId}
                  onChange={(e) => setRelToId(e.target.value)}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                >
                  <option value="">Ziel-Eintrag …</option>
                  {knowledge.map((k) => (
                    <option key={k.id} value={k.id}>[{k.domain}] {k.title}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={relNote}
                  onChange={(e) => setRelNote(e.target.value)}
                  placeholder="Kurze Begründung (optional)"
                  className="flex-1 rounded-xl border border-white/[0.09] bg-[#07080B] px-3.5 py-2 text-[13px] text-[#F0ECE6]"
                />
                <button
                  type="button"
                  disabled={!relFromId || !relToId || relFromId === relToId}
                  onClick={() => {
                    onAddTypedRelation(relFromId, relToId, relType, relNote.trim() || undefined);
                    setRelNote('');
                  }}
                  className="min-h-[38px] rounded-xl border border-[#B92531]/35 bg-[#A8202B]/18 hover:bg-[#A8202B]/28 disabled:opacity-50 px-4 text-[12.5px] text-[#F2AEB5] whitespace-nowrap cursor-pointer"
                >
                  Verknüpfen
                </button>
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: SELF-LEARNING */}
        {tab === 'learning' && (
          <div className="space-y-6">
            {/* Add & run learning tasks */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                    Autonomer Lernplan & geprüfter Wissenserwerb
                  </h2>
                  <p className="text-[13px] text-[#8E95A2]">
                    Priorisiert offene Lücken, verhindert Duplikate, verknüpft neues Wissen automatisch
                    und respektiert das tägliche API-Budget.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[12px] text-[#E58E96] whitespace-nowrap">
                  <span>Tagesbudget: {activeBudget.callsUsedToday} / {activeBudget.dailyLimit} heute</span>
                  <select
                    aria-label="Tageslimit wählen"
                    value={activeBudget.dailyLimit}
                    onChange={(e) => onSetDailyLimit(Number(e.target.value))}
                    className="rounded-lg border border-white/[0.1] bg-[#07080B] px-2 py-1 text-[11.5px] text-[#F0ECE6]"
                  >
                    <option value={6}>Max 6</option>
                    <option value={8}>Max 8</option>
                    <option value={10}>Max 10</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onSuggestNextStep}
                  className="min-h-[36px] rounded-xl border border-white/[0.1] bg-[#1B1F27] hover:bg-[#252A34] px-3.5 text-[12.5px] text-[#F0ECE6] cursor-pointer"
                >
                  Nächsten Lernschritt vorschlagen
                </button>
                <button
                  type="button"
                  disabled={!isOnline || runningCycle || activeBudget.callsUsedToday >= activeBudget.dailyLimit}
                  onClick={() => {
                    setRunningCycle(true);
                    void onRunControlledCycle().finally(() => setRunningCycle(false));
                  }}
                  className="min-h-[36px] rounded-xl bg-[#A8202B]/18 hover:bg-[#A8202B]/28 border border-[#B92531]/30 disabled:opacity-50 px-3.5 inline-flex items-center gap-1.5 text-[12.5px] text-[#F2AEB5] cursor-pointer"
                >
                  {runningCycle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  Kontrollierter Lernschritt (max. 2)
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <select
                  value={taskDomain}
                  onChange={(e) => setTaskDomain(e.target.value as KnowledgeDomain)}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[13.5px] text-[#F0ECE6]"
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
                  className="flex-1 rounded-xl border border-white/[0.09] bg-[#07080B] px-3.5 py-2.5 text-[14px] text-[#F0ECE6] placeholder:text-[#666D7A] focus:outline-none focus:border-[#B92531]/60"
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
                  className="min-h-[42px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] px-4 text-[13.5px] font-medium text-[#FAF6F6] whitespace-nowrap cursor-pointer"
                >
                  Merken
                </button>
              </div>

              <div className="space-y-2 pt-1">
                {sortedTasks.length === 0 ? (
                  <div className="text-[13px] text-[#7E8592]">
                    Noch keine offenen Lernaufgaben. Lege oben eine Frage an oder lasse einen Schritt vorschlagen.
                  </div>
                ) : (
                  sortedTasks.map((task) => (
                    <div
                      key={task.id}
                      className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[#8E95A2] flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>{task.domain}</span>
                          <span>
                            ·{' '}
                            {task.status === 'done'
                              ? 'Gelernt'
                              : task.status === 'failed'
                                ? 'Fehlgeschlagen'
                                : 'Offen'}
                          </span>
                          <span>
                            · Prio:{' '}
                            {task.priority === 'high'
                              ? 'Hoch'
                              : task.priority === 'low'
                                ? 'Niedrig'
                                : 'Mittel'}
                          </span>
                          {(task.attempts ?? 0) > 0 && <span>· Versuche: {task.attempts}</span>}
                          {task.persistentGap && (
                            <span className="text-amber-300 font-medium">· Hartnäckige Lücke</span>
                          )}
                        </div>
                        <div className="text-[13.5px] text-[#F0ECE6]">{task.question}</div>
                        {task.priorityReason && (
                          <div className="text-[11.5px] text-[#7E8592] mt-0.5">{task.priorityReason}</div>
                        )}
                        {task.errorNote && (
                          <div className="text-[12px] text-rose-300 mt-0.5">{task.errorNote}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {task.status !== 'done' && (
                          <button
                            type="button"
                            disabled={!isOnline || runningTaskId === task.id || activeBudget.callsUsedToday >= activeBudget.dailyLimit}
                            onClick={() => void handleExecuteTask(task.id)}
                            className="min-h-[36px] rounded-lg bg-[#A8202B]/18 hover:bg-[#A8202B]/28 border border-[#B92531]/30 disabled:opacity-50 px-3 inline-flex items-center gap-1.5 text-[12.5px] text-[#F2AEB5] cursor-pointer"
                          >
                            {runningTaskId === task.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            {isOnline ? 'Prüfen & lernen' : 'Offline'}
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

            {/* Comprehension & Knowledge Verification Quiz */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Verständnis- & Wissenstest
              </h2>
              <p className="text-[12.5px] text-[#8E95A2]">
                Prüft gespeichertes Wissen mit eigenen Verständnisfragen. Bestandene Tests verlängern
                das Wiederholungsintervall; Fehler setzen es auf 1 Tag zurück und erzeugen einen Korrektur-Eintrag.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <select
                  value={quizEntryId}
                  onChange={(e) => {
                    setQuizEntryId(e.target.value);
                    setActiveQuiz(null);
                    setQuizAnswer('');
                  }}
                  className="flex-1 rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2.5 text-[13.5px] text-[#F0ECE6]"
                >
                  <option value="">Wissenseintrag auswählen …</option>
                  {knowledge.map((k) => (
                    <option key={k.id} value={k.id}>
                      [{k.domain}] {k.title} ({k.masteryScore ?? 0} %)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!isOnline || !quizEntryId || quizBusy || activeBudget.callsUsedToday >= activeBudget.dailyLimit}
                  onClick={() => {
                    if (!quizEntryId) return;
                    setQuizBusy(true);
                    setLastQuizResult(null);
                    void onGenerateQuiz(quizEntryId)
                      .then((q) => {
                        if (q) setActiveQuiz({ entryId: quizEntryId, ...q });
                      })
                      .finally(() => setQuizBusy(false));
                  }}
                  className="min-h-[42px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-50 px-4 text-[13.5px] font-medium text-[#FAF6F6] whitespace-nowrap cursor-pointer"
                >
                  {quizBusy ? 'Lädt …' : 'Testfrage erzeugen'}
                </button>
              </div>
              {activeQuiz && (
                <div className="rounded-xl border border-white/[0.08] bg-[#07080B] p-3.5 space-y-2.5">
                  <div className="text-[13.5px] font-medium text-[#F0ECE6]">{activeQuiz.question}</div>
                  <textarea
                    value={quizAnswer}
                    onChange={(e) => setQuizAnswer(e.target.value)}
                    rows={3}
                    placeholder="Antwort eingeben …"
                    className="w-full rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13.5px] text-[#F0ECE6]"
                  />
                  <button
                    type="button"
                    disabled={!isOnline || quizBusy || quizAnswer.trim().length < 3}
                    onClick={() => {
                      setQuizBusy(true);
                      void onEvaluateQuiz(
                        activeQuiz.entryId,
                        activeQuiz.question,
                        activeQuiz.expectedPoints,
                        quizAnswer
                      )
                        .then((rec) => {
                          if (rec) {
                            setLastQuizResult(rec);
                            setActiveQuiz(null);
                            setQuizAnswer('');
                          }
                        })
                        .finally(() => setQuizBusy(false));
                    }}
                    className="min-h-[38px] rounded-xl bg-[#A8202B]/20 hover:bg-[#A8202B]/30 border border-[#B92531]/35 disabled:opacity-50 px-4 text-[13px] text-[#F2AEB5] cursor-pointer"
                  >
                    {quizBusy ? 'Wird geprüft …' : 'Antwort bewerten'}
                  </button>
                </div>
              )}
              {lastQuizResult && (
                <div className="rounded-xl border border-white/[0.08] bg-[#07080B] p-3 text-[13px] space-y-1">
                  <div className={lastQuizResult.outcome === 'passed' ? 'text-emerald-300 font-medium' : lastQuizResult.outcome === 'partial' ? 'text-amber-300 font-medium' : 'text-rose-300 font-medium'}>
                    Ergebnis: {lastQuizResult.outcome === 'passed' ? 'Bestanden' : lastQuizResult.outcome === 'partial' ? 'Teilweise' : 'Nicht bestanden'} ({lastQuizResult.score} %)
                  </div>
                  <div className="text-[#E8E4DE]">{lastQuizResult.feedback}</div>
                  {lastQuizResult.mistakeAnalysis && (
                    <div className="text-rose-200/90 text-[12.5px]">Fehleranalyse: {lastQuizResult.mistakeAnalysis}</div>
                  )}
                  {lastQuizResult.correctionHint && (
                    <div className="text-emerald-200/90 text-[12.5px]">Korrektur: {lastQuizResult.correctionHint}</div>
                  )}
                </div>
              )}
              {quizzes.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[12px] text-[#8E95A2]">Letzte Testergebnisse ({quizzes.length})</div>
                  {quizzes.slice(0, 5).map((q) => (
                    <div key={q.id} className="rounded-lg border border-white/[0.05] bg-[#07080B] px-3 py-2 text-[12.5px] flex items-center justify-between gap-2">
                      <span className="text-[#E8E4DE] truncate">{q.entryTitle}</span>
                      <span className={q.outcome === 'passed' ? 'text-emerald-300 shrink-0' : q.outcome === 'partial' ? 'text-amber-300 shrink-0' : 'text-rose-300 shrink-0'}>
                        {q.score} % · {formatDateDe(q.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Prioritized Learning Goals (3.0) */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                    Priorisierte Lernziele (3.0)
                  </h2>
                  <p className="text-[12.5px] text-[#8E95A2]">
                    Bewertet Lücken lokal nach Wichtigkeit und Dringlichkeit (0 API-Kosten).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSuggestGoals}
                  className="min-h-[36px] rounded-xl border border-[#B92531]/35 bg-[#A8202B]/18 hover:bg-[#A8202B]/28 px-3.5 text-[12.5px] text-[#F2AEB5] whitespace-nowrap cursor-pointer"
                >
                  Lernziele vorschlagen
                </button>
              </div>
              {goals.length === 0 ? (
                <div className="text-[13px] text-[#7E8592]">
                  Noch keine Lernziele angelegt — oben Vorschläge anhand deiner Wissenslücken berechnen.
                </div>
              ) : (
                <div className="space-y-2">
                  {goals.map((g) => (
                    <div key={g.id} className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12.5px] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-medium text-[#F0ECE6]">
                          {g.title}{' '}
                          <span className="text-[11px] font-normal text-[#E58E96]">
                            · {g.status === 'completed' ? 'Erreicht' : g.status === 'paused' ? 'Pausiert' : 'Aktiv'}
                          </span>
                        </div>
                        <div className="text-[#9A9FA9]">{g.rationale}</div>
                        <div className="text-[11px] text-[#7E8592]">
                          Wichtigkeit {g.importanceScore}/100 · Dringlichkeit {g.urgencyScore}/100 · Aufwand ca. {g.estimatedApiCalls} Aufruf(e)
                          {g.relatedDomains.length > 0 ? ` · Verknüpft: ${g.relatedDomains.join(', ')}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {g.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => onUpdateGoalStatus(g.id, 'paused')}
                            className="min-h-[30px] rounded-lg border border-white/[0.1] bg-[#1E222B] px-2.5 text-[11.5px] text-[#D2CEC8] cursor-pointer"
                          >
                            Pausieren
                          </button>
                        ) : g.status === 'paused' ? (
                          <button
                            type="button"
                            onClick={() => onUpdateGoalStatus(g.id, 'active')}
                            className="min-h-[30px] rounded-lg border border-[#B92531]/35 bg-[#A8202B]/15 px-2.5 text-[11.5px] text-[#F2AEB5] cursor-pointer"
                          >
                            Aktivieren
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Cognitive Intelligence 3.0 Transfer, Contradiction & Self-Critique Verification */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Erweiterte Selbstüberprüfung (Transfer, Widerspruch & Selbstkritik)
              </h2>
              <p className="text-[12.5px] text-[#8E95A2]">
                Prüft Verständnis an neuen Aufgaben, deckt eingebaute Denkfehler auf oder überprüft eigene Erklärungen kritisch (im Tagesbudget enthalten).
              </p>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <select
                  value={verMode}
                  onChange={(e) => {
                    setVerMode(e.target.value as typeof verMode);
                    setActiveVerTask(null);
                    setVerAnswer('');
                  }}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                >
                  <option value="transfer">{VERIFICATION_MODE_LABELS_DE.transfer}</option>
                  <option value="comprehension">{VERIFICATION_MODE_LABELS_DE.comprehension}</option>
                  <option value="hypothesis-check">{VERIFICATION_MODE_LABELS_DE['hypothesis-check']}</option>
                  <option value="contradiction">{VERIFICATION_MODE_LABELS_DE.contradiction}</option>
                  <option value="self-critique">{VERIFICATION_MODE_LABELS_DE['self-critique']}</option>
                </select>
                <select
                  value={verEntryId}
                  onChange={(e) => {
                    setVerEntryId(e.target.value);
                    setActiveVerTask(null);
                    setVerAnswer('');
                  }}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6] sm:col-span-2"
                >
                  <option value="">Wissenseintrag auswählen …</option>
                  {knowledge.map((k) => (
                    <option key={k.id} value={k.id}>[{k.domain}] {k.title}</option>
                  ))}
                </select>
              </div>
              {verMode !== 'self-critique' && (
                <button
                  type="button"
                  disabled={!isOnline || !verEntryId || verBusy || activeBudget.callsUsedToday >= activeBudget.dailyLimit}
                  onClick={() => {
                    if (!verEntryId) return;
                    setVerBusy(true);
                    setLastVerResult(null);
                    void onGenerateVerification(verEntryId, verMode)
                      .then((res) => {
                        if (res) setActiveVerTask({ entryId: verEntryId, mode: verMode, ...res });
                      })
                      .finally(() => setVerBusy(false));
                  }}
                  className="min-h-[38px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-50 px-4 text-[13px] font-medium text-[#FAF6F6] whitespace-nowrap cursor-pointer"
                >
                  {verBusy ? 'Lädt …' : 'Prüfaufgabe erzeugen'}
                </button>
              )}
              {(activeVerTask || (verMode === 'self-critique' && verEntryId)) && (
                <div className="rounded-xl border border-white/[0.08] bg-[#07080B] p-3.5 space-y-2.5">
                  {activeVerTask && (
                    <div className="text-[13.5px] font-medium text-[#F0ECE6]">{activeVerTask.prompt}</div>
                  )}
                  <textarea
                    value={verAnswer}
                    onChange={(e) => setVerAnswer(e.target.value)}
                    rows={3}
                    placeholder={
                      verMode === 'self-critique'
                        ? 'Eigene Erklärung eingeben, die kritisch geprüft werden soll …'
                        : 'Lösung oder Korrektur eingeben …'
                    }
                    className="w-full rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13.5px] text-[#F0ECE6]"
                  />
                  <button
                    type="button"
                    disabled={!isOnline || verBusy || verAnswer.trim().length < 5 || activeBudget.callsUsedToday >= activeBudget.dailyLimit}
                    onClick={() => {
                      const targetId = activeVerTask?.entryId || verEntryId;
                      if (!targetId) return;
                      setVerBusy(true);
                      void onEvaluateVerification(
                        targetId,
                        activeVerTask?.mode || 'self-critique',
                        activeVerTask?.prompt || 'Eigene Erklärung kritisch überprüfen',
                        activeVerTask?.expectedPoints || [],
                        verAnswer
                      )
                        .then((rec) => {
                          if (rec) {
                            setLastVerResult(rec);
                            setActiveVerTask(null);
                            setVerAnswer('');
                          }
                        })
                        .finally(() => setVerBusy(false));
                    }}
                    className="min-h-[38px] rounded-xl border border-[#B92531]/35 bg-[#A8202B]/20 hover:bg-[#A8202B]/30 disabled:opacity-50 px-4 text-[13px] text-[#F2AEB5] cursor-pointer"
                  >
                    {verBusy ? 'Wird geprüft …' : 'Selbstüberprüfung auswerten'}
                  </button>
                </div>
              )}
              {lastVerResult && (
                <div className="rounded-xl border border-white/[0.08] bg-[#07080B] p-3 text-[12.5px] space-y-1">
                  <div className={lastVerResult.outcome === 'passed' ? 'text-emerald-300 font-medium' : lastVerResult.outcome === 'partial' ? 'text-amber-300 font-medium' : 'text-rose-300 font-medium'}>
                    {VERIFICATION_MODE_LABELS_DE[lastVerResult.mode]}: {lastVerResult.score} % · Transfer {lastVerResult.transferScore ?? lastVerResult.score} %
                  </div>
                  <div className="text-[#E8E4DE]">{lastVerResult.reasoningCheck}</div>
                  {lastVerResult.contradictionsFound.length > 0 && (
                    <div className="text-rose-200/90">
                      Widersprüche: {lastVerResult.contradictionsFound.join(' · ')}
                    </div>
                  )}
                  {lastVerResult.correctionHint && (
                    <div className="text-emerald-200/90">Korrektur: {lastVerResult.correctionHint}</div>
                  )}
                </div>
              )}
              {verifications.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[12px] text-[#8E95A2]">Letzte Überprüfungen ({verifications.length})</div>
                  {verifications.slice(0, 4).map((v) => (
                    <div key={v.id} className="rounded-lg border border-white/[0.05] bg-[#07080B] px-3 py-2 text-[12px] flex items-center justify-between gap-2">
                      <span className="text-[#E8E4DE] truncate">
                        [{VERIFICATION_MODE_LABELS_DE[v.mode]}] {v.entryTitle}
                      </span>
                      <span className={v.outcome === 'passed' ? 'text-emerald-300 shrink-0' : v.outcome === 'partial' ? 'text-amber-300 shrink-0' : 'text-rose-300 shrink-0'}>
                        {v.score} %
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Leonie 4.2: Scientific Understanding, Hypotheses & Research Questions */}
            <section className="rounded-2xl border border-violet-500/25 bg-[#0B0D12] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
                    <FlaskConical className="h-4 w-4 text-violet-400" />
                    Wissenschaftliches Denken, Hypothesen & Forschung (Modul 4.2)
                  </h2>
                  <p className="text-[12.5px] text-[#8E95A2] max-w-2xl">
                    Verbindet Fachgebiete kausal (Warum & Wie), trennt Erkenntnisstufen sauber, prüft Hypothesen gegen reale Belege und leitet aus Wissenslücken neue Forschungsfragen ab.
                  </p>
                </div>
                {onAdoptResearchGoals && derivedResearchQuestions.length > 0 && (
                  <button
                    type="button"
                    onClick={onAdoptResearchGoals}
                    className="rounded-xl border border-violet-500/35 bg-violet-500/15 hover:bg-violet-500/25 px-3 py-1.5 text-[12px] font-medium text-violet-200 cursor-pointer"
                  >
                    Forschungsfragen als Lernziele übernehmen ({derivedResearchQuestions.length})
                  </button>
                )}
              </div>

              {/* Cross-domain causal synthesis */}
              {crossSynthesis.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[12px] font-medium text-[#C8CCD4]">
                    Erkannte fachübergreifende Kausalketten ({crossSynthesis.length})
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {crossSynthesis.map((item) => (
                      <div
                        key={`${item.fromDomain}-${item.toDomain}`}
                        className="rounded-xl border border-white/[0.06] bg-[#07080B] p-2.5 text-[11.5px] space-y-1"
                      >
                        <div className="font-medium text-violet-300">
                          {item.fromDomain} ↔ {item.toDomain} · {item.verifiedCount} verifizierte Stützen
                        </div>
                        <div className="text-[#C8CCD4] leading-snug">{item.causalExplanationDe}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Derived research questions from real gaps */}
              {derivedResearchQuestions.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[12px] font-medium text-[#C8CCD4]">
                    Abgeleitete Forschungsfragen aus echten Wissenslücken
                  </div>
                  <div className="space-y-1.5">
                    {derivedResearchQuestions.slice(0, 3).map((rq) => (
                      <div
                        key={rq.id}
                        className="rounded-xl border border-white/[0.06] bg-[#07080B] px-3 py-2 text-[12px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#F0ECE6]">[{rq.domain}] {rq.question}</span>
                          <span className="text-[11px] font-mono text-amber-300 shrink-0">{rq.urgencyScore}/100</span>
                        </div>
                        <div className="text-[11px] text-[#8E95A2]">{rq.rationaleDe}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Hypothesis Workbench */}
              {onCreateHypothesis && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!hypTitle.trim() || !hypClaim.trim()) {
                      onToast('Bitte Titel und Erklärungsansatz für die Hypothese eingeben.');
                      return;
                    }
                    onCreateHypothesis({
                      title: hypTitle.trim(),
                      claimDe: hypClaim.trim(),
                      domain: hypDomain,
                      falsificationCriteria:
                        hypFalsification.trim() || 'Widerlegung durch mindestens einen verifizierten Gegenbeleg oder Messwert.',
                      supportingEntryIds: hypRefId ? [hypRefId] : [],
                    });
                    setHypTitle('');
                    setHypClaim('');
                    setHypFalsification('');
                    setHypRefId('');
                  }}
                  className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 space-y-2.5"
                >
                  <div className="text-[12.5px] font-medium text-[#F0ECE6]">
                    Neue überprüfbare Hypothese formulieren
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={hypTitle}
                      onChange={(e) => setHypTitle(e.target.value)}
                      placeholder="Kurztitel der Hypothese …"
                      className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1.5 text-[12.5px] text-[#F0ECE6] sm:col-span-2"
                    />
                    <select
                      value={hypDomain}
                      onChange={(e) => setHypDomain(e.target.value as KnowledgeDomain)}
                      className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1.5 text-[12.5px] text-[#F0ECE6]"
                    >
                      {CORE_SCIENCE_DOMAINS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    value={hypClaim}
                    onChange={(e) => setHypClaim(e.target.value)}
                    rows={2}
                    placeholder="Überprüfbarer Erklärungsansatz (Warum & Wie) …"
                    className="w-full rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1.5 text-[12.5px] text-[#F0ECE6]"
                  />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={hypFalsification}
                      onChange={(e) => setHypFalsification(e.target.value)}
                      placeholder="Falsifikationskriterium (Wann wäre sie falsch?) …"
                      className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1.5 text-[12px] text-[#F0ECE6]"
                    />
                    <select
                      value={hypRefId}
                      onChange={(e) => setHypRefId(e.target.value)}
                      className="rounded-lg border border-white/[0.09] bg-[#07080B] px-2.5 py-1.5 text-[12px] text-[#F0ECE6]"
                    >
                      <option value="">Optional: Stützender Wissenseintrag …</option>
                      {knowledge.slice(0, 25).map((k) => (
                        <option key={k.id} value={k.id}>[{k.domain}] {k.title}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="min-h-[34px] rounded-xl bg-violet-500/25 hover:bg-violet-500/35 border border-violet-500/40 px-3.5 text-[12.5px] font-medium text-violet-200 cursor-pointer"
                  >
                    Hypothese anlegen & lokal prüfen
                  </button>
                </form>
              )}

              {/* Stored Hypotheses list */}
              {hypothesisEntries.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[12px] font-medium text-[#C8CCD4]">
                    Gespeicherte Hypothesen ({hypothesisEntries.length})
                  </div>
                  {hypothesisEntries.slice(0, 4).map((h) => {
                    const tier = classifyScientificTier(h);
                    const testStatus = h.scientificMeta?.hypothesisTestStatus ?? 'untested';
                    return (
                      <div
                        key={h.id}
                        className="rounded-xl border border-white/[0.06] bg-[#07080B] p-2.5 text-[12px] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-medium text-[#F0ECE6] flex flex-wrap items-center gap-2">
                            <span>[{h.domain}] {h.title}</span>
                            <span className="rounded px-1.5 py-0.5 text-[10px] border border-violet-500/30 bg-violet-500/15 text-violet-200">
                              {SCIENTIFIC_TIER_LABELS_DE[tier]} · {testStatus}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#9A9FA9] truncate">{h.content}</div>
                        </div>
                        {onVerifyHypothesis && (
                          <button
                            type="button"
                            onClick={() => onVerifyHypothesis(h.id)}
                            className="rounded-lg border border-white/[0.1] bg-[#1E222B] hover:bg-[#262B36] px-2.5 py-1 text-[11px] text-[#E8E4DE] cursor-pointer shrink-0"
                          >
                            Lokal gegen Belege prüfen
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Scheduled Foreground Review Check */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Langzeit-Wiederholung (fällige Prüfungen)
              </h2>
              <p className="text-[12.5px] text-[#8E95A2]">
                Sortiert nach Spaced-Repetition-Fälligkeit und Prüfstatus. Auf iOS laufen
                Überprüfungen transparent im Vordergrund ohne versteckte Hintergrund-Jobs.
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
                      className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[#8E95A2]">
                          {entry.domain} · {EPISTEMIC_LABELS_DE[entry.category]} · Intervall: {entry.reviewIntervalDays ?? 1} Tg. · Festigung: {entry.masteryScore ?? 0} %
                        </div>
                        <div className="text-[13.5px] text-[#E8E4DE] truncate">{entry.title}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setQuizEntryId(entry.id);
                            setActiveQuiz(null);
                          }}
                          className="min-h-[34px] rounded-lg border border-[#B92531]/30 bg-[#A8202B]/15 px-3 text-[12px] text-[#F2AEB5] whitespace-nowrap cursor-pointer"
                        >
                          Prüfen
                        </button>
                        <button
                          type="button"
                          onClick={() => onMarkReviewed(entry.id)}
                          className="min-h-[34px] rounded-lg border border-white/[0.1] bg-[#1F242D] hover:bg-[#282E3A] px-3 text-[12px] text-[#F0ECE6] whitespace-nowrap cursor-pointer"
                        >
                          Als wiederholt
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Audit Log */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Lernprotokoll (letzte {Math.min(logs.length, 20)} Einträge)
              </h2>
              {logs.length === 0 ? (
                <div className="text-[13px] text-[#7E8592]">Noch keine Lernaktivitäten protokolliert.</div>
              ) : (
                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                  {logs.slice(0, 20).map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-white/[0.05] bg-[#07080B] px-3 py-2 text-[12px] flex items-start justify-between gap-2"
                    >
                      <span className={entry.ok ? 'text-[#E8E4DE]' : 'text-rose-300'}>
                        {entry.message}
                      </span>
                      <span className="text-[#7E8592] whitespace-nowrap shrink-0">
                        {formatDateDe(entry.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Learning Error Log */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">Fehlerprotokoll & Lehren</h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  value={errTopic}
                  onChange={(e) => setErrTopic(e.target.value)}
                  placeholder="Thema"
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
                <input
                  value={errMistake}
                  onChange={(e) => setErrMistake(e.target.value)}
                  placeholder="Was war falsch?"
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
                <input
                  value={errLesson}
                  onChange={(e) => setErrLesson(e.target.value)}
                  placeholder="Was wird künftig besser gemacht?"
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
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
                      className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[13px] space-y-0.5"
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
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                Verbesserungsvorschläge (nur mit deiner Freigabe)
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  value={propTitle}
                  onChange={(e) => setPropTitle(e.target.value)}
                  placeholder="Vorschlag-Titel"
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
                />
                <select
                  value={propArea}
                  onChange={(e) => setPropArea(e.target.value as ImprovementProposal['area'])}
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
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
                  className="rounded-xl border border-white/[0.09] bg-[#07080B] px-3 py-2 text-[13px] text-[#F0ECE6]"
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
                      className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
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
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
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
                    className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[13px]"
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
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                    Automatisierte Funktionstests (22 Prüfungen)
                  </h2>
                  <p className="text-[12.5px] text-[#8E95A2]">
                    Testet Logik, Widersprüche, Wahrheitssperre, Wissenslücken, Duplikatschutz,
                    Spaced Repetition, Tagesbudget, Cross-Domain-Graph, Lernziele, Revisionen,
                    Stufe-3.5-Schreibsperre, Positivliste und Sandbox-Zeitlimits.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onRunSelfTests}
                  className="min-h-[40px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] px-4 text-[13.5px] font-medium text-[#FAF6F6] whitespace-nowrap cursor-pointer"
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
                        className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12.5px]"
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
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-[#F0ECE6] flex items-center gap-2">
                <History className="h-4 w-4 text-[#D93848]" />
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
                  className="flex-1 rounded-xl border border-white/[0.09] bg-[#07080B] px-3.5 py-2.5 text-[13.5px] text-[#F0ECE6]"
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
                      className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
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
                          className="min-h-[34px] rounded-lg border border-[#B92531]/30 bg-[#A8202B]/15 px-3 text-[12px] text-[#F2AEB5] cursor-pointer"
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

            {/* Capability Analysis, Benchmarks & Read-Only Codebase Manifest (Stage 3.0) */}
            <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#F0ECE6]">
                    Fähigkeitsanalyse, Benchmarks & Sandbox-Vertrag (Stufe 3.0 Read-Only)
                  </h2>
                  <p className="text-[12.5px] text-[#8E95A2]">
                    Misst reale Fähigkeiten, bewertet Auswirkungen und bereitet den Vertrag für
                    künftige isolierte Sandbox-Tests vor. In Stufe 3.0 erfolgen keine Code-Änderungen.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onRunBenchmarks}
                    className="min-h-[38px] rounded-xl border border-white/[0.12] bg-[#1B1F27] hover:bg-[#252A34] px-3.5 text-[12.5px] text-[#F0ECE6] whitespace-nowrap cursor-pointer"
                  >
                    Benchmark starten
                  </button>
                  <button
                    type="button"
                    onClick={onAnalyzeCapabilities}
                    className="min-h-[38px] rounded-xl border border-[#B92531]/30 bg-[#A8202B]/15 hover:bg-[#A8202B]/25 px-3.5 text-[12.5px] text-[#F2AEB5] whitespace-nowrap cursor-pointer"
                  >
                    Fähigkeiten analysieren
                  </button>
                </div>
              </div>
              {benchmarks.length > 0 && (
                <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 space-y-2 text-[12.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#F0ECE6]">
                      Letzter Benchmark: {benchmarks[0].baselinePassRate} % bestanden ({benchmarks[0].items.filter((i) => i.passed).length}/{benchmarks[0].items.length})
                    </span>
                    <span className="text-[11px] text-[#8E95A2]">
                      {formatDateDe(benchmarks[0].timestamp)} · 0 API-Kosten
                    </span>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {benchmarks[0].items.map((bi) => (
                      <div key={bi.id} className="text-[11.5px] text-[#C8CCD4] flex items-center gap-1.5">
                        {bi.passed ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="h-3 w-3 text-rose-400 shrink-0" />
                        )}
                        <span className="truncate">{bi.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {capabilityReport.modules.map((m) => (
                  <div key={m.moduleName} className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#F0ECE6]">{m.moduleName}</span>
                      <span className="text-[#E58E96]">{m.metricValue}</span>
                    </div>
                    <div className="text-[#9A9FA9] mt-0.5">{m.summary}</div>
                    <div className="text-[11px] text-[#7E8592] mt-1">Bereich: {m.scope} · Read-Only (Stufe 3.0)</div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12px] text-[#9A9FA9] space-y-1">
                <div className="font-medium text-[#F0ECE6]">Code-Manifest & Schutzrichtlinie ({codebaseManifest.stage})</div>
                <div>
                  {MODULE_POLICY_REGISTRY.length} überwachte Policy-Bereiche · {codebaseManifest.modules.length} Manifest-Module · Schreibzugriff: gesperrt · Freigabe-Schranke: aktiv.
                </div>
              </div>
              {evolutionProposals.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="text-[12px] text-[#8E95A2]">Änderungsentwürfe ({evolutionProposals.length})</div>
                  {evolutionProposals.map((evo) => (
                    <div key={evo.id} className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3 text-[12.5px] space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#F0ECE6]">{evo.title}</span>
                        <span className="text-[11px] text-[#E58E96]">
                          {evo.scope} · Risiko: {evo.riskLevel} · {evo.lifecycleStage}
                        </span>
                      </div>
                      <div className="text-[#9A9FA9]">{evo.evidence}</div>
                      {evo.impact && (
                        <div className="text-[11.5px] text-[#8E95A2]">
                          Impact-Score: {evo.impact.riskScore}/100 · Kern betroffen: {evo.impact.touchesCoreGuarded ? 'Ja (doppelt geschützt)' : 'Nein'} · Sandbox: {evo.sandboxContract?.status ?? 'pending'}
                        </div>
                      )}
                      <div className="text-[11.5px] text-[#7E8592]">
                        Sandbox-Vergleich: {evo.comparison.verdict} (Basis: {evo.comparison.baselineTestsPassed}/{evo.comparison.baselineTestsTotal}) · Schreibsperre 3.0 aktiv
                      </div>
                      {evo.lifecycleStage === 'proposed' && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => onUpdateEvolutionStatus(evo.id, 'approved')}
                            className="min-h-[30px] rounded-lg border border-emerald-500/30 bg-emerald-500/12 px-2.5 text-[11.5px] text-emerald-200 cursor-pointer"
                          >
                            Vormerken
                          </button>
                          <button
                            type="button"
                            onClick={() => onUpdateEvolutionStatus(evo.id, 'rejected')}
                            className="min-h-[30px] rounded-lg border border-rose-500/30 bg-rose-500/12 px-2.5 text-[11.5px] text-rose-200 cursor-pointer"
                          >
                            Ablehnen
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* LEONIE 3.5 – Self-Development & Isolated Sandbox (Tier A active, Tier B prepared) */}
            <SandboxSection
              sandboxState={sandboxState}
              isOnline={isOnline}
              budgetRemaining={Math.max(0, activeBudget.dailyLimit - activeBudget.callsUsedToday)}
              budgetLimit={activeBudget.dailyLimit}
              onRefreshCapabilities={onRefreshSandboxCaps}
              onAnalyzeCodebase={onAnalyzeCodebase}
              onProposeChange={onProposeSandboxChange}
              onRunProposal={onRunSandboxProposal}
              onDeleteProposal={onDeleteSandboxProposal}
              onMarkProposalExported={onMarkSandboxProposalExported}
            />
          </div>
        )}
      </div>
    </div>
  );
}
