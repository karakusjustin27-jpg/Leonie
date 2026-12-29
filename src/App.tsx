import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  AudioLines,
  Menu,
  Plus,
  Sparkles,
  Square,
  WifiOff,
} from 'lucide-react';
import type {
  ActivePanel,
  ChatMessage,
  ChatThread,
  MemoryCategory,
  MemoryItem,
  PersonalitySettings,
  SourceCitation,
  VoiceSettings,
} from './types/leonie';
import type {
  BrainSnapshot,
  EpistemicCategory,
  ImprovementProposal,
  EvolutionChangeProposal,
  KnowledgeDomain,
  KnowledgeEntry,
  LearningBudgetState,
  LearningGoal,
  QuizRecord,
  RelationType,
  SelfTestReport,
  VerificationMode,
  VerificationRecord,
} from './types/brain';
import {
  deleteKnowledgeEntry,
  findRelevantKnowledge,
  integrateLearnedKnowledge,
  loadKnowledge,
  saveKnowledge,
  upsertKnowledgeEntry,
} from './services/brain/knowledgeStore';
import {
  analyzeProblemLocally,
  formatReasoningContextForPrompt,
  needsDeepReasoning,
} from './services/brain/reasoningEngine';
import {
  BRAIN_META_STORAGE_KEY,
  createErrorRecord,
  createImprovementProposal,
  createLearningTask,
  detectKnowledgeGap,
  evaluateQuizAnswer,
  formatKnowledgeGapContext,
  generateQuizForEntry,
  loadBrainMeta,
  runOnlineLearningTask,
  sanitizePendingChatEvidences,
  sanitizePendingEvidenceResolutions,
  type BrainMetaState,
  type GeneratedQuizQuestion,
} from './services/brain/learningEngine';
import {
  appendLearningLog,
  autoLinkKnowledgeEntry,
  canSpendBudget,
  computeTaskPriority,
  isDuplicateLearningTask,
  markTaskAttemptFailure,
  MAX_STEPS_PER_CONTROLLED_CYCLE,
  normalizeBudgetForToday,
  scheduleNextReview,
  spendBudget,
  suggestNextLearningStep,
} from './services/brain/autonomousPlanner';
import {
  analyzeCapabilities,
  buildBrainVersionMeta,
  generateCapabilityProposals,
} from './services/brain/evolutionLab';
import {
  addTypedRelation,
  countTotalTypedRelations,
  ensureSeedCrossDomainRelations,
  formatCrossDomainContext,
} from './services/brain/knowledgeGraph';
import { recomputeGoalStatuses, suggestLearningGoals } from './services/brain/goalPlanner';
import {
  evaluateVerificationAnswer,
  generateVerificationTask,
  type GeneratedVerificationTask,
} from './services/brain/verificationEngine';
import {
  buildCodebaseManifest,
  runCognitiveBenchmarkSuite,
} from './services/brain/benchmarkSuite';
import {
  createBrainSnapshot,
  deleteSnapshot,
  listSnapshots,
  loadLastSelfTest,
  runBrainSelfTests,
  saveLastSelfTest,
  saveSnapshots,
} from './services/brain/safetyGuard';
import {
  executeSandboxRun,
  fetchSandboxCapabilities,
  generateSandboxProposal,
  loadSandboxState,
  runCodebaseAnalysis,
  saveSandboxState,
} from './services/brain/sandboxClient';
import { advanceCompetenceOnEvent, ensureCompetenceRecord } from './services/brain/competenceEngine';
import {
  buildLearningHistorySummary,
  formatLearningHistoryForBrainContext,
} from './services/brain/learningHistory';
import { analyzeKnowledgeGaps, type IdentifiedKnowledgeGap } from './services/brain/autonomousGapDetector';
import { executeAutonomousLearningCycle, type AutonomousCycleResult } from './services/brain/autonomousLearningCycle';
import {
  deriveResearchQuestionsFromGaps,
  formatScientificContextForPrompt,
  formulateHypothesisFromContext,
  verifyHypothesisLocally,
} from './services/brain/scientificSynthesis';
import {
  appendPendingChatEvidences,
  applyChatEvidenceBatchToKnowledge,
  buildBlockedPendingDedupKeys,
  dismissPendingEvidence,
  extractExplicitEntryIds,
  extractLocalChatEvidences,
  resolvePendingEvidenceAssignment,
  restorePendingEvidence,
  shouldInspectChatTurnForEvidence,
  type ChatEvidenceCandidate,
} from './services/brain/chatEvidenceEngine';
import {
  cloneResearchCases,
  persistBrainMetaSafely,
  readAuthoritativeResearchCases,
  sanitizeResearchCases,
  subscribeResearchCases,
  type PersistBrainMetaOptions,
} from './services/brain/pseStore';
import type {
  CodebaseAnalysisReport,
  SandboxChangeProposal,
  SandboxRunReport,
  SandboxRunnerCapabilities,
  SandboxStateSnapshot,
} from './types/sandbox';
import {
  createEmptyThread,
  createId,
  exportAllData,
  loadActiveThreadId,
  loadMemories,
  loadPersonality,
  loadThreads,
  loadVoiceSettings,
  parseImportedBackup,
  saveActiveThreadId,
  saveMemories,
  savePersonality,
  saveThreads,
  saveVoiceSettings,
} from './utils/storage';
import {
  TOPIC_SUGGESTIONS,
  evaluateSafeMath,
  runDeterministicOfflineTool,
} from './utils/topics';
import {
  extractChatEvidenceOnline,
  extractMemoriesInBackground,
  fetchConversationStarter,
  normalizeOnlineEvidenceEvents,
  resolveEnableTools,
  streamChatWithLeonie,
} from './services/chatClient';
import {
  getLoadedLocalModelId,
  inspectCachedWebLLMModels,
  streamLocalWebLLMReply,
} from './services/offline/localModelService';
import { useVisualViewport } from './hooks/useVisualViewport';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis';
import { useSpeechRecognition } from './hooks/useSpeechRecognition';
import { useWakeWord } from './hooks/useWakeWord';
import { usePWAInstall } from './hooks/usePWAInstall';
import { LeonieAvatar, LeonieEcgCover } from './components/LeonieAvatar';
import { Sidebar } from './components/Sidebar';
import { MessageItem } from './components/MessageItem';
import { Composer } from './components/Composer';
import { VoiceModeModal } from './components/VoiceModeModal';
import { MemoryPanel } from './components/MemoryPanel';
import { BrainPanel } from './components/BrainPanel';
import { VoicePanel } from './components/VoicePanel';
import { PersonalityPanel } from './components/PersonalityPanel';
import { OfflinePanel } from './components/OfflinePanel';
import { ConfirmModal, InstallGuideModal } from './components/InstallGuideModal';
import { ChatErrorBoundary } from './components/ChatErrorBoundary';

function createInitialChatState(): { threads: ChatThread[]; activeThreadId: string } {
  const initial = loadThreads();
  const safeThreads = initial.length > 0 ? initial : [createEmptyThread()];
  const savedId = loadActiveThreadId(safeThreads[0].id);
  const activeThreadId = safeThreads.some((t) => t.id === savedId)
    ? savedId
    : safeThreads[0].id;
  return { threads: safeThreads, activeThreadId };
}

export default function App() {
  const initialChatRef = useRef<{ threads: ChatThread[]; activeThreadId: string } | null>(null);
  if (!initialChatRef.current) {
    initialChatRef.current = createInitialChatState();
  }
  const [threads, setThreads] = useState<ChatThread[]>(initialChatRef.current.threads);
  const [activeThreadId, setActiveThreadId] = useState<string>(
    initialChatRef.current.activeThreadId
  );
  const [memories, setMemories] = useState<MemoryItem[]>(() => loadMemories());
  const [personality, setPersonality] = useState<PersonalitySettings>(() => loadPersonality());
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => loadVoiceSettings());

  // Brain v1.0 / 2.0 / 3.0 state — strictly separated from personal memories & chat threads
  const [knowledge, setKnowledge] = useState<KnowledgeEntry[]>(() =>
    ensureSeedCrossDomainRelations(loadKnowledge())
  );
  const knowledgeRef = useRef<KnowledgeEntry[]>(knowledge);
  knowledgeRef.current = knowledge;
  const evidenceQueueRef = useRef<Promise<void>>(Promise.resolve());

  const commitKnowledge = useCallback(
    (
      updater: KnowledgeEntry[] | ((prev: KnowledgeEntry[]) => KnowledgeEntry[])
    ): KnowledgeEntry[] => {
      const current = knowledgeRef.current;
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (next !== current) {
        knowledgeRef.current = next;
        saveKnowledge(next);
        setKnowledge(next);
      }
      return next;
    },
    []
  );

  const [brainMeta, setBrainMeta] = useState(() => loadBrainMeta());
  const brainMetaRef = useRef(brainMeta);
  const [brainSnapshots, setBrainSnapshots] = useState<BrainSnapshot[]>(() => listSnapshots());
  const [lastSelfTest, setLastSelfTest] = useState<SelfTestReport | null>(() => loadLastSelfTest());
  const [sandboxState, setSandboxState] = useState<SandboxStateSnapshot>(() => loadSandboxState());
  const budgetRef = useRef<LearningBudgetState>(normalizeBudgetForToday(brainMeta.budget));

  const commitBrainMeta = useCallback(
    (
      updater: BrainMetaState | ((prev: BrainMetaState) => BrainMetaState),
      options?: PersistBrainMetaOptions
    ): BrainMetaState => {
      const current = brainMetaRef.current;
      const draft = typeof updater === 'function' ? updater(current) : updater;
      const next = persistBrainMetaSafely(draft, options);
      brainMetaRef.current = next;
      budgetRef.current = normalizeBudgetForToday(next.budget);
      setBrainMeta(next);
      return next;
    },
    []
  );

  const [activePanel, setActivePanel] = useState<ActivePanel>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    action: () => void;
  } | null>(null);

  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [starterLoading, setStarterLoading] = useState(false);
  const [loadedLocalModelId, setLoadedLocalModelId] = useState<string | null>(() =>
    getLoadedLocalModelId()
  );
  const [localModelLoading, setLocalModelLoading] = useState(false);
  const [hasCachedLocalModel, setHasCachedLocalModel] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const viewport = useVisualViewport();
  const {
    isOnline,
    serverConfigured,
    serverAudioAvailable,
    activeModel,
    primaryCooldownActive,
    primaryCooldownMinutes,
    refreshHealth,
  } = useOnlineStatus();
  const tts = useSpeechSynthesis(voiceSettings, isOnline);
  const pwa = usePWAInstall();

  // Check honestly if a downloaded WebLLM model exists in CacheStorage (never pretends active until loaded).
  useEffect(() => {
    let active = true;
    void inspectCachedWebLLMModels().then((info) => {
      if (active) {
        setHasCachedLocalModel(info.cachedModelIds.length > 0 || Boolean(info.meta));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Safely mark locally queued memories as synced when internet returns (no duplicates / no loss).
  useEffect(() => {
    if (!isOnline) return;
    setMemories((prev) => {
      const hasPending = prev.some((m) => m.syncStatus === 'pending');
      if (!hasPending) return prev;
      return prev.map((m) =>
        m.syncStatus === 'pending' ? { ...m, syncStatus: 'synced' } : m
      );
    });
  }, [isOnline]);

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const streamAbortRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef(0);
  const lastSendRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const controlledCycleInFlightRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  useEffect(() => {
    if (tts.error) {
      showToast(tts.error);
      tts.clearError();
    }
  }, [tts.error, tts.clearError, showToast]);

  // Persist changes locally
  useEffect(() => {
    saveThreads(threads);
  }, [threads]);

  useEffect(() => {
    saveActiveThreadId(activeThreadId);
  }, [activeThreadId]);

  useEffect(() => {
    saveMemories(memories);
  }, [memories]);

  useEffect(() => {
    savePersonality(personality);
  }, [personality]);

  useEffect(() => {
    saveVoiceSettings(voiceSettings);
  }, [voiceSettings]);

  useEffect(() => {
    saveKnowledge(knowledge);
  }, [knowledge]);

  // Keep refs aligned with committed React state; localStorage writes happen
  // synchronously inside commitBrainMeta / pseStore to prevent stale state overwrites.
  useEffect(() => {
    brainMetaRef.current = brainMeta;
    budgetRef.current = normalizeBudgetForToday(brainMeta.budget);
  }, [brainMeta]);

  // Synchronize direct pseStore writes (create/update/deleteResearchCase) and
  // cross-tab storage changes back into React state immediately.
  useEffect(() => {
    const unsubscribe = subscribeResearchCases((cases) => {
      const nextCases = cloneResearchCases(cases);
      const synced: BrainMetaState = {
        ...brainMetaRef.current,
        researchCases: nextCases,
      };
      brainMetaRef.current = synced;
      setBrainMeta((prev) => ({
        ...prev,
        researchCases: nextCases,
      }));
    });
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key !== BRAIN_META_STORAGE_KEY) return;
      const reloaded = loadBrainMeta();
      brainMetaRef.current = reloaded;
      budgetRef.current = normalizeBudgetForToday(reloaded.budget);
      setBrainMeta(reloaded);
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    saveLastSelfTest(lastSelfTest);
  }, [lastSelfTest]);

  useEffect(() => {
    saveSandboxState(sandboxState);
  }, [sandboxState]);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? threads[0],
    [threads, activeThreadId]
  );

  // Scroll helpers — keeps chat scrolled without ever moving the input bar
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 96;
    stickToBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && el.scrollHeight > el.clientHeight + 120);
  }, []);

  useEffect(() => {
    if (activePanel === 'chat' && stickToBottomRef.current) {
      scrollToBottom('auto');
    }
  }, [activeThread?.messages, activePanel, scrollToBottom]);

  // Keep bottom visible cleanly when iOS keyboard resizes visualViewport
  useEffect(() => {
    if (viewport.keyboardOpen && activePanel === 'chat' && stickToBottomRef.current) {
      const id = window.setTimeout(() => scrollToBottom('auto'), 60);
      return () => window.clearTimeout(id);
    }
  }, [viewport.height, viewport.keyboardOpen, activePanel, scrollToBottom]);

  const getRecentOpeners = useCallback((msgs: ChatMessage[]): string[] => {
    return msgs
      .filter((m) => m.role === 'assistant' && !m.error && m.content)
      .slice(-6)
      .map((m) => m.content.split(/[.!?\n]/)[0]?.trim().slice(0, 60) || '')
      .filter(Boolean);
  }, []);

  const updateThreadMessages = useCallback(
    (threadId: string, updater: (prev: ChatMessage[]) => ChatMessage[], maybeTitle?: string) => {
      setThreads((prev) =>
        prev.map((t) => {
          if (t.id !== threadId) return t;
          const nextMessages = updater(t.messages);
          return {
            ...t,
            title: maybeTitle ?? t.title,
            messages: nextMessages,
            updatedAt: new Date().toISOString(),
          };
        })
      );
    },
    []
  );

  // Defensive helper: updates an assistant message by id, or appends it if missing so valid responses are never lost.
  const patchAssistantMessage = useCallback(
    (
      threadId: string,
      assistantId: string,
      patcher: (existing: ChatMessage) => ChatMessage,
      fallbackOrigin: ChatMessage['origin'] = 'online'
    ) => {
      updateThreadMessages(threadId, (prev) => {
        const exists = prev.some((m) => m.id === assistantId);
        if (exists) {
          return prev.map((m) => {
            if (m.id !== assistantId) return m;
            const safeExisting =
              typeof m.content === 'string' ? m : { ...m, content: String(m.content ?? '') };
            return patcher(safeExisting);
          });
        }
        const created: ChatMessage = patcher({
          id: assistantId,
          role: 'assistant',
          content: '',
          createdAt: new Date().toISOString(),
          origin: fallbackOrigin,
          isStreaming: false,
        });
        return [...prev, created];
      });
    },
    [updateThreadMessages]
  );

  const runChatToBrainEvidencePipeline = useCallback(
    (userText: string, replyText: string, turnId: string, allowOnline: boolean): Promise<void> => {
      const run = async () => {
        if (!shouldInspectChatTurnForEvidence(userText, replyText)) return;

        const baseKnowledge = knowledgeRef.current;
        const combinedText = `${userText}\n${replyText}`;
        const explicitIds = extractExplicitEntryIds(combinedText, baseKnowledge);
        const namedEntryIdFallback = explicitIds.length === 1 ? explicitIds[0] : undefined;

        let candidates: ChatEvidenceCandidate[] = [];
        let usedLocalFallback = false;
        let shouldRunLocalFallback = !allowOnline;

        if (allowOnline) {
          const relevant = findRelevantKnowledge(combinedText, baseKnowledge, 28);
          const relevantIds = new Set(relevant.map((e) => e.id));
          const remainder = baseKnowledge.filter((e) => !relevantIds.has(e.id));
          const candidatePool = [...relevant, ...remainder].slice(0, 28);

          const onlineEv = await extractChatEvidenceOnline(
            userText,
            replyText,
            candidatePool.map((k) => ({ id: k.id, title: k.title, domain: k.domain }))
          );

          if (onlineEv === null) {
            usedLocalFallback = true;
            shouldRunLocalFallback = true;
          } else if (onlineEv.detected === true) {
            const rawList = normalizeOnlineEvidenceEvents(onlineEv);
            shouldRunLocalFallback = false;

            candidates = rawList.map((item): ChatEvidenceCandidate => ({
              detected: true,
              eventType: item.eventType,
              explicitEntryId: item.explicitEntryId || namedEntryIdFallback,
              topicHint: item.topicHint || `${userText}\n${replyText.slice(0, 400)}`,
              fallbackContext: combinedText,
              summaryDe: item.summaryDe || 'Fachliche Evidenz aus Chat',
              score: item.score,
              mistake: item.mistake,
              correction: item.correction,
              turnId,
              ...(item.stage ? { stage: item.stage } : {}),
              ...(item.validationVerdict ? { validationVerdict: item.validationVerdict } : {}),
              ...(item.validationMethod ? { validationMethod: item.validationMethod } : {}),
              ...(item.errorOrigin ? { errorOrigin: item.errorOrigin } : {}),
              ...(item.validationChecks ? { validationChecks: item.validationChecks } : {}),
              ...(item.transferRelation ? { transferRelation: item.transferRelation } : {}),
            }));
          } else if (onlineEv.degraded === true) {
            usedLocalFallback = true;
            shouldRunLocalFallback = true;
          } else {
            usedLocalFallback = false;
            shouldRunLocalFallback = false;
          }
        }

        if (shouldRunLocalFallback && candidates.length === 0) {
          candidates = extractLocalChatEvidences(userText, replyText, knowledgeRef.current, {
            explicitEntryId: namedEntryIdFallback,
            turnId,
          });
        }

        if (candidates.length === 0) {
          if (usedLocalFallback) {
            commitBrainMeta((prev) => ({
              ...prev,
              logs: appendLearningLog(
                prev.logs,
                'task-deduped',
                'Chat-Evidenz: Online-Extraktion nicht verfügbar, lokaler Fallback fand kein eindeutiges Fachereignis.',
                true
              ),
            }));
          }
          return;
        }

        let batchResult: ReturnType<typeof applyChatEvidenceBatchToKnowledge> | null = null;
        commitKnowledge((prev) => {
          batchResult = applyChatEvidenceBatchToKnowledge(prev, candidates);
          return batchResult.appliedResults.length > 0 ? batchResult.entries : prev;
        });

        if (!batchResult) return;
        const resultSummary = batchResult as ReturnType<typeof applyChatEvidenceBatchToKnowledge>;

        const pendingIncoming = resultSummary.rejectedResults
          .map((r) => r.pendingCandidate)
          .filter((p): p is NonNullable<typeof p> => Boolean(p));

        if (resultSummary.appliedResults.length > 0 || resultSummary.rejectedResults.length > 0) {
          commitBrainMeta((prev) => {
            let nextLogs = prev.logs;
            for (const applied of resultSummary.appliedResults) {
              nextLogs = appendLearningLog(
                nextLogs,
                applied.eventType === 'mistake' ? 'failed' : 'learned',
                `Chat-Evidenz (${applied.eventType}, ${applied.evidenceId || 'ID'}): „${applied.entryTitle}“ (${applied.entryId}) — ${applied.levelBefore}→${applied.levelAfter}`,
                applied.eventType !== 'mistake',
                undefined,
                applied.entryId
              );
            }
            const blockedKeys = buildBlockedPendingDedupKeys(prev.pendingEvidenceResolutions);
            const mergedPending =
              pendingIncoming.length > 0
                ? appendPendingChatEvidences(prev.pendingChatEvidences, pendingIncoming, 40, blockedKeys)
                : { items: prev.pendingChatEvidences ?? [], added: [] };
            for (const rej of resultSummary.rejectedResults) {
              const pevTag = rej.pendingCandidate?.id ? `, Pending-ID: ${rej.pendingCandidate.id}` : '';
              nextLogs = appendLearningLog(
                nextLogs,
                'task-deduped',
                `Chat-Evidenz nicht zugeordnet (${rej.eventType || 'unbekannt'}, ${rej.assignmentStatus}${pevTag}): ${rej.reasonDe}`,
                true
              );
            }
            return {
              ...prev,
              logs: nextLogs,
              pendingChatEvidences: mergedPending.items,
            };
          });
        }
      };

      const queued = evidenceQueueRef.current.then(run, run);
      evidenceQueueRef.current = queued.catch(() => {});
      return queued;
    },
    [commitBrainMeta, commitKnowledge]
  );

  // Core send function used by both text chat and Voice Conversation Mode
  const sendMessageText = useCallback(
    async (
      rawText: string,
      opts?: { voiceMode?: boolean; autoSpeakOverride?: boolean }
    ): Promise<string | null> => {
      const text = rawText.trim();
      if (!text || !activeThread) return null;

      // Ignore accidental rapid double-taps / duplicate Enter submits with identical text.
      const nowMs = Date.now();
      if (
        lastSendRef.current.text === text &&
        nowMs - lastSendRef.current.at < 700
      ) {
        return null;
      }
      lastSendRef.current = { text, at: nowMs };

      const requestId = ++activeRequestIdRef.current;

      tts.unlock();
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
        streamAbortRef.current = null;
      }
      if (!opts?.voiceMode) {
        tts.stop();
      }

      const threadId = activeThread.id;
      const shouldRename = activeThread.messages.length === 0 || activeThread.title === 'Neuer Chat';
      const nextTitle = shouldRename
        ? text.length > 38
          ? `${text.slice(0, 38).trim()} …`
          : text
        : undefined;

      const userMsg: ChatMessage = {
        id: createId('msg'),
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
      };

      const assistantId = createId('msg');
      const assistantPlaceholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
        origin: isOnline ? 'online' : loadedLocalModelId ? 'local-llm' : 'offline-tool',
        isStreaming: true,
      };

      const priorHistory = activeThread.messages
        .filter((m) => !m.error && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));
      const recentOpeners = getRecentOpeners(activeThread.messages);

      stickToBottomRef.current = true;
      // Remove any trailing empty streaming placeholder from a superseded request so no ghost bubbles remain.
      updateThreadMessages(
        threadId,
        (prev) => {
          const cleaned = prev.filter(
            (m) => !(m.role === 'assistant' && m.isStreaming && !m.content.trim())
          );
          return [...cleaned, userMsg, assistantPlaceholder];
        },
        nextTitle
      );
      setInput('');
      setIsStreaming(true);

      // OFFLINE PATH: safe calculator & explicit local tools FIRST, then real local WebLLM model (never fake AI!)
      if (!isOnline) {
        const directMath = evaluateSafeMath(text);
        if (directMath) {
          const reply = directMath.ok
            ? `Lokal berechnet: ${directMath.formatted}`
            : directMath.error;
          patchAssistantMessage(
            threadId,
            assistantId,
            (m) => ({
              ...m,
              content: reply,
              isStreaming: false,
              origin: 'offline-tool',
            }),
            'offline-tool'
          );
          setIsStreaming(false);
          setStreamStatus(null);
          if ((opts?.autoSpeakOverride ?? voiceSettings.autoSpeak) && !opts?.voiceMode) {
            tts.speak(reply, assistantId);
          }
          return reply;
        }

        if (loadedLocalModelId) {
          const localCtrl = new AbortController();
          streamAbortRef.current = localCtrl;
          setStreamStatus('Lokales Modell antwortet …');
          try {
            const full = await new Promise<string>((resolve, reject) => {
              if (localCtrl.signal.aborted) {
                reject(new DOMException('Abgebrochen', 'AbortError'));
                return;
              }
              const onAbort = () => reject(new DOMException('Abgebrochen', 'AbortError'));
              localCtrl.signal.addEventListener('abort', onAbort, { once: true });
              streamLocalWebLLMReply(
                [...priorHistory, { role: 'user', content: text }],
                (chunk) => {
                  if (localCtrl.signal.aborted || activeRequestIdRef.current !== requestId) return;
                  patchAssistantMessage(
                    threadId,
                    assistantId,
                    (m) => ({ ...m, content: m.content + chunk, isStreaming: true }),
                    'local-llm'
                  );
                },
                { memories, personality }
              ).then(
                (val) => {
                  localCtrl.signal.removeEventListener('abort', onAbort);
                  resolve(val);
                },
                (err) => {
                  localCtrl.signal.removeEventListener('abort', onAbort);
                  reject(err);
                }
              );
            });
            if (localCtrl.signal.aborted || activeRequestIdRef.current !== requestId) {
              throw new DOMException('Abgebrochen', 'AbortError');
            }
            const cleanFull = full.trim() || 'Keine Antwort erhalten.';
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({
                ...m,
                content: cleanFull,
                isStreaming: false,
                origin: 'local-llm',
              }),
              'local-llm'
            );
            setIsStreaming(false);
            setStreamStatus(null);
            if ((opts?.autoSpeakOverride ?? voiceSettings.autoSpeak) && !opts?.voiceMode && cleanFull) {
              tts.speak(cleanFull, assistantId);
            }
            await runChatToBrainEvidencePipeline(text, cleanFull, assistantId, false);
            return cleanFull;
          } catch (err) {
            const isCurrent = activeRequestIdRef.current === requestId;
            if (err instanceof DOMException && err.name === 'AbortError') {
              if (isCurrent) {
                patchAssistantMessage(
                  threadId,
                  assistantId,
                  (m) => ({
                    ...m,
                    content: m.content.trim() || 'Antwort abgebrochen.',
                    isStreaming: false,
                  }),
                  'local-llm'
                );
              } else {
                updateThreadMessages(threadId, (prev) =>
                  prev
                    .map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
                    .filter((m) => !(m.id === assistantId && !m.content.trim()))
                );
              }
              return null;
            }
            const msg = err instanceof Error ? err.message : 'Lokales Modell hatte einen Fehler.';
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({ ...m, content: msg, error: true, isStreaming: false }),
              'local-llm'
            );
            return null;
          } finally {
            if (streamAbortRef.current === localCtrl) {
              streamAbortRef.current = null;
            }
            if (activeRequestIdRef.current === requestId) {
              setIsStreaming(false);
              setStreamStatus(null);
            }
          }
        }

        const offlineResult = runDeterministicOfflineTool(text, memories, hasCachedLocalModel);
        if (offlineResult.savedMemory) {
          const now = new Date().toISOString();
          const saved = offlineResult.savedMemory;
          setMemories((prev) => {
            if (prev.some((m) => m.content.toLowerCase() === saved.content.toLowerCase())) {
              return prev;
            }
            return [
              {
                id: createId('mem'),
                content: saved.content,
                category: saved.category,
                source: 'auto',
                createdAt: now,
                updatedAt: now,
                syncStatus: 'pending',
              },
              ...prev,
            ];
          });
          showToast(`Lokal gemerkt: „${saved.content}“`);
        }
        patchAssistantMessage(
          threadId,
          assistantId,
          (m) => ({
            ...m,
            content: offlineResult.text,
            isStreaming: false,
            origin: 'offline-tool',
          }),
          'offline-tool'
        );
        setIsStreaming(false);
        setStreamStatus(null);
        if ((opts?.autoSpeakOverride ?? voiceSettings.autoSpeak) && !opts?.voiceMode) {
          tts.speak(offlineResult.text, assistantId);
        }
        return offlineResult.text;
      }

      // ONLINE STREAMING PATH (with automatic unary JSON fallback inside chatClient)
      // Compute reasoning context & knowledge gap detection ONLY for logic/science questions
      // so casual smalltalk stays completely untouched and fast.
      const controller = new AbortController();
      streamAbortRef.current = controller;
      setStreamStatus('Leonie antwortet …');

      try {
        let brainContext = '';
        const isScientificInquiry =
          /(warum|wieso|weshalb|hypothese|beleg|quelle|widerspruch|zusammenhang|forschung|ursache|mechanismus|überprüf|korrigier|korrektur|stimmt nicht|falsch|wissenseintrag|evidenz|explainscore|applyscore|transferscore|kompetenz|übertrag|anwend|beispiel|historie|verlauf|gelernt|revision|konflikt|retention|langzeit|abgelehnt|zugeordnet|entscheidung|zentrifugal|zentripetal|gravitation|orbit|satellit|gps|kepler|zellatmung|pythagoras|verschlüssel)/i.test(
            text
          );
        if (needsDeepReasoning(text) || isScientificInquiry) {
          // Ensure any in-flight evidence write finishes before answering audit follow-ups
          if (/(evidenz|explainscore|applyscore|transferscore|kompetenz|gespeichert|wissenseintrag|pending|id\b)/i.test(text)) {
            await evidenceQueueRef.current;
          }
          if (controller.signal.aborted || activeRequestIdRef.current !== requestId) {
            throw new DOMException('Abgebrochen', 'AbortError');
          }
          const currentKnowledge = knowledgeRef.current;
          const trace = analyzeProblemLocally(text, currentKnowledge);
          const gap = detectKnowledgeGap(text, currentKnowledge);
          const baseCtx = formatReasoningContextForPrompt(trace);
          const crossCtx = formatCrossDomainContext(currentKnowledge, trace.detectedDomains);
          const sciCtx = formatScientificContextForPrompt(text, currentKnowledge);
          const gapCtx = gap ? formatKnowledgeGapContext(gap) : '';

          const relCompEntries = findRelevantKnowledge(text, currentKnowledge, 5);
          const withEvidenceEntries = currentKnowledge.filter(
            (e) =>
              (e.competence?.evidenceHistory?.length ?? 0) > 0 ||
              typeof e.competence?.understandingProfile?.explainScore === 'number' ||
              typeof e.competence?.understandingProfile?.applyScore === 'number' ||
              typeof e.competence?.understandingProfile?.transferScore === 'number'
          );
          const auditPool = [
            ...relCompEntries,
            ...withEvidenceEntries.filter((e) => !relCompEntries.some((r) => r.id === e.id)),
          ].slice(0, 6);

          const pendingList = (brainMetaRef.current.pendingChatEvidences ?? []).slice(0, 4);
          const pendingCtx =
            pendingList.length > 0
              ? [
                  'OFFENE / NICHT ZUGEORDNETE CHAT-EVIDENZEN (pendingChatEvidences, ECHTE DATEN):',
                  ...pendingList.map(
                    (p) =>
                      `- Pending-ID ${p.id} | Status: ${p.assignmentStatus} | Typ: ${p.eventType}${typeof p.score === 'number' ? ` (${p.score}%)` : ''} | „${p.summaryDe}“ | Grund: ${p.reasonDe}`
                  ),
                ].join('\n')
              : '';

          const competenceAuditCtx =
            auditPool.length > 0 || pendingCtx
              ? [
                  'KOMPETENZ- & EVIDENZ-STATUS (ECHTE DATENBANK, NICHTS ERFINDEN):',
                  ...auditPool.map((e) => {
                    const comp = ensureCompetenceRecord(e);
                    const up = comp.understandingProfile;
                    const evIds = (comp.evidenceHistory ?? [])
                      .slice(0, 3)
                      .map((ev) => `${ev.id} (${ev.eventType}, ${ev.channel}${typeof ev.score === 'number' ? `, ${ev.score}%` : ''})`)
                      .join('; ');
                    return `- ID ${e.id} | „${e.title}“ | Stufe: ${comp.level} | ExplainScore: ${up?.explainScore ?? 'null'} | ApplyScore: ${up?.applyScore ?? 'null'} | TransferScore: ${up?.transferScore ?? 'null'} | Offene Fehler: ${comp.mistakesLogged.filter((m) => !m.resolvedAt).length} | Letzte Evidenz-IDs: ${evIds || 'keine'}`;
                  }),
                  ...(pendingCtx ? [pendingCtx] : []),
                ].join('\n')
              : '';

          // Phase 4.4-C: Compact unified learning history projection (read-only, bounded)
          const historySummary = buildLearningHistorySummary(
            currentKnowledge,
            {
              logs: brainMetaRef.current.logs,
              pendingChatEvidences: brainMetaRef.current.pendingChatEvidences,
              pendingEvidenceResolutions: brainMetaRef.current.pendingEvidenceResolutions,
              quizzes: brainMetaRef.current.quizzes,
              verifications: brainMetaRef.current.verifications,
            },
            { focusEntryIds: relCompEntries.map((e) => e.id), maxEntries: 5 }
          );
          const historyCtx = formatLearningHistoryForBrainContext(historySummary, 1150);

          brainContext = [baseCtx, sciCtx, competenceAuditCtx, historyCtx, crossCtx, gapCtx]
            .filter(Boolean)
            .join('\n\n')
            .slice(0, 4200);

          if (gap) {
            commitBrainMeta((prev) => {
              const dup = isDuplicateLearningTask(prev.tasks, gap.domain, gap.learningQuestion);
              if (dup) {
                return {
                  ...prev,
                  logs: appendLearningLog(
                    prev.logs,
                    'task-deduped',
                    `Wissenslücke erkannt, aber bereits vorhanden: „${dup.question.slice(0, 90)}“`,
                    true,
                    gap.domain,
                    dup.id
                  ),
                };
              }
              const prio = computeTaskPriority(gap.domain, 'chat-gap', knowledgeRef.current, 0);
              const autoTask = createLearningTask(gap.domain, gap.learningQuestion, gap.reason, {
                priority: prio.priority,
                priorityReason: prio.priorityReason,
                source: 'chat-gap',
              });
              const withGapLog = appendLearningLog(
                prev.logs,
                'gap-detected',
                `Wissenslücke in ${gap.domain} erkannt: „${gap.learningQuestion.slice(0, 90)}“`,
                true,
                gap.domain,
                autoTask.id
              );
              return {
                ...prev,
                tasks: [autoTask, ...prev.tasks].slice(0, 80),
                logs: appendLearningLog(
                  withGapLog,
                  'task-created',
                  `Lernaufgabe (${prio.priority}) eingeplant: „${autoTask.question.slice(0, 90)}“`,
                  true,
                  gap.domain,
                  autoTask.id
                ),
              };
            });
          }
        }

        // Autonomous Knowledge Gaps & Learning Plan request trigger (Modul 4.1)
        const isGapOrLearningRequest =
          /(wissenslücke|wissenslücken|lernlücke|lernlücken|lernbedarf|kompetenzlücke|kompetenzlücken|schwachstelle|schwachstellen|defizit|defizite)/i.test(text) ||
          /(lernplan|lernziel|lernschritt|was willst du lernen|was sollst du lernen|was solltest du lernen|welches thema.*lernen|selbstständig.*lernen|autonom.*lernen)/i.test(text) ||
          /((analysier|untersuch|erkenn|zeig|prüf|überprüf).*(wissen|kompetenz|fähigkeiten|lücken))/i.test(text);

        if (isGapOrLearningRequest) {
          const gapReport = analyzeKnowledgeGaps(knowledgeRef.current, brainMetaRef.current);
          let gapsSummary = '';

          if (!gapReport.hasSufficientData || gapReport.topGaps.length === 0) {
            gapsSummary = [
              `[ECHTER DATENBANK-AUDIT: KOMPETENZSYSTEM 4.0]`,
              `STATUS: KEINE AUSREICHENDEN DATEN FÜR LÜCKENANALYSE VORHANDEN`,
              `Grund: ${gapReport.statusReasonDe}`,
              `Statistik der echten Datenbank:`,
              `- Gesamtzahl Einträge: ${gapReport.totalEntriesAnalyzed}`,
              `- Protokollierte Fehler: ${gapReport.totalMistakesFound}`,
              `- Fällige Reviews (Decay > 45%): ${gapReport.totalDueReviewsFound}`,
              `STRENGSTE ANWEISUNG: Du darfst KEINE Wissenslücken, IDs, Tests oder Dringlichkeits-Scores erfinden! Melde dem Nutzer direkt und wahrheitsgemäß (in deinem normalen, lockeren Leonie-Ton), dass aktuell keine ausreichenden Daten für eine fundierte Lücken-Analyse vorliegen, da alle ${gapReport.totalEntriesAnalyzed} Einträge stabil sind und 0 Fehler vorliegen. Biete an, dass ihr gemeinsam ein neues Thema lernen oder ein Thema gezielt testen könnt.`
            ].join('\n');
          } else {
            gapsSummary = [
              `[ECHTER DATENBANK-AUDIT: KOMPETENZSYSTEM 4.0]`,
              `STATUS: ECHTE WISSENSLÜCKEN AUS DER DATENBANK GEFUNDEN (${gapReport.topGaps.length})`,
              `Gefundene Lücken (nach berechnetem Dringlichkeits-Score sortiert):`,
              ...gapReport.topGaps.map((g, i) => {
                const rawDecay = typeof g.rawDecayScore === 'number' ? g.rawDecayScore : 0;
                const rawDecayPctDe = (rawDecay * 100).toFixed(1).replace('.', ',');
                return (
                  `${i + 1}. [${g.domain}] „${g.topic}“\n` +
                  `   - Echte ID: ${g.existingEntryId || 'N/A'}\n` +
                  `   - Roh-Decay: ${rawDecay} = ${rawDecayPctDe} %\n` +
                  `   - Dringlichkeit: ${g.urgencyScore}/100\n` +
                  `   - Mathematische Berechnung: ${g.formulaBreakdownDe}\n` +
                  `   - Letztes Review: ${g.rawLastReviewedAt || 'nie'}\n` +
                  `   - Fehlerprotokoll: ${g.rawMistakeCount ?? 0} Fehler\n` +
                  `   - Begründung: ${g.reasonDe}`
                );
              }),
              `Ausgewähltes nächstes Lernziel: [${gapReport.selectedGoal?.domain}] „${gapReport.selectedGoal?.topic}“ (ID: ${gapReport.selectedGoal?.existingEntryId || 'N/A'})`,
              `Begründung: ${gapReport.justificationDe}`,
              `STRENGSTE ANWEISUNG: Nenne EXAKT diese echten IDs, den Zeitstempel, den Roh-Decay (Dezimalwert UND Prozentwert, z. B. 0.646 = 64,6 %), den gewichteten Decay-Anteil in Punkten sowie die Dringlichkeit (X/100). VERWECHSLE NIEMALS den gewichteten Decay-Anteil in Punkten mit dem Roh-Decay-Prozentwert und gib gewichtete Punkte NIEMALS als Prozent (%) an! Erfinde keine zusätzlichen Lücken. Schlage für das ausgewählte Lernziel eine passende Transferaufgabe vor.`
            ].join('\n');
          }

          brainContext = brainContext ? `${brainContext}\n\n${gapsSummary}` : gapsSummary;
        }

        const result = await streamChatWithLeonie({
          messages: [...priorHistory, { role: 'user', content: text }],
          memories,
          personality,
          recentOpeners,
          webSearch: personality.webSearchMode,
          enableTools: resolveEnableTools(personality.webSearchMode),
          voiceMode: opts?.voiceMode,
          ...(brainContext ? { brainContext } : {}),
          signal: controller.signal,
          onStatus: (st) => {
            if (controller.signal.aborted || activeRequestIdRef.current !== requestId) return;
            setStreamStatus(st.text);
          },
          onDelta: (chunk) => {
            if (!chunk || controller.signal.aborted || activeRequestIdRef.current !== requestId) return;
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({ ...m, content: m.content + chunk, isStreaming: true }),
              'online'
            );
          },
          onSources: (sources: SourceCitation[]) => {
            if (controller.signal.aborted || activeRequestIdRef.current !== requestId) return;
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({ ...m, sources }),
              'online'
            );
          },
        });

        if (controller.signal.aborted || activeRequestIdRef.current !== requestId) {
          throw new DOMException('Abgebrochen', 'AbortError');
        }

        const finalContent = (result.fullText ?? '').trim();
        if (!finalContent) {
          throw new Error(
            'Leonie hat gerade keine Antwort zurückgegeben. Versuch es einfach noch einmal.'
          );
        }

        patchAssistantMessage(
          threadId,
          assistantId,
          (m) => ({
            ...m,
            content: finalContent,
            sources: result.sources.length > 0 ? result.sources : m.sources,
            usedWebSearch: result.usedWebSearch,
            isStreaming: false,
            origin: 'online',
          }),
          'online'
        );

        if (opts?.autoSpeakOverride ?? voiceSettings.autoSpeak) {
          if (!opts?.voiceMode) {
            tts.speak(finalContent, assistantId);
          }
        }

        // Non-blocking background memory extraction — ONLY for explicit durable personal facts
        // so normal smalltalk never triggers extra Gemini API calls.
        const hasPersonalClue =
          text.length >= 18 &&
          /(merk dir|ich heiße|ich heisse|mein name ist|ich wohne|ich lebe in|ich arbeite als|ich arbeite bei|ich fahre ein|mein auto|mein geburtstag|ich bin \d{1,2}\b|meine freundin|mein freund|meine frau|mein mann|mein job|mein projekt)/i.test(
            text
          );
        if (personality.autoMemory && hasPersonalClue) {
          void extractMemoriesInBackground(text, memories).then((found) => {
            if (found.length === 0) return;
            const now = new Date().toISOString();
            setMemories((prev) => {
              const existingLower = new Set(prev.map((m) => m.content.toLowerCase()));
              const additions: MemoryItem[] = [];
              for (const item of found) {
                if (!existingLower.has(item.content.toLowerCase())) {
                  additions.push({
                    id: createId('mem'),
                    content: item.content,
                    category: item.category,
                    source: 'auto',
                    createdAt: now,
                    updatedAt: now,
                  });
                  existingLower.add(item.content.toLowerCase());
                }
              }
              if (additions.length > 0) {
                showToast(`Gemerkt: „${additions[0].content}“`);
                return [...additions, ...prev];
              }
              return prev;
            });
          });
        }

        // Unlock streaming UI immediately so chat feels instant while awaiting atomic evidence write
        if (activeRequestIdRef.current === requestId) {
          setIsStreaming(false);
          setStreamStatus(null);
        }

        // Serialized, race-condition-safe Chat-to-Brain evidence pipeline (Leonie 4.3.1)
        await runChatToBrainEvidencePipeline(text, finalContent, assistantId, true);

        return finalContent;
      } catch (err) {
        const isCurrent = activeRequestIdRef.current === requestId;
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (isCurrent) {
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({
                ...m,
                content: m.content.trim() || 'Antwort abgebrochen.',
                isStreaming: false,
              }),
              'online'
            );
          } else {
            // Superseded by a newer send: finalize with partial text or remove empty placeholder.
            updateThreadMessages(threadId, (prev) =>
              prev
                .map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
                .filter((m) => !(m.id === assistantId && !m.content.trim()))
            );
          }
          return null;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Entschuldigung, die Verbindung ist kurz abgebrochen.';
        patchAssistantMessage(
          threadId,
          assistantId,
          (m) => ({
            ...m,
            content: m.content.trim() ? m.content : message,
            error: !m.content.trim(),
            isStreaming: false,
          }),
          'online'
        );
        return null;
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
        }
        if (activeRequestIdRef.current === requestId) {
          setIsStreaming(false);
          setStreamStatus(null);
        }
      }
    },
    [
      activeThread,
      isOnline,
      loadedLocalModelId,
      hasCachedLocalModel,
      memories,
      knowledge,
      personality,
      voiceSettings.autoSpeak,
      tts,
      getRecentOpeners,
      updateThreadMessages,
      patchAssistantMessage,
      runChatToBrainEvidencePipeline,
      commitBrainMeta,
      showToast,
    ]
  );

  // Microphone dictation for the composer bar
  const dictation = useSpeechRecognition({
    mode: voiceSettings.sttMode ?? 'auto',
    isOnline,
    onFinalTranscript: (transcript) => {
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
    },
  });

  // Foreground wake-word listener (only when enabled, visible, and idle)
  const wakeWord = useWakeWord({
    enabled: voiceSettings.wakeWordEnabled,
    suspended: voiceModeOpen || dictation.isListening || tts.isSpeaking || isStreaming,
    onDetected: (command, phrase) => {
      tts.unlock();
      showToast(`Weckwort erkannt: ${phrase}`);
      setActivePanel('chat');
      if (command.length >= 2) {
        void sendMessageText(command, {
          autoSpeakOverride: voiceSettings.wakeWordAction === 'voice-mode' ? true : undefined,
        });
      } else if (voiceSettings.wakeWordAction === 'voice-mode') {
        setVoiceModeOpen(true);
      }
    },
  });

  const handleStopStream = useCallback(() => {
    streamAbortRef.current?.abort();
  }, []);

  const handleCycleWebSearch = useCallback(() => {
    setPersonality((prev) => {
      const next =
        prev.webSearchMode === 'auto' ? 'on' : prev.webSearchMode === 'on' ? 'off' : 'auto';
      showToast(
        next === 'on'
          ? 'Websuche immer an'
          : next === 'off'
            ? 'Websuche aus (schnellster Modus)'
            : 'Websuche automatisch'
      );
      return { ...prev, webSearchMode: next };
    });
  }, [showToast]);

  const handleToggleSpeakMessage = useCallback(
    (msg: ChatMessage) => {
      if (tts.speakingMessageId === msg.id) {
        tts.stop();
      } else {
        tts.speak(msg.content, msg.id);
      }
    },
    [tts]
  );

  const handleRetryLast = useCallback(() => {
    if (!activeThread) return;
    const lastUser = [...activeThread.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    updateThreadMessages(activeThread.id, (prev) => {
      const copy = [...prev];
      if (copy.length > 0 && copy[copy.length - 1].error) copy.pop();
      return copy;
    });
    void sendMessageText(lastUser.content);
  }, [activeThread, updateThreadMessages, sendMessageText]);

  const handleConversationStarter = useCallback(async () => {
    if (!activeThread || !isOnline || starterLoading) return;
    tts.unlock();
    setStarterLoading(true);
    try {
      const opener = await fetchConversationStarter(
        memories,
        personality,
        getRecentOpeners(activeThread.messages)
      );
      const msg: ChatMessage = {
        id: createId('msg'),
        role: 'assistant',
        content: opener,
        createdAt: new Date().toISOString(),
        origin: 'online',
      };
      updateThreadMessages(activeThread.id, (prev) => [...prev, msg], 'Spontanes Gespräch');
      if (voiceSettings.autoSpeak) tts.speak(opener, msg.id);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Konnte gerade keinen Einstieg laden.'
      );
    } finally {
      setStarterLoading(false);
    }
  }, [
    activeThread,
    isOnline,
    starterLoading,
    memories,
    personality,
    voiceSettings.autoSpeak,
    tts,
    getRecentOpeners,
    updateThreadMessages,
    showToast,
  ]);

  const handleNewThread = useCallback(() => {
    streamAbortRef.current?.abort();
    tts.stop();
    const fresh = createEmptyThread();
    setThreads((prev) => [fresh, ...prev]);
    setActiveThreadId(fresh.id);
    setActivePanel('chat');
  }, [tts]);

  const handleDeleteThread = useCallback(
    (id: string) => {
      const target = threads.find((t) => t.id === id);
      setConfirmState({
        title: 'Gespräch löschen?',
        description: `Möchtest du „${target?.title ?? 'dieses Gespräch'}“ wirklich dauerhaft entfernen?`,
        action: () => {
          setThreads((prev) => {
            const next = prev.filter((t) => t.id !== id);
            if (next.length === 0) {
              const fallback = createEmptyThread();
              setActiveThreadId(fallback.id);
              return [fallback];
            }
            if (activeThreadId === id) setActiveThreadId(next[0].id);
            return next;
          });
          setConfirmState(null);
        },
      });
    },
    [threads, activeThreadId]
  );

  // Memory CRUD handlers
  const handleAddMemory = useCallback((content: string, category: MemoryCategory) => {
    const now = new Date().toISOString();
    setMemories((prev) => [
      {
        id: createId('mem'),
        content,
        category,
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      },
      ...prev,
    ]);
    showToast('Erinnerung gespeichert.');
  }, [showToast]);

  const handleUpdateMemory = useCallback(
    (id: string, content: string, category: MemoryCategory) => {
      const now = new Date().toISOString();
      setMemories((prev) =>
        prev.map((m) => (m.id === id ? { ...m, content, category, updatedAt: now } : m))
      );
      showToast('Erinnerung aktualisiert.');
    },
    [showToast]
  );

  const handleDeleteMemory = useCallback((id: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== id));
    showToast('Erinnerung entfernt.');
  }, [showToast]);

  const handleClearAllMemories = useCallback(() => {
    setConfirmState({
      title: 'Alle Erinnerungen löschen?',
      description: 'Damit werden alle gespeicherten persönlichen Details lokal auf diesem Gerät gelöscht.',
      action: () => {
        setMemories([]);
        setConfirmState(null);
        showToast('Alle Erinnerungen gelöscht.');
      },
    });
  }, [showToast]);

  // Brain v1.0 handlers (strictly separate from personal memories & chat history)
  const handleAddOrUpdateKnowledge = useCallback(
    (input: {
      id?: string;
      domain: KnowledgeDomain;
      title: string;
      content: string;
      category: EpistemicCategory;
      confidence: number;
      source: string;
      status?: KnowledgeEntry['status'];
      correctionNote?: string;
    }) => {
      commitKnowledge((prev) => upsertKnowledgeEntry(prev, { ...input, origin: input.id ? undefined : 'user' }).entries);
      showToast(input.id ? 'Wissenseintrag aktualisiert.' : 'Wissen gespeichert.');
    },
    [commitKnowledge, showToast]
  );

  const handleDeleteKnowledge = useCallback(
    (id: string) => {
      const target = knowledge.find((e) => e.id === id);
      setConfirmState({
        title: 'Wissenseintrag löschen?',
        description: `Möchtest du „${target?.title ?? 'diesen Eintrag'}“ wirklich aus dem Wissensspeicher entfernen?`,
        action: () => {
          commitKnowledge((prev) => deleteKnowledgeEntry(prev, id));
          setConfirmState(null);
          showToast('Wissenseintrag entfernt.');
        },
      });
    },
    [commitKnowledge, knowledge, showToast]
  );

  const handleAddLearningTask = useCallback(
    (domain: KnowledgeDomain, question: string) => {
      const clean = question.trim();
      if (!clean) return;
      let added = false;
      commitBrainMeta((prev) => {
        const dup = isDuplicateLearningTask(prev.tasks, domain, clean);
        if (dup) {
          return {
            ...prev,
            logs: appendLearningLog(
              prev.logs,
              'task-deduped',
              `Doppelte Lernaufgabe verhindert: „${clean.slice(0, 90)}“`,
              true,
              domain,
              dup.id
            ),
          };
        }
        added = true;
        const prio = computeTaskPriority(domain, 'manual', knowledge, 0);
        const task = createLearningTask(domain, clean, 'Manuell eingeplante Lernaufgabe.', {
          priority: prio.priority,
          priorityReason: prio.priorityReason,
          source: 'manual',
        });
        return {
          ...prev,
          tasks: [task, ...prev.tasks].slice(0, 80),
          logs: appendLearningLog(
            prev.logs,
            'task-created',
            `Lernaufgabe angelegt (${prio.priority}): „${task.question.slice(0, 90)}“`,
            true,
            domain,
            task.id
          ),
        };
      });
      showToast(added ? 'Lernaufgabe gespeichert.' : 'Diese oder eine sehr ähnliche Aufgabe existiert bereits.');
    },
    [knowledge, showToast]
  );

  const tryReserveBudget = useCallback(
    (cost = 1): { ok: boolean; budget: LearningBudgetState } => {
      const cur = normalizeBudgetForToday(budgetRef.current);
      if (!canSpendBudget(cur, cost)) {
        return { ok: false, budget: cur };
      }
      const next = spendBudget(cur, cost);
      budgetRef.current = next;
      commitBrainMeta((prev) => ({
        ...prev,
        budget: spendBudget(normalizeBudgetForToday(prev.budget), cost),
      }));
      return { ok: true, budget: next };
    },
    []
  );

  const refundBudget = useCallback((amount = 1) => {
    const cur = normalizeBudgetForToday(budgetRef.current);
    const next: LearningBudgetState = {
      ...cur,
      callsUsedToday: Math.max(0, cur.callsUsedToday - Math.max(0, Math.round(amount))),
    };
    budgetRef.current = next;
    commitBrainMeta((prev) => {
      const prevCur = normalizeBudgetForToday(prev.budget);
      return {
        ...prev,
        budget: {
          ...prevCur,
          callsUsedToday: Math.max(0, prevCur.callsUsedToday - Math.max(0, Math.round(amount))),
        },
      };
    });
  }, []);

  const handleRunLearningTask = useCallback(
    async (taskId: string) => {
      const task = brainMetaRef.current.tasks.find((t) => t.id === taskId);
      if (!task) return;
      const reservation = tryReserveBudget(1);
      if (!reservation.ok) {
        const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit} Aufrufe heute). Morgen geht es weiter.`;
        commitBrainMeta((prev) => ({
          ...prev,
          budget: reservation.budget,
          logs: appendLearningLog(prev.logs, 'budget-limited', msg, false, task.domain, task.id),
        }));
        showToast(msg);
        return;
      }

      try {
        const learned = await runOnlineLearningTask(task.question, task.domain);
        if (learned.cached) {
          refundBudget(1);
        }
        const now = new Date().toISOString();
        const integrationSummary: {
          entryId: string;
          linkedTitles: string[];
          action: 'created' | 'updated' | 'conflict-preserved';
          conflictDetected: boolean;
          storedConfidence: number;
          storedStatus: string;
        } = {
          entryId: '',
          linkedTitles: [],
          action: 'created',
          conflictDetected: false,
          storedConfidence: learned.confidence,
          storedStatus: 'provisional',
        };
        commitKnowledge((prev) => {
          const res = integrateLearnedKnowledge(prev, learned);
          integrationSummary.entryId = res.entry.id;
          integrationSummary.action = res.action;
          integrationSummary.conflictDetected = res.conflictDetected;
          integrationSummary.storedConfidence = res.entry.confidence;
          integrationSummary.storedStatus = res.entry.status;
          const linked = autoLinkKnowledgeEntry(
            res.entries,
            integrationSummary.entryId,
            learned.relatedHints
          );
          integrationSummary.linkedTitles = linked.linkedTitles;
          return linked.entries;
        });
        const groundingLabel =
          learned.groundingStatus === 'grounded'
            ? `grounded, ${learned.sources?.length ?? 0} Quelle(n)`
            : learned.groundingStatus === 'insufficient' || learned.insufficientGrounding
              ? 'unzureichende Evidenz'
              : learned.usedWebSearch
                ? 'Webquelle'
                : 'Modellwissen/vorläufig';
        const actionLabel =
          integrationSummary.action === 'conflict-preserved'
            ? 'Konflikt gesichert (Altbestand erhalten)'
            : integrationSummary.action === 'updated'
              ? 'Aktualisiert'
              : 'Neu gespeichert';
        commitBrainMeta((prev) => {
          let nextLogs = appendLearningLog(
            prev.logs,
            'learned',
            `${actionLabel} [${integrationSummary.storedStatus}] (${integrationSummary.storedConfidence} %, ${groundingLabel}${integrationSummary.conflictDetected ? ', Konflikt dokumentiert' : ''}): „${learned.title}“`,
            !learned.searchError,
            learned.domain,
            integrationSummary.entryId
          );
          if (integrationSummary.linkedTitles.length > 0) {
            nextLogs = appendLearningLog(
              nextLogs,
              'linked',
              `„${learned.title}“ verknüpft mit: ${integrationSummary.linkedTitles.join(', ')}`,
              true,
              learned.domain,
              integrationSummary.entryId
            );
          }
          return {
            ...prev,
            tasks: prev.tasks.map((t) =>
              t.id === taskId
                ? {
                    ...t,
                    status: 'done',
                    completedAt: now,
                    lastAttemptAt: now,
                    attempts: (t.attempts ?? 0) + 1,
                    persistentGap: false,
                    resultEntryId: integrationSummary.entryId,
                    suggestedNextTopics: learned.relatedHints.slice(0, 3),
                    errorNote: undefined,
                  }
                : t
            ),
            logs: nextLogs,
          };
        });
        showToast(
          integrationSummary.action === 'conflict-preserved'
            ? `Konflikt gesichert (Altbestand erhalten): „${learned.title}“`
            : integrationSummary.linkedTitles.length > 0
              ? `Gelernt & ${integrationSummary.linkedTitles.length}× verknüpft: „${learned.title}“`
              : `Gelernt (${integrationSummary.storedStatus}): „${learned.title}“`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Online-Lernen fehlgeschlagen.';
        commitBrainMeta((prev) => {
          const updatedTasks = prev.tasks.map((t) =>
            t.id === taskId ? markTaskAttemptFailure(t, msg) : t
          );
          const failedTask = updatedTasks.find((t) => t.id === taskId);
          return {
            ...prev,
            tasks: updatedTasks,
            errors: [
              createErrorRecord(
                `${task.domain}: ${task.question.slice(0, 60)}`,
                msg,
                failedTask?.persistentGap
                  ? 'Hartnäckige Lücke (≥ 2 Fehlversuche) — Frage in kleinere Teilfrage zerlegen oder später erneut prüfen.'
                  : 'Lernabruf wurde ehrlich als fehlgeschlagen markiert; nichts ungeprüft gespeichert.'
              ),
              ...prev.errors,
            ].slice(0, 60),
            logs: appendLearningLog(
              prev.logs,
              'failed',
              `Lernversuch fehlgeschlagen${failedTask?.persistentGap ? ' (hartnäckige Lücke)' : ''}: ${msg}`,
              false,
              task.domain,
              taskId
            ),
          };
        });
        showToast(msg);
      }
    },
    [tryReserveBudget, refundBudget, showToast]
  );

  const handleSuggestNextStep = useCallback(() => {
    const suggestion = suggestNextLearningStep(knowledgeRef.current, brainMetaRef.current.tasks);
    commitBrainMeta((prev) => {
      const dup = isDuplicateLearningTask(prev.tasks, suggestion.domain, suggestion.question);
      let nextTasks = prev.tasks;
      if (!dup && !suggestion.existingEntryId) {
        const task = createLearningTask(suggestion.domain, suggestion.question, suggestion.reason, {
          priority: suggestion.priority,
          priorityReason: suggestion.reason,
          source: suggestion.source,
        });
        nextTasks = [task, ...prev.tasks].slice(0, 80);
      }
      return {
        ...prev,
        tasks: nextTasks,
        logs: appendLearningLog(
          prev.logs,
          'next-step-suggested',
          `Nächster Lernschritt (${suggestion.domain}): „${suggestion.question.slice(0, 90)}“`,
          true,
          suggestion.domain
        ),
      };
    });
    showToast(`Nächster Lernschritt: ${suggestion.question.slice(0, 72)}`);
  }, [showToast]);

  const handleRunControlledCycle = useCallback(async () => {
    if (controlledCycleInFlightRef.current) return;
    if (!isOnline) {
      showToast('Kontrollierter Lernzyklus braucht eine Internetverbindung.');
      return;
    }
    controlledCycleInFlightRef.current = true;
    try {
      const curBudget = normalizeBudgetForToday(budgetRef.current);
      const available = Math.max(0, curBudget.dailyLimit - curBudget.callsUsedToday);
      if (available === 0) {
        const msg = `Tagesbudget erreicht (${curBudget.callsUsedToday}/${curBudget.dailyLimit} Aufrufe heute).`;
        commitBrainMeta((prev) => ({
          ...prev,
          budget: curBudget,
          logs: appendLearningLog(prev.logs, 'budget-limited', msg, false),
        }));
        showToast(msg);
        return;
      }
      const open = brainMetaRef.current.tasks
        .filter((t) => t.status === 'queued' || t.persistentGap)
        .slice(0, Math.min(MAX_STEPS_PER_CONTROLLED_CYCLE, available));
      if (open.length === 0) {
        handleSuggestNextStep();
        return;
      }
      for (const t of open) {
        await handleRunLearningTask(t.id);
      }
    } finally {
      controlledCycleInFlightRef.current = false;
    }
  }, [isOnline, handleRunLearningTask, handleSuggestNextStep, showToast]);

  const handleExecuteAutonomousCycle = useCallback(
    async (gap: IdentifiedKnowledgeGap): Promise<AutonomousCycleResult | null> => {
      const reservedCost = isOnline && gap.existingEntryId ? 1 : 0;
      if (reservedCost > 0) {
        const reservation = tryReserveBudget(reservedCost);
        if (!reservation.ok) {
          const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit}; ${reservedCost} Aufruf benötigt).`;
          commitBrainMeta((prev) => ({
            ...prev,
            budget: reservation.budget,
            logs: appendLearningLog(prev.logs, 'budget-limited', msg, false, gap.domain, gap.existingEntryId),
          }));
          showToast(msg);
          return null;
        }
      }
      try {
        const result = await executeAutonomousLearningCycle(gap, knowledgeRef.current, isOnline);
        const usedCalls = result.apiCallsUsed ?? 0;
        if (reservedCost > usedCalls) {
          refundBudget(reservedCost - usedCalls);
        }
        if (result.abortedDueToError) {
          commitBrainMeta((prev) => ({
            ...prev,
            logs: appendLearningLog(
              prev.logs,
              'failed',
              `Autonomer Lernschritt (${result.gap.domain}) abgebrochen: ${result.summaryDe}`,
              false,
              result.gap.domain,
              result.updatedEntry?.id
            ),
          }));
          showToast(result.summaryDe);
          return result;
        }
        if (result.skippedDueToMissingEntry || !result.updatedEntry) {
          commitBrainMeta((prev) => ({
            ...prev,
            logs: appendLearningLog(
              prev.logs,
              'failed',
              `Autonomer Lernschritt (${result.gap.domain}) übersprungen: ${result.summaryDe}`,
              false,
              result.gap.domain,
              result.gap.sourceTaskId
            ),
          }));
          showToast(result.summaryDe);
          return result;
        }
        const entryToCommit = result.updatedEntry;
        const shouldCommitEntry = !result.evaluationSkipped && (isOnline || Boolean(result.mistakeDetected));
        if (shouldCommitEntry) {
          commitKnowledge((prev) => upsertKnowledgeEntry(prev, entryToCommit).entries);
        }
        commitBrainMeta((prev) => {
          let nextErrors = prev.errors;
          if (result.mistakeDetected) {
            nextErrors = [
              createErrorRecord(
                result.gap.topic,
                result.mistakeDetected,
                result.correctionLesson || 'Überarbeitung erforderlich'
              ),
              ...prev.errors,
            ].slice(0, 60);
          }
          return {
            ...prev,
            errors: nextErrors,
            logs: appendLearningLog(
              prev.logs,
              result.outcome === 'failed' ? 'failed' : result.evaluationSkipped ? 'next-step-suggested' : 'learned',
              `Autonomer Lernschritt (${result.gap.domain}): „${result.gap.topic}“. ${result.summaryDe}`,
              result.outcome !== 'failed',
              result.gap.domain,
              entryToCommit.id
            ),
          };
        });
        showToast(result.summaryDe);
        return result;
      } catch {
        if (reservedCost > 0) refundBudget(reservedCost);
        showToast('Autonomer Lernschritt fehlgeschlagen.');
        return null;
      }
    },
    [isOnline, tryReserveBudget, refundBudget, commitKnowledge, showToast]
  );

  const handleGenerateQuiz = useCallback(
    async (entryId: string): Promise<GeneratedQuizQuestion | null> => {
      const entry = knowledgeRef.current.find((e) => e.id === entryId);
      if (!entry) return null;
      const reservation = tryReserveBudget(1);
      if (!reservation.ok) {
        const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit}).`;
        commitBrainMeta((prev) => ({
          ...prev,
          budget: reservation.budget,
          logs: appendLearningLog(prev.logs, 'budget-limited', msg, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
      try {
        return await generateQuizForEntry(entry);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Testfrage konnte nicht erstellt werden.';
        commitBrainMeta((prev) => ({
          ...prev,
          logs: appendLearningLog(prev.logs, 'failed', `Quiz-Frage fehlgeschlagen: ${msg}`, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
    },
    [tryReserveBudget, showToast]
  );

  const handleEvaluateQuiz = useCallback(
    async (
      entryId: string,
      question: string,
      expectedPoints: string[],
      givenAnswer: string
    ): Promise<QuizRecord | null> => {
      const entry = knowledgeRef.current.find((e) => e.id === entryId);
      if (!entry) return null;
      const reservation = tryReserveBudget(1);
      if (!reservation.ok) {
        const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit}).`;
        commitBrainMeta((prev) => ({
          ...prev,
          budget: reservation.budget,
          logs: appendLearningLog(prev.logs, 'budget-limited', msg, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
      try {
        const evalRes = await evaluateQuizAnswer(entry, question, expectedPoints, givenAnswer);
        const record: QuizRecord = {
          id: createId('quiz'),
          entryId: entry.id,
          entryTitle: entry.title,
          domain: entry.domain,
          question,
          expectedPoints,
          givenAnswer: givenAnswer.trim().slice(0, 1200),
          outcome: evalRes.outcome,
          score: evalRes.score,
          feedback: evalRes.feedback,
          mistakeAnalysis: evalRes.mistakeAnalysis || undefined,
          correctionHint: evalRes.correctionHint || undefined,
          createdAt: new Date().toISOString(),
        };
        commitKnowledge((prev) =>
          prev.map((e) => {
            if (e.id !== entry.id) return e;
            const reviewed = scheduleNextReview(e, evalRes.outcome, new Date(), {
              deferCountToEvent: true,
            });
            if (evalRes.outcome === 'failed') {
              return advanceCompetenceOnEvent(reviewed, 'mistake', {
                channel: 'quiz',
                mistake: evalRes.mistakeAnalysis || `Quiz nicht bestanden (${evalRes.score} %)`,
                correction: evalRes.correctionHint || 'Kernpunkte gezielt überarbeiten.',
                dedupKey: `quiz_mistake_${record.id}`,
              });
            }
            return advanceCompetenceOnEvent(reviewed, 'quiz', {
              channel: 'quiz',
              quizId: record.id,
              score: evalRes.score,
              mode: 'quiz',
              summaryDe: `Verständnis-Quiz (${evalRes.score} %, ${evalRes.outcome})`,
              dedupKey: `quiz_ev_${record.id}`,
            });
          })
        );
        commitBrainMeta((prev) => {
          const nextErrors =
            evalRes.outcome !== 'passed'
              ? [
                  createErrorRecord(
                    `Test: ${entry.title}`,
                    evalRes.mistakeAnalysis || `Nur ${evalRes.score} % erreicht.`,
                    evalRes.correctionHint || 'Eintrag wiederholen und Kernpunkte festigen.'
                  ),
                  ...prev.errors,
                ].slice(0, 60)
              : prev.errors;
          return {
            ...prev,
            quizzes: [record, ...prev.quizzes].slice(0, 80),
            errors: nextErrors,
            logs: appendLearningLog(
              prev.logs,
              evalRes.outcome === 'passed' ? 'quiz-passed' : 'quiz-failed',
              `Verständnistest „${entry.title}“: ${evalRes.outcome === 'passed' ? 'Bestanden' : evalRes.outcome === 'partial' ? 'Teilweise' : 'Nicht bestanden'} (${evalRes.score} %)`,
              evalRes.outcome === 'passed',
              entry.domain,
              record.id
            ),
          };
        });
        showToast(
          evalRes.outcome === 'passed'
            ? `Test bestanden (${evalRes.score} %) — Intervall verlängert.`
            : `Test ${evalRes.outcome === 'partial' ? 'teilweise' : 'nicht'} bestanden (${evalRes.score} %) — Fehler & Korrektur dokumentiert.`
        );
        return record;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Auswertung fehlgeschlagen.';
        commitBrainMeta((prev) => ({
          ...prev,
          logs: appendLearningLog(prev.logs, 'failed', `Quiz-Auswertung fehlgeschlagen: ${msg}`, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
    },
    [knowledge, tryReserveBudget, showToast]
  );

  const handleAnalyzeCapabilities = useCallback(() => {
    const report = analyzeCapabilities(
      knowledge,
      brainMeta.tasks,
      brainMeta.errors,
      brainMeta.quizzes,
      lastSelfTest
    );
    const created = generateCapabilityProposals(
      report,
      brainMeta.evolutionProposals,
      lastSelfTest,
      brainSnapshots[0]?.id
    );
    if (created.length > 0) {
      commitBrainMeta((prev) => ({
        ...prev,
        evolutionProposals: [...created, ...prev.evolutionProposals].slice(0, 40),
        logs: appendLearningLog(
          prev.logs,
          'proposal-generated',
          `${created.length} neue(r) Änderungsentwurf/-entwürfe (Stufe 2.0 Read-Only) erstellt.`,
          true
        ),
      }));
      showToast(`${created.length} Verbesserungsvorschlag/-vorschläge aus Fähigkeitsanalyse erstellt.`);
    } else {
      showToast('Fähigkeitsanalyse abgeschlossen — alle Vorschläge bereits vorhanden.');
    }
  }, [knowledge, brainMeta, lastSelfTest, brainSnapshots, showToast]);

  const handleUpdateEvolutionStatus = useCallback(
    (id: string, status: EvolutionChangeProposal['lifecycleStage']) => {
      commitBrainMeta((prev) => ({
        ...prev,
        evolutionProposals: prev.evolutionProposals.map((p) =>
          p.id === id ? { ...p, lifecycleStage: status, updatedAt: new Date().toISOString() } : p
        ),
      }));
      showToast(
        status === 'approved'
          ? 'Entwurf vorgemerkt (in Stufe 2.0 keine automatische Code-Änderung).'
          : status === 'rejected'
            ? 'Entwurf abgelehnt.'
            : 'Status aktualisiert.'
      );
    },
    [showToast]
  );

  const handleDeleteLearningTask = useCallback((taskId: string) => {
    commitBrainMeta((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
    }));
  }, []);

  const handleMarkKnowledgeReviewed = useCallback(
    (entryId: string) => {
      const target = knowledge.find((e) => e.id === entryId);
      commitKnowledge((prev) =>
        prev.map((e) => (e.id === entryId ? scheduleNextReview(e, 'manual-review') : e))
      );
      if (target) {
        commitBrainMeta((prev) => ({
          ...prev,
          logs: appendLearningLog(
            prev.logs,
            'reviewed',
            `Manuell überprüft: „${target.title}“`,
            true,
            target.domain,
            target.id
          ),
        }));
      }
      showToast('Überprüfung vermerkt.');
    },
    [knowledge, showToast]
  );

  const handleAddErrorRecord = useCallback(
    (topic: string, mistake: string, lesson: string) => {
      const rec = createErrorRecord(topic, mistake, lesson);
      commitBrainMeta((prev) => ({ ...prev, errors: [rec, ...prev.errors].slice(0, 60) }));
      showToast('Lernfehler protokolliert.');
    },
    [showToast]
  );

  const handleAddProposal = useCallback(
    (title: string, description: string, area: ImprovementProposal['area']) => {
      const prop = createImprovementProposal(title, description, area);
      commitBrainMeta((prev) => ({ ...prev, proposals: [prop, ...prev.proposals].slice(0, 40) }));
      showToast('Vorschlag gespeichert (wartet auf Freigabe).');
    },
    [showToast]
  );

  const handleUpdateProposalStatus = useCallback(
    (id: string, status: ImprovementProposal['status']) => {
      commitBrainMeta((prev) => ({
        ...prev,
        proposals: prev.proposals.map((p) => (p.id === id ? { ...p, status } : p)),
      }));
      showToast(status === 'approved' ? 'Vorschlag freigegeben.' : 'Vorschlag abgelehnt.');
    },
    [showToast]
  );

  const handleCreateSnapshot = useCallback(
    (label: string) => {
      const versionMeta = buildBrainVersionMeta(brainSnapshots[0]?.id, brainMeta.evolutionProposals);
      const res = createBrainSnapshot(
        label,
        knowledge,
        brainMeta.tasks,
        brainMeta.errors,
        brainMeta.proposals,
        memories,
        personality,
        {
          quizzes: brainMeta.quizzes,
          logs: brainMeta.logs,
          budget: brainMeta.budget,
          evolutionProposals: brainMeta.evolutionProposals,
          versionMeta,
          goals: brainMeta.goals,
          verifications: brainMeta.verifications,
          benchmarks: brainMeta.benchmarks,
          pendingChatEvidences: brainMeta.pendingChatEvidences ?? [],
          pendingEvidenceResolutions: brainMeta.pendingEvidenceResolutions ?? [],
          researchCases: readAuthoritativeResearchCases(brainMeta.researchCases),
        }
      );
      setBrainSnapshots(res.snapshots);
      showToast(`Schnappschuss „${res.snapshot.label}“ erstellt.`);
    },
    [knowledge, brainMeta, brainSnapshots, memories, personality, showToast]
  );

  const handleRestoreSnapshot = useCallback(
    (snap: BrainSnapshot) => {
      setConfirmState({
        title: 'Wissensstand wiederherstellen?',
        description: `Stellt „${snap.label}“ (${snap.knowledgeCount} Wissenseinträge) wieder her. Deine persönlichen Erinnerungen und Chats bleiben unberührt.`,
        action: () => {
          commitKnowledge(snap.knowledgeEntries);
          commitBrainMeta(
            (prev) => {
              const restoredBudget = snap.budget ? normalizeBudgetForToday(snap.budget) : prev.budget;
              return {
                tasks: snap.learningTasks,
                errors: snap.learningErrors,
                proposals: snap.proposals,
                quizzes: snap.quizzes ?? prev.quizzes,
                logs: snap.logs ?? prev.logs,
                budget: restoredBudget,
                evolutionProposals: snap.evolutionProposals ?? prev.evolutionProposals,
                goals: snap.goals ?? prev.goals,
                verifications: snap.verifications ?? prev.verifications,
                benchmarks: snap.benchmarks ?? prev.benchmarks,
                pendingChatEvidences: Array.isArray(snap.pendingChatEvidences)
                  ? sanitizePendingChatEvidences(snap.pendingChatEvidences)
                  : (prev.pendingChatEvidences ?? []),
                pendingEvidenceResolutions: Array.isArray(snap.pendingEvidenceResolutions)
                  ? sanitizePendingEvidenceResolutions(snap.pendingEvidenceResolutions)
                  : (prev.pendingEvidenceResolutions ?? []),
                researchCases: Array.isArray(snap.researchCases)
                  ? sanitizeResearchCases(snap.researchCases)
                  : (prev.researchCases ?? []),
              };
            },
            { authoritativeResearchCases: true }
          );
          setConfirmState(null);
          showToast(`Stand „${snap.label}“ wiederhergestellt.`);
        },
      });
    },
    [commitBrainMeta, commitKnowledge, showToast]
  );

  // Leonie 4.3.2-E: Serialized Pending Evidence Resolution handlers (Assign / Dismiss / Restore)
  const runEvidenceQueueTask = useCallback((fn: () => void) => {
    const task = evidenceQueueRef.current.then(fn, fn);
    evidenceQueueRef.current = task.catch(() => {});
  }, []);

  const handleAssignPendingEvidence = useCallback(
    (pendingId: string, targetEntryId: string, allowWeakMatch = false) => {
      const execute = (confirmedWeak: boolean) => {
        runEvidenceQueueTask(() => {
          const currentKnowledge = knowledgeRef.current;
          const currentMeta = brainMetaRef.current;
          const res = resolvePendingEvidenceAssignment({
            knowledge: currentKnowledge,
            pendingId,
            targetEntryId,
            pendingList: currentMeta.pendingChatEvidences,
            resolutions: currentMeta.pendingEvidenceResolutions,
            allowWeakMatch: confirmedWeak,
          });
          if (!res.ok) {
            if (res.requiresConfirmation && !confirmedWeak) {
              setConfirmState({
                title: 'Schwache Themenpassung bestätigen?',
                description: `${res.reasonDe} Wenn die Validierung nicht vollständig erfüllt ist, wird die Evidenz ausschließlich als Verknüpfung ohne Kompetenzänderung gespeichert.`,
                action: () => {
                  setConfirmState(null);
                  execute(true);
                },
              });
              return;
            }
            showToast(res.reasonDe);
            return;
          }
          if (res.entries !== currentKnowledge) {
            commitKnowledge(res.entries);
          }
          commitBrainMeta((prev) => ({
            ...prev,
            pendingChatEvidences: res.pendingChatEvidences,
            pendingEvidenceResolutions: res.pendingEvidenceResolutions,
            logs: appendLearningLog(
              prev.logs,
              res.outcome === 'validated-applied' ? 'learned' : 'linked',
              `Pending-Evidence aufgelöst (${res.outcome}): ${res.reasonDe}`,
              true,
              undefined,
              targetEntryId
            ),
          }));
          showToast(
            res.outcome === 'validated-applied'
              ? 'Validierte Evidenz zugeordnet.'
              : 'Evidenz verknüpft (keine Kompetenzänderung).'
          );
        });
      };
      execute(allowWeakMatch);
    },
    [commitBrainMeta, commitKnowledge, runEvidenceQueueTask, showToast]
  );

  const handleDismissPendingEvidence = useCallback(
    (pendingId: string) => {
      const target = (brainMetaRef.current.pendingChatEvidences ?? []).find(
        (p) => p.id === pendingId
      );
      if (!target) {
        showToast('Offene Evidenz nicht mehr vorhanden.');
        return;
      }
      setConfirmState({
        title: 'Offene Evidenz verwerfen?',
        description: `„${target.summaryDe || target.topicHint || target.id}“ wird dauerhaft als verworfen protokolliert und kehrt bei erneuter Extraktion nicht automatisch zurück. Du kannst den Eintrag im Entscheidungsverlauf wiederherstellen.`,
        action: () => {
          setConfirmState(null);
          runEvidenceQueueTask(() => {
            const currentMeta = brainMetaRef.current;
            const res = dismissPendingEvidence({
              pendingId,
              pendingList: currentMeta.pendingChatEvidences,
              resolutions: currentMeta.pendingEvidenceResolutions,
            });
            if (!res.ok) {
              showToast(res.reasonDe);
              return;
            }
            commitBrainMeta((prev) => ({
              ...prev,
              pendingChatEvidences: res.pendingChatEvidences,
              pendingEvidenceResolutions: res.pendingEvidenceResolutions,
              logs: appendLearningLog(
                prev.logs,
                'task-deduped',
                `Pending-Evidence verworfen (${pendingId}): ${res.reasonDe}`,
                true
              ),
            }));
            showToast('Offene Evidenz verworfen und protokolliert.');
          });
        },
      });
    },
    [commitBrainMeta, runEvidenceQueueTask, showToast]
  );

  const handleRestorePendingEvidence = useCallback(
    (resolutionId: string) => {
      runEvidenceQueueTask(() => {
        const currentMeta = brainMetaRef.current;
        const res = restorePendingEvidence({
          resolutionId,
          pendingList: currentMeta.pendingChatEvidences,
          resolutions: currentMeta.pendingEvidenceResolutions,
        });
        if (!res.ok) {
          showToast(res.reasonDe);
          return;
        }
        commitBrainMeta((prev) => ({
          ...prev,
          pendingChatEvidences: res.pendingChatEvidences,
          pendingEvidenceResolutions: res.pendingEvidenceResolutions,
          logs: appendLearningLog(
            prev.logs,
            'reviewed',
            `Pending-Evidence wiederhergestellt (${resolutionId}).`,
            true
          ),
        }));
        showToast('Evidenz wieder als offen hergestellt.');
      });
    },
    [commitBrainMeta, runEvidenceQueueTask, showToast]
  );

  const handleDeleteSnapshot = useCallback(
    (id: string) => {
      setBrainSnapshots(deleteSnapshot(id));
      showToast('Schnappschuss gelöscht.');
    },
    [showToast]
  );

  const handleRunBrainSelfTests = useCallback(() => {
    const report = runBrainSelfTests(knowledge, memories, personality);
    setLastSelfTest(report);
    saveLastSelfTest(report);
    showToast(`Selbsttests: ${report.passed}/${report.total} bestanden.`);
  }, [knowledge, memories, personality, showToast]);

  const handleSuggestGoals = useCallback(() => {
    const created = suggestLearningGoals(
      knowledge,
      brainMeta.tasks,
      brainMeta.errors,
      brainMeta.verifications,
      brainMeta.goals
    );
    if (created.length === 0) {
      showToast('Alle Kern-Fachgebiete haben bereits aktive Lernziele.');
      return;
    }
    commitBrainMeta((prev) => ({
      ...prev,
      goals: [...created, ...prev.goals].slice(0, 30),
      logs: appendLearningLog(
        prev.logs,
        'next-step-suggested',
        `${created.length} neues Lernziel(e) priorisiert: ${created.map((g) => g.domain).join(', ')}`,
        true,
        created[0].domain
      ),
    }));
    showToast(`${created.length} Lernziel(e) erstellt.`);
  }, [knowledge, brainMeta.tasks, brainMeta.errors, brainMeta.verifications, brainMeta.goals, showToast]);

  const handleUpdateGoalStatus = useCallback(
    (goalId: string, status: LearningGoal['status']) => {
      commitBrainMeta((prev) => ({
        ...prev,
        goals: prev.goals.map((g) =>
          g.id === goalId ? { ...g, status, updatedAt: new Date().toISOString() } : g
        ),
      }));
    },
    []
  );

  const handleAddTypedRelation = useCallback(
    (fromId: string, toId: string, type: RelationType, note?: string) => {
      commitKnowledge((prev) => addTypedRelation(prev, fromId, toId, type, note, 90, 'user'));
      showToast('Typisierte Querverbindung gespeichert.');
    },
    [commitKnowledge, showToast]
  );

  const handleSetDailyLimit = useCallback(
    (limit: number) => {
      const clamped = Math.max(1, Math.min(10, Math.round(limit)));
      const cur = normalizeBudgetForToday(budgetRef.current);
      const next: LearningBudgetState = { ...cur, dailyLimit: clamped };
      budgetRef.current = next;
      commitBrainMeta((prev) => ({
        ...prev,
        budget: { ...normalizeBudgetForToday(prev.budget), dailyLimit: clamped },
      }));
      showToast(`Tagesbudget auf ${clamped} Aufrufe/Tag gesetzt.`);
    },
    [showToast]
  );

  const handleGenerateVerification = useCallback(
    async (
      entryId: string,
      mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'comprehension' | 'hypothesis-check'>
    ): Promise<GeneratedVerificationTask | null> => {
      const entry = knowledgeRef.current.find((e) => e.id === entryId);
      if (!entry) return null;
      const reservation = tryReserveBudget(1);
      if (!reservation.ok) {
        const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit}).`;
        commitBrainMeta((prev) => ({
          ...prev,
          budget: reservation.budget,
          logs: appendLearningLog(prev.logs, 'budget-limited', msg, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
      try {
        const crossCtx = formatCrossDomainContext(knowledgeRef.current, [entry.domain]);
        const priorPrompts = brainMetaRef.current.verifications
          .filter((v) => v.entryId === entry.id)
          .map((v) => v.prompt)
          .slice(0, 8);
        return await generateVerificationTask(entry, mode, crossCtx, priorPrompts);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Prüfaufgabe konnte nicht erstellt werden.';
        commitBrainMeta((prev) => ({
          ...prev,
          logs: appendLearningLog(prev.logs, 'failed', `Transfer-Prüfung fehlgeschlagen: ${msg}`, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
    },
    [tryReserveBudget, showToast]
  );

  const handleEvaluateVerification = useCallback(
    async (
      entryId: string,
      mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'self-critique' | 'comprehension' | 'hypothesis-check'>,
      prompt: string,
      expectedPoints: string[],
      givenAnswer: string
    ): Promise<VerificationRecord | null> => {
      const entry = knowledgeRef.current.find((e) => e.id === entryId);
      if (!entry) return null;
      const reservation = tryReserveBudget(1);
      if (!reservation.ok) {
        const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit}).`;
        commitBrainMeta((prev) => ({
          ...prev,
          budget: reservation.budget,
          logs: appendLearningLog(prev.logs, 'budget-limited', msg, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
      try {
        const crossCtx = formatCrossDomainContext(knowledgeRef.current, [entry.domain]);
        const evalRes = await evaluateVerificationAnswer(
          entry,
          mode,
          prompt,
          expectedPoints,
          givenAnswer,
          crossCtx
        );
        const record: VerificationRecord = {
          id: createId('ver'),
          entryId: entry.id,
          entryTitle: entry.title,
          domain: entry.domain,
          mode,
          prompt,
          givenAnswer: givenAnswer.trim().slice(0, 1400),
          outcome: evalRes.outcome,
          score: evalRes.score,
          transferScore: evalRes.transferScore,
          reasoningCheck: evalRes.reasoningCheck,
          contradictionsFound: evalRes.contradictionsFound,
          correctionHint: evalRes.correctionHint || undefined,
          createdAt: new Date().toISOString(),
        };
        const updatedEntries = commitKnowledge((prev) =>
          prev.map((e) => {
            if (e.id !== entry.id) return e;
            const reviewed = scheduleNextReview(e, evalRes.outcome, new Date(), {
              deferCountToEvent: true,
            });
            if (evalRes.outcome === 'failed' || evalRes.contradictionsFound.length > 0) {
              const withMistake = advanceCompetenceOnEvent(reviewed, 'mistake', {
                channel: 'verification',
                mistake: evalRes.contradictionsFound[0] || evalRes.reasoningCheck,
                correction: evalRes.correctionHint || 'Erklärung präzisieren und gegen Fakten prüfen.',
                dedupKey: `ver_mistake_${record.id}`,
              });
              if (mode === 'hypothesis-check' && withMistake.scientificMeta) {
                return {
                  ...withMistake,
                  scientificMeta: {
                    ...withMistake.scientificMeta,
                    hypothesisTestStatus: 'contradicted' as const,
                  },
                };
              }
              return withMistake;
            }
            if (mode === 'comprehension') {
              return advanceCompetenceOnEvent(reviewed, 'comprehension', {
                channel: 'verification',
                quizId: record.id,
                score: evalRes.score,
                dedupKey: `ver_comp_${record.id}`,
              });
            }
            if (mode === 'transfer') {
              if (typeof evalRes.transferScore !== 'number') {
                return reviewed;
              }
              return advanceCompetenceOnEvent(reviewed, 'transfer', {
                channel: 'verification',
                evaluationId: record.id,
                transferScore: evalRes.transferScore,
                dedupKey: `ver_transfer_${record.id}`,
                validationMethod: 'online-llm',
              });
            }
            if (mode === 'hypothesis-check') {
              const withComp = advanceCompetenceOnEvent(reviewed, 'comprehension', {
                channel: 'verification',
                quizId: record.id,
                score: evalRes.score,
                dedupKey: `ver_hyp_${record.id}`,
              });
              return {
                ...withComp,
                scientificMeta: {
                  ...(withComp.scientificMeta ?? {}),
                  epistemicTier: 'hypothesis' as const,
                  evidenceSources: withComp.scientificMeta?.evidenceSources ?? [],
                  hypothesisTestStatus: evalRes.outcome === 'passed' ? ('supported' as const) : ('untested' as const),
                },
              };
            }
            return advanceCompetenceOnEvent(reviewed, 'apply', {
              channel: 'verification',
              taskId: record.id,
              success: evalRes.outcome === 'passed',
              score: evalRes.score,
              notes: prompt.slice(0, 120),
              dedupKey: `ver_apply_${record.id}`,
            });
          })
        );
        commitBrainMeta((prev) => {
          const nextErrors =
            evalRes.outcome !== 'passed' || evalRes.contradictionsFound.length > 0
              ? [
                  createErrorRecord(
                    `${mode}: ${entry.title}`,
                    evalRes.contradictionsFound[0] || evalRes.reasoningCheck,
                    evalRes.correctionHint || 'Erklärung präzisieren und gegen Fakten prüfen.'
                  ),
                  ...prev.errors,
                ].slice(0, 60)
              : prev.errors;
          return {
            ...prev,
            verifications: [record, ...prev.verifications].slice(0, 80),
            goals: recomputeGoalStatuses(prev.goals, updatedEntries),
            errors: nextErrors,
            logs: appendLearningLog(
              prev.logs,
              evalRes.outcome === 'passed' ? 'quiz-passed' : 'quiz-failed',
              `Prüfung (${mode}) „${entry.title}“: ${evalRes.score} %${typeof evalRes.transferScore === 'number' ? ` (Transfer ${evalRes.transferScore} %)` : ''}`,
              evalRes.outcome === 'passed',
              entry.domain,
              record.id
            ),
          };
        });
        showToast(
          evalRes.outcome === 'passed'
            ? `Prüfung bestanden (${evalRes.score} %${typeof evalRes.transferScore === 'number' ? `, Transfer ${evalRes.transferScore} %` : ''}).`
            : `Verbesserungsbedarf erkannt (${evalRes.score} %) — Korrekturhinweis dokumentiert.`
        );
        return record;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Selbstüberprüfung fehlgeschlagen.';
        commitBrainMeta((prev) => ({
          ...prev,
          logs: appendLearningLog(prev.logs, 'failed', `Selbstüberprüfung fehlgeschlagen: ${msg}`, false, entry.domain, entry.id),
        }));
        showToast(msg);
        return null;
      }
    },
    [knowledge, tryReserveBudget, showToast]
  );

  const handleCreateHypothesis = useCallback(
    (input: {
      title: string;
      claimDe: string;
      domain: KnowledgeDomain;
      falsificationCriteria: string;
      supportingEntryIds: string[];
    }): KnowledgeEntry => {
      const currentKnowledge = knowledgeRef.current;
      const hyp = formulateHypothesisFromContext({
        ...input,
        knowledge: currentKnowledge,
      });
      const { updatedHypothesis, audit } = verifyHypothesisLocally(hyp, currentKnowledge);
      commitKnowledge((prev) => [updatedHypothesis, ...prev]);
      commitBrainMeta((prev) => ({
        ...prev,
        logs: appendLearningLog(
          prev.logs,
          'learned',
          `Hypothese formuliert (${updatedHypothesis.domain}): „${updatedHypothesis.title}“ — Status: ${audit.verdict}`,
          audit.verdict !== 'contradicted',
          updatedHypothesis.domain,
          updatedHypothesis.id
        ),
      }));
      showToast(
        audit.verdict === 'contradicted'
          ? `Hypothese gespeichert, aber Widerspruch erkannt (${audit.contradictions[0]}).`
          : `Hypothese formuliert & lokal geprüft (${audit.verdict === 'consistent' ? 'gestützt' : 'weitere Belege nötig'}).`
      );
      return updatedHypothesis;
    },
    [commitKnowledge, showToast]
  );

  const handleVerifyHypothesis = useCallback(
    (entryId: string) => {
      const currentKnowledge = knowledgeRef.current;
      const target = currentKnowledge.find((e) => e.id === entryId);
      if (!target) return;
      const { updatedHypothesis, audit } = verifyHypothesisLocally(target, currentKnowledge);
      commitKnowledge((prev) =>
        prev.map((e) => (e.id === entryId ? updatedHypothesis : e))
      );
      commitBrainMeta((prev) => ({
        ...prev,
        logs: appendLearningLog(
          prev.logs,
          audit.verdict === 'contradicted' ? 'failed' : 'learned',
          `Hypothesen-Prüfung „${target.title}“: ${audit.verdict} (${audit.supportingEntries.length} Belege, ${audit.contradictions.length} Widersprüche)`,
          audit.verdict !== 'contradicted',
          target.domain,
          target.id
        ),
      }));
      showToast(
        audit.verdict === 'contradicted'
          ? `Widerspruch gefunden: ${audit.contradictions[0]}`
          : audit.verdict === 'consistent'
            ? `Hypothese durch ${audit.supportingEntries.length} Belege gestützt.`
            : 'Hypothese geprüft: Weitere Belege erforderlich (nicht erfunden).'
      );
    },
    [commitKnowledge, showToast]
  );

  const handleAdoptResearchGoals = useCallback(() => {
    const derived = deriveResearchQuestionsFromGaps(knowledge, brainMeta);
    if (derived.length === 0) {
      showToast('Aktuell keine neuen Forschungsfragen aus Lücken ableitbar.');
      return;
    }
    const existingGoalTitles = new Set(brainMeta.goals.map((g) => g.title.toLowerCase()));
    const freshGoals = derived
      .map((d) => d.goalProposal)
      .filter((g) => !existingGoalTitles.has(g.title.toLowerCase()));
    if (freshGoals.length === 0) {
      showToast('Alle abgeleiteten Forschungsfragen sind bereits als Lernziele erfasst.');
      return;
    }
    commitBrainMeta((prev) => ({
      ...prev,
      goals: [...freshGoals, ...prev.goals].slice(0, 40),
      logs: appendLearningLog(
        prev.logs,
        'next-step-suggested',
        `${freshGoals.length} Forschungsfrage(n) aus Wissenslücken als Lernziel übernommen.`,
        true,
        freshGoals[0].domain,
        freshGoals[0].id
      ),
    }));
    showToast(`${freshGoals.length} Forschungsfrage(n) in Lernziele übernommen.`);
  }, [knowledge, brainMeta, showToast]);

  const handleRunBenchmarks = useCallback(() => {
    const bench = runCognitiveBenchmarkSuite(
      knowledge,
      brainMeta.verifications,
      brainMeta.goals,
      normalizeBudgetForToday(budgetRef.current)
    );
    commitBrainMeta((prev) => ({
      ...prev,
      benchmarks: [bench, ...prev.benchmarks].slice(0, 20),
    }));
    showToast(`Benchmark: ${bench.baselinePassRate} % (${bench.items.filter((i) => i.passed).length}/${bench.items.length} lokal bestanden).`);
  }, [knowledge, brainMeta.verifications, brainMeta.goals, showToast]);

  const handleRefreshSandboxCaps = useCallback(async (): Promise<SandboxRunnerCapabilities | null> => {
    try {
      const caps = await fetchSandboxCapabilities();
      setSandboxState((prev) => ({ ...prev, capabilities: caps }));
      return caps;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sandbox-Status nicht erreichbar.');
      return null;
    }
  }, [showToast]);

  const handleAnalyzeCodebase = useCallback(async (): Promise<CodebaseAnalysisReport | null> => {
    try {
      const report = await runCodebaseAnalysis();
      setSandboxState((prev) => ({
        ...prev,
        lastAnalysis: report,
        capabilities: report.runnerCapabilities,
      }));
      showToast(`Codeanalyse fertig: ${report.totalFiles} Dateien, ${report.findings.length} Hinweise (0 API-Kosten).`);
      return report;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Codeanalyse fehlgeschlagen.');
      return null;
    }
  }, [showToast]);

  const handleProposeSandboxChange = useCallback(
    async (targetFile: string, goal: string): Promise<SandboxChangeProposal | null> => {
      const reservation = tryReserveBudget(1);
      if (!reservation.ok) {
        const msg = `Tagesbudget erreicht (${reservation.budget.callsUsedToday}/${reservation.budget.dailyLimit}).`;
        showToast(msg);
        return null;
      }
      try {
        const proposal = await generateSandboxProposal(targetFile, goal);
        setSandboxState((prev) => ({
          ...prev,
          proposals: [proposal, ...prev.proposals].slice(0, 20),
        }));
        showToast(
          proposal.validationOk
            ? `Sandbox-Vorschlag erstellt (${proposal.hunks.length} Block/Blöcke).`
            : 'Vorschlag erzeugt, aber vom Sicherheits-Validator abgelehnt.'
        );
        return proposal;
      } catch (err) {
        refundBudget(1);
        showToast(err instanceof Error ? err.message : 'Vorschlag konnte nicht erzeugt werden.');
        return null;
      }
    },
    [tryReserveBudget, refundBudget, showToast]
  );

  const handleRunSandboxProposal = useCallback(
    async (
      proposal: SandboxChangeProposal,
      autoRepair: boolean,
      maxRepairAttempts: number
    ): Promise<SandboxRunReport | null> => {
      const desiredRepairs = autoRepair ? Math.max(0, Math.min(2, maxRepairAttempts)) : 0;
      const reservedRepairs = desiredRepairs > 0 && tryReserveBudget(desiredRepairs).ok ? desiredRepairs : 0;
      try {
        const { report, repairApiCallsUsed } = await executeSandboxRun({
          proposal,
          autoRepair: reservedRepairs > 0,
          maxRepairAttempts: reservedRepairs,
          runBuild: true,
        });
        const unused = Math.max(0, reservedRepairs - repairApiCallsUsed);
        if (unused > 0) refundBudget(unused);
        setSandboxState((prev) => ({
          ...prev,
          runs: [report, ...prev.runs].slice(0, 20),
        }));
        showToast(
          report.status === 'passed'
            ? `Sandbox bestanden (${(report.totalDurationMs / 1000).toFixed(1)} s) — Produktivcode unverändert.`
            : `Sandbox-Status: ${report.status} — Bericht gespeichert.`
        );
        return report;
      } catch (err) {
        if (reservedRepairs > 0) refundBudget(reservedRepairs);
        showToast(err instanceof Error ? err.message : 'Sandbox-Lauf fehlgeschlagen.');
        return null;
      }
    },
    [tryReserveBudget, refundBudget, showToast]
  );

  const handleDeleteSandboxProposal = useCallback((proposalId: string) => {
    setSandboxState((prev) => ({
      ...prev,
      proposals: prev.proposals.filter((p) => p.id !== proposalId),
    }));
    showToast('Sandbox-Vorschlag verworfen.');
  }, [showToast]);

  const handleMarkSandboxProposalExported = useCallback((proposalId: string) => {
    setSandboxState((prev) => ({
      ...prev,
      runs: prev.runs.map((r) =>
        r.proposalId === proposalId ? { ...r, approvalStatus: 'exported' } : r
      ),
    }));
    showToast('Patch-Paket exportiert (manuelle Prüfung erforderlich).');
  }, [showToast]);

  const handleExportBackup = useCallback(() => {
    const versionMeta = buildBrainVersionMeta(brainSnapshots[0]?.id, brainMeta.evolutionProposals);
    const codebaseManifest = buildCodebaseManifest();
    const enrichedKnowledge = knowledge.map((k) => ({
      ...k,
      competence: ensureCompetenceRecord(k),
    }));
    const json = exportAllData(threads, memories, personality, voiceSettings, {
      version: 6,
      knowledge: enrichedKnowledge,
      tasks: brainMeta.tasks,
      errors: brainMeta.errors,
      proposals: brainMeta.proposals,
      snapshots: brainSnapshots,
      lastSelfTest,
      quizzes: brainMeta.quizzes,
      logs: brainMeta.logs,
      budget: normalizeBudgetForToday(budgetRef.current),
      evolutionProposals: brainMeta.evolutionProposals,
      versionMeta,
      goals: brainMeta.goals,
      verifications: brainMeta.verifications,
      benchmarks: brainMeta.benchmarks,
      codebaseManifest,
      sandbox: sandboxState,
      pendingChatEvidences: brainMeta.pendingChatEvidences ?? [],
      pendingEvidenceResolutions: brainMeta.pendingEvidenceResolutions ?? [],
      researchCases: readAuthoritativeResearchCases(brainMeta.researchCases),
      progress: {
        totalEntries: knowledge.length,
        learnedEntries: knowledge.filter((k) => k.origin === 'learned').length,
        verifiedEntries: knowledge.filter((k) => k.status === 'verified').length,
        completedTasks: brainMeta.tasks.filter((t) => t.status === 'done').length,
        errorCount: brainMeta.errors.length,
        quizCount: brainMeta.quizzes.length,
        quizPassedCount: brainMeta.quizzes.filter((q) => q.outcome === 'passed').length,
        goalCount: brainMeta.goals.length,
        verificationCount: brainMeta.verifications.length,
        relationCount: countTotalTypedRelations(knowledge),
        sandboxRunCount: sandboxState.runs.length,
        masteredCount: enrichedKnowledge.filter((k) => ensureCompetenceRecord(k).level === 'mastered').length,
        verifiedCount: enrichedKnowledge.filter((k) => ensureCompetenceRecord(k).level === 'verified').length,
        lastUpdatedAt: new Date().toISOString(),
      },
    });
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leonie-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Vollständiges Backup v6 (inkl. Kompetenz-System 4.0) heruntergeladen.');
  }, [threads, memories, personality, voiceSettings, knowledge, brainMeta, brainSnapshots, lastSelfTest, sandboxState, showToast]);

  const handleImportBackup = useCallback((rawJson: string): boolean => {
    const parsed = parseImportedBackup(rawJson);
    if (!parsed) return false;
    if (parsed.threads && parsed.threads.length > 0) {
      setThreads(parsed.threads);
      setActiveThreadId(parsed.threads[0].id);
    }
    if (parsed.memories) setMemories(parsed.memories);
    if (parsed.personality) setPersonality(parsed.personality);
    if (parsed.voice) setVoiceSettings(parsed.voice);
    if (parsed.brain) {
      commitKnowledge(ensureSeedCrossDomainRelations(parsed.brain.knowledge));
      const importedBudget = normalizeBudgetForToday(parsed.brain.budget);
      commitBrainMeta(
        {
          tasks: parsed.brain.tasks,
          errors: parsed.brain.errors,
          proposals: parsed.brain.proposals,
          quizzes: parsed.brain.quizzes ?? [],
          logs: parsed.brain.logs ?? [],
          budget: importedBudget,
          evolutionProposals: parsed.brain.evolutionProposals ?? [],
          goals: parsed.brain.goals ?? [],
          verifications: parsed.brain.verifications ?? [],
          benchmarks: parsed.brain.benchmarks ?? [],
          pendingChatEvidences: parsed.brain.pendingChatEvidences ?? [],
          pendingEvidenceResolutions: sanitizePendingEvidenceResolutions(
            parsed.brain.pendingEvidenceResolutions
          ),
          researchCases: sanitizeResearchCases(parsed.brain.researchCases),
        },
        { authoritativeResearchCases: true }
      );
      setBrainSnapshots(parsed.brain.snapshots);
      saveSnapshots(parsed.brain.snapshots);
      const importedSelfTest = parsed.brain.lastSelfTest ?? null;
      setLastSelfTest(importedSelfTest);
      saveLastSelfTest(importedSelfTest);
      if (parsed.brain.sandbox) {
        setSandboxState(parsed.brain.sandbox);
        saveSandboxState(parsed.brain.sandbox);
      }
    }
    return true;
  }, [commitBrainMeta, commitKnowledge]);

  const handleInstallPWA = useCallback(async () => {
    if (pwa.isInstallable) {
      await pwa.install();
    } else {
      setInstallGuideOpen(true);
    }
  }, [pwa]);

  const headerSubtitle = localModelLoading
    ? 'Lokales Modell wird geladen'
    : !isOnline
      ? loadedLocalModelId
        ? 'Lokales Modell aktiv'
        : 'Kein lokales Modell verfügbar'
      : serverConfigured === false
        ? 'Verbindungsfehler'
        : wakeWord.status === 'listening'
          ? 'Weckwort aktiv'
          : activePanel === 'chat'
            ? 'Online'
            : activePanel === 'memories'
              ? 'Erinnerungen'
              : activePanel === 'brain'
                ? 'Gehirn · v1.0'
                : activePanel === 'voice'
                  ? 'Stimme & Weckwort'
                  : activePanel === 'personality'
                    ? 'Persönlichkeit'
                    : 'Offline & iOS-Plan';

  const shellStyle =
    viewport.height !== null
      ? {
          top: `${viewport.offsetTop}px`,
          height: `${viewport.height}px`,
        }
      : {
          top: 0,
          height: '100dvh',
        };

  const headerEcgState =
    starterLoading || isStreaming
      ? 'thinking'
      : tts.isSpeaking
        ? 'speaking'
        : 'idle';

  return (
    <div
      style={shellStyle}
      className="fixed left-0 right-0 flex w-full overflow-hidden bg-[#050507] text-[#F2EFEA] safe-x"
    >
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        threads={threads}
        activeThreadId={activeThreadId}
        onSelectThread={setActiveThreadId}
        onNewThread={handleNewThread}
        onDeleteThread={handleDeleteThread}
        activePanel={activePanel}
        onSelectPanel={setActivePanel}
        memoryCount={memories.length}
        isOnline={isOnline}
        hasLocalModel={Boolean(loadedLocalModelId)}
        canInstallPWA={pwa.isInstallable}
        showIOSInstallHint={!pwa.isInstalled && pwa.isIOS}
        onInstallPWA={handleInstallPWA}
      />

      {/* Right Main Column */}
      <div className="flex min-w-0 min-h-0 flex-1 flex-col h-full bg-[#050507]">
        {/* Compact Top Bar (<= 52px on mobile, well below 15% cap) */}
        <header className="flex-none border-b border-white/[0.06] bg-[#07080B]/92 backdrop-blur-xl safe-top">
          <div className="flex h-[52px] items-center justify-between gap-3 px-3 sm:px-5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Menü öffnen"
                className="lg:hidden min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center text-[#C8CCD4] hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <Menu className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => setActivePanel('chat')}
                className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
              >
                <span className="lg:hidden shrink-0">
                  <LeonieAvatar size="sm" state={headerEcgState} />
                </span>
                <span className="font-display text-[17px] font-semibold tracking-tight text-[#F2EFEA] whitespace-nowrap shrink-0">
                  Leonie
                </span>
                <span className="text-[12px] text-[#7D8390] truncate">
                  {headerSubtitle}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {tts.isSpeaking && (
                <button
                  type="button"
                  onClick={tts.stop}
                  aria-label="Vorlesen stoppen"
                  className="min-h-[42px] rounded-xl bg-[#A8202B]/20 border border-[#B92531]/30 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#F2AEB5] whitespace-nowrap cursor-pointer"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span className="hidden sm:inline">Stopp</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleNewThread}
                aria-label="Neuer Chat"
                title="Neuer Chat"
                className="lg:hidden min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center text-[#989DA8] hover:bg-white/[0.06] hover:text-[#F2EFEA] cursor-pointer"
              >
                <Plus className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  tts.unlock();
                  setVoiceModeOpen(true);
                }}
                aria-label="Sprachmodus öffnen"
                title="Sprachmodus"
                className="min-h-[42px] rounded-xl border border-white/[0.09] bg-[#101218] hover:bg-[#171B24] hover:border-[#B92531]/35 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#EDE9E4] transition-colors whitespace-nowrap cursor-pointer"
              >
                <AudioLines className="h-4 w-4 text-[#D93848]" />
                <span className="hidden sm:inline">Sprachmodus</span>
              </button>
            </div>
          </div>
        </header>

        {/* Quiet offline strip when disconnected */}
        {!isOnline && (
          <div className="flex-none border-b border-[#D69E4E]/20 bg-[#D69E4E]/10 px-4 py-1.5 flex items-center justify-between gap-2 text-[12.5px] text-[#F0C886]">
            <span className="flex items-center gap-2 truncate">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              {localModelLoading
                ? 'Lokales Modell wird geladen …'
                : loadedLocalModelId
                  ? 'Lokales Modell aktiv — antwortet direkt auf deinem Gerät.'
                  : hasCachedLocalModel
                    ? 'Kein lokales Modell verfügbar — Modell liegt im Cache bereit zum Aktivieren.'
                    : 'Kein lokales Modell verfügbar — Rechner, Erinnerungen und Verlauf funktionieren offline.'}
            </span>
            <button
              type="button"
              onClick={() => setActivePanel('offline')}
              className="underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Details
            </button>
          </div>
        )}

        {/* Active Panel Content */}
        {activePanel === 'chat' && (
          <ChatErrorBoundary>
            <div
              ref={chatScrollRef}
              onScroll={handleChatScroll}
              className="chat-scroll relative flex-1 min-h-0 px-4 py-5 sm:px-6"
            >
              <div className="mx-auto max-w-3xl">
                {activeThread.messages.length === 0 ? (
                  <div className="py-6 sm:py-14 flex flex-col items-center text-center">
                    <LeonieEcgCover state={headerEcgState} />

                    <h1 className="mt-6 font-display text-[26px] sm:text-[34px] font-semibold tracking-tight text-[#F2EFEA] text-balance">
                      Na, endlich mal Zeit gefunden?
                    </h1>
                    <p className="mt-2.5 max-w-md text-[15px] leading-[1.6] text-[#989DA8]">
                      Frag mich was, quatsch mich voll oder sag einfach kurz Bescheid — ich
                      antworte schnell, ehrlich und meistens auch ohne Filter.
                    </p>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                      {personality.autoStarter && isOnline && (
                        <button
                          type="button"
                          onClick={handleConversationStarter}
                          disabled={starterLoading}
                          className="min-h-[44px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-60 px-5 inline-flex items-center gap-2 text-[14px] font-medium text-[#FAF6F6] shadow-[0_8px_28px_rgba(168,32,43,0.28)] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Sparkles className="h-4 w-4" />
                          {starterLoading ? 'Überlegt …' : 'Lass Leonie anfangen'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          tts.unlock();
                          setVoiceModeOpen(true);
                        }}
                        className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#101218] hover:bg-[#171B24] hover:border-[#B92531]/35 px-4 inline-flex items-center gap-2 text-[14px] font-medium text-[#EDE9E4] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <AudioLines className="h-4 w-4 text-[#D93848]" />
                        Direkt sprechen
                      </button>
                    </div>

                    {/* Varied German topic starters */}
                    <div className="mt-9 w-full max-w-2xl">
                      <div className="mb-3 text-[12px] text-[#686E7A]">
                        Oder such dir ein Thema aus
                      </div>
                      <div className="flex flex-wrap justify-center gap-2">
                        {TOPIC_SUGGESTIONS.map((topic) => (
                          <button
                            key={topic.label}
                            type="button"
                            onClick={() => void sendMessageText(topic.prompt)}
                            className="min-h-[40px] rounded-xl border border-white/[0.08] bg-[#0B0D12] hover:bg-[#141822] hover:border-[#B92531]/35 px-3.5 text-[13.5px] text-[#D8D4CE] transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {topic.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-6 pb-3">
                    {activeThread.messages.map((msg, idx) => {
                      const isLast = idx === activeThread.messages.length - 1;
                      return (
                        <MessageItem
                          key={msg.id}
                          message={msg}
                          isSpeakingThis={tts.speakingMessageId === msg.id && !tts.isLoadingAudio}
                          isLoadingAudioThis={tts.isLoadingAudio && tts.speakingMessageId === msg.id}
                          ttsSupported={tts.supported}
                          onToggleSpeak={handleToggleSpeakMessage}
                          onRetry={isLast && msg.error ? handleRetryLast : undefined}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {showScrollBottom && (
                <button
                  type="button"
                  onClick={() => scrollToBottom('smooth')}
                  aria-label="Nach unten scrollen"
                  className="sticky bottom-3 left-1/2 -translate-x-1/2 z-10 min-h-[40px] rounded-full border border-white/[0.12] bg-[#101218]/95 backdrop-blur-md px-3.5 inline-flex items-center gap-1.5 text-[12.5px] text-[#EDE9E4] shadow-lg hover:bg-[#181C26] cursor-pointer"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  Neueste
                </button>
              )}
            </div>

            <Composer
              value={input}
              onChange={setInput}
              onSend={() => void sendMessageText(input)}
              onStopStream={handleStopStream}
              isStreaming={isStreaming}
              streamStatus={streamStatus}
              isListening={dictation.isListening}
              isTranscribing={dictation.isTranscribing}
              recordingSeconds={dictation.recordingSeconds}
              activeEngine={dictation.activeEngine}
              interimText={dictation.interimText}
              sttSupported={dictation.supported}
              onToggleMic={() => {
                tts.unlock();
                if (dictation.isListening) {
                  dictation.stop();
                } else {
                  tts.stop();
                  dictation.start();
                }
              }}
              onOpenVoiceMode={() => {
                tts.unlock();
                dictation.stop();
                setVoiceModeOpen(true);
              }}
              webSearchMode={personality.webSearchMode}
              onCycleWebSearch={handleCycleWebSearch}
              keyboardOpen={viewport.keyboardOpen}
              isOnline={isOnline}
              hasLocalModel={Boolean(loadedLocalModelId)}
              micError={dictation.error}
              onClearMicError={dictation.clearError}
              onFocusInput={() => {
                if (stickToBottomRef.current) {
                  window.setTimeout(() => scrollToBottom('auto'), 120);
                }
              }}
            />
          </ChatErrorBoundary>
        )}

        {activePanel === 'memories' && (
          <MemoryPanel
            memories={memories}
            onAddMemory={handleAddMemory}
            onUpdateMemory={handleUpdateMemory}
            onDeleteMemory={handleDeleteMemory}
            onClearAll={handleClearAllMemories}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
          />
        )}

        {activePanel === 'brain' && (
          <BrainPanel
            isOnline={isOnline}
            memories={memories}
            personality={personality}
            knowledge={knowledge}
            tasks={brainMeta.tasks}
            errors={brainMeta.errors}
            proposals={brainMeta.proposals}
            quizzes={brainMeta.quizzes}
            logs={brainMeta.logs}
            budget={brainMeta.budget}
            evolutionProposals={brainMeta.evolutionProposals}
            goals={brainMeta.goals}
            verifications={brainMeta.verifications}
            benchmarks={brainMeta.benchmarks}
            pendingChatEvidences={brainMeta.pendingChatEvidences}
            pendingEvidenceResolutions={brainMeta.pendingEvidenceResolutions}
            onAssignPendingEvidence={handleAssignPendingEvidence}
            onDismissPendingEvidence={handleDismissPendingEvidence}
            onRestorePendingEvidence={handleRestorePendingEvidence}
            snapshots={brainSnapshots}
            lastSelfTest={lastSelfTest}
            onAddOrUpdateKnowledge={handleAddOrUpdateKnowledge}
            onDeleteKnowledge={handleDeleteKnowledge}
            onAddLearningTask={handleAddLearningTask}
            onRunLearningTask={handleRunLearningTask}
            onDeleteLearningTask={handleDeleteLearningTask}
            onSuggestNextStep={handleSuggestNextStep}
            onRunControlledCycle={handleRunControlledCycle}
            onGenerateQuiz={handleGenerateQuiz}
            onEvaluateQuiz={handleEvaluateQuiz}
            onSuggestGoals={handleSuggestGoals}
            onUpdateGoalStatus={handleUpdateGoalStatus}
            onAddTypedRelation={handleAddTypedRelation}
            onSetDailyLimit={handleSetDailyLimit}
            onGenerateVerification={handleGenerateVerification}
            onEvaluateVerification={handleEvaluateVerification}
            onRunBenchmarks={handleRunBenchmarks}
            onAnalyzeCapabilities={handleAnalyzeCapabilities}
            onUpdateEvolutionStatus={handleUpdateEvolutionStatus}
            onMarkReviewed={handleMarkKnowledgeReviewed}
            onAddErrorRecord={handleAddErrorRecord}
            onAddProposal={handleAddProposal}
            onUpdateProposalStatus={handleUpdateProposalStatus}
            onCreateSnapshot={handleCreateSnapshot}
            onRestoreSnapshot={handleRestoreSnapshot}
            onDeleteSnapshot={handleDeleteSnapshot}
            onRunSelfTests={handleRunBrainSelfTests}
            sandboxState={sandboxState}
            onRefreshSandboxCaps={handleRefreshSandboxCaps}
            onAnalyzeCodebase={handleAnalyzeCodebase}
            onProposeSandboxChange={handleProposeSandboxChange}
            onRunSandboxProposal={handleRunSandboxProposal}
            onDeleteSandboxProposal={handleDeleteSandboxProposal}
            onMarkSandboxProposalExported={handleMarkSandboxProposalExported}
            onExecuteAutonomousCycle={handleExecuteAutonomousCycle}
            onCreateHypothesis={handleCreateHypothesis}
            onVerifyHypothesis={handleVerifyHypothesis}
            onAdoptResearchGoals={handleAdoptResearchGoals}
            onToast={showToast}
          />
        )}

        {activePanel === 'voice' && (
          <VoicePanel
            settings={voiceSettings}
            onChange={setVoiceSettings}
            germanVoices={tts.germanVoices}
            activeVoice={tts.activeVoice}
            ttsSupported={tts.supported}
            sttSupported={dictation.supported}
            hasBrowserSTT={dictation.hasBrowserSTT}
            serverAudioAvailable={serverAudioAvailable}
            isLoadingAudio={tts.isLoadingAudio}
            wakeWordStatus={wakeWord.status}
            isSpeaking={tts.isSpeaking}
            onTestVoice={() => {
              tts.unlock();
              tts.speak(
                'Hey, ich bin Leonie. Wenn dir diese Stimme gefällt, bleiben wir einfach dabei — sonst such dir ruhig eine andere aus.'
              );
            }}
            onStopVoice={tts.stop}
          />
        )}

        {activePanel === 'personality' && (
          <PersonalityPanel settings={personality} onChange={setPersonality} />
        )}

        {activePanel === 'offline' && (
          <OfflinePanel
            isOnline={isOnline}
            serverConfigured={serverConfigured}
            activeModel={activeModel}
            primaryCooldownActive={primaryCooldownActive}
            primaryCooldownMinutes={primaryCooldownMinutes}
            loadedModelId={loadedLocalModelId}
            onModelChange={setLoadedLocalModelId}
            onLoadingChange={setLocalModelLoading}
            onCacheStateChange={setHasCachedLocalModel}
            onRefreshHealth={() => void refreshHealth()}
          />
        )}
      </div>

      {/* Subtle transient notification toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[64px] left-1/2 -translate-x-1/2 z-[60] max-w-[90vw] rounded-xl border border-white/[0.1] bg-[#0E1016]/95 px-4 py-2 text-[13px] text-[#F2EFEA] shadow-xl backdrop-blur-md truncate"
        >
          {toast}
        </div>
      )}

      {/* Voice Conversation Mode */}
      <VoiceModeModal
        open={voiceModeOpen}
        onClose={() => setVoiceModeOpen(false)}
        onSendTurn={(text) => sendMessageText(text, { voiceMode: true })}
        isSpeaking={tts.isSpeaking}
        isLoadingAudio={tts.isLoadingAudio}
        speak={tts.speak}
        stopSpeaking={tts.stop}
        unlockAudio={tts.unlock}
        ttsSupported={tts.supported}
        activeVoiceLabel={
          (voiceSettings.ttsMode ?? 'auto') === 'server'
            ? 'Online-HD (Deutsch)'
            : tts.activeVoice?.name || (isOnline ? 'Automatisch (Online-HD)' : 'Gerätestimme')
        }
        sttMode={voiceSettings.sttMode ?? 'auto'}
        isOnline={isOnline}
      />

      {/* iOS Safari Install Guide */}
      <InstallGuideModal
        open={installGuideOpen}
        onClose={() => setInstallGuideOpen(false)}
      />

      {/* In-app Confirmation Dialog (replaces window.confirm) */}
      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description ?? ''}
        onConfirm={() => confirmState?.action()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
