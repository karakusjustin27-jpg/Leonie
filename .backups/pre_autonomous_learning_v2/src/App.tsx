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
  KnowledgeDomain,
  KnowledgeEntry,
  SelfTestReport,
} from './types/brain';
import {
  deleteKnowledgeEntry,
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
  createErrorRecord,
  createImprovementProposal,
  createLearningTask,
  detectKnowledgeGap,
  formatKnowledgeGapContext,
  loadBrainMeta,
  runOnlineLearningTask,
  saveBrainMeta,
} from './services/brain/learningEngine';
import {
  createBrainSnapshot,
  deleteSnapshot,
  listSnapshots,
  runBrainSelfTests,
  saveSnapshots,
} from './services/brain/safetyGuard';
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
  extractMemoriesInBackground,
  fetchConversationStarter,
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
import { LeonieAvatar } from './components/LeonieAvatar';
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

  // Brain v1.0 state — strictly separated from personal memories & chat threads
  const [knowledge, setKnowledge] = useState<KnowledgeEntry[]>(() => loadKnowledge());
  const [brainMeta, setBrainMeta] = useState(() => loadBrainMeta());
  const [brainSnapshots, setBrainSnapshots] = useState<BrainSnapshot[]>(() => listSnapshots());
  const [lastSelfTest, setLastSelfTest] = useState<SelfTestReport | null>(null);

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

  useEffect(() => {
    saveBrainMeta(brainMeta);
  }, [brainMeta]);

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
          setStreamStatus('Lokales Modell antwortet …');
          try {
            const full = await streamLocalWebLLMReply(
              [...priorHistory, { role: 'user', content: text }],
              (chunk) => {
                patchAssistantMessage(
                  threadId,
                  assistantId,
                  (m) => ({ ...m, content: m.content + chunk, isStreaming: true }),
                  'local-llm'
                );
              },
              { memories, personality }
            );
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
            return cleanFull;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Lokales Modell hatte einen Fehler.';
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({ ...m, content: msg, error: true, isStreaming: false }),
              'local-llm'
            );
            setIsStreaming(false);
            setStreamStatus(null);
            return null;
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
      let brainContext = '';
      if (needsDeepReasoning(text)) {
        const trace = analyzeProblemLocally(text, knowledge);
        const gap = detectKnowledgeGap(text, knowledge);
        const baseCtx = formatReasoningContextForPrompt(trace);
        const gapCtx = gap ? formatKnowledgeGapContext(gap) : '';
        brainContext = [baseCtx, gapCtx].filter(Boolean).join('\n\n').slice(0, 2200);

        if (gap) {
          setBrainMeta((prev) => {
            const normQ = gap.learningQuestion.toLowerCase();
            if (prev.tasks.some((t) => t.question.toLowerCase() === normQ)) return prev;
            const autoTask = createLearningTask(gap.domain, gap.learningQuestion, gap.reason);
            return { ...prev, tasks: [autoTask, ...prev.tasks].slice(0, 80) };
          });
        }
      }

      const controller = new AbortController();
      streamAbortRef.current = controller;
      setStreamStatus('Leonie antwortet …');

      try {
        const result = await streamChatWithLeonie({
          messages: [...priorHistory, { role: 'user', content: text }],
          memories,
          personality,
          recentOpeners,
          webSearch: personality.webSearchMode,
          voiceMode: opts?.voiceMode,
          ...(brainContext ? { brainContext } : {}),
          signal: controller.signal,
          onStatus: (st) => setStreamStatus(st.text),
          onDelta: (chunk) => {
            if (!chunk) return;
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({ ...m, content: m.content + chunk, isStreaming: true }),
              'online'
            );
          },
          onSources: (sources: SourceCitation[]) => {
            patchAssistantMessage(
              threadId,
              assistantId,
              (m) => ({ ...m, sources }),
              'online'
            );
          },
        });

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
      setKnowledge((prev) => upsertKnowledgeEntry(prev, { ...input, origin: input.id ? undefined : 'user' }).entries);
      showToast(input.id ? 'Wissenseintrag aktualisiert.' : 'Wissen gespeichert.');
    },
    [showToast]
  );

  const handleDeleteKnowledge = useCallback(
    (id: string) => {
      const target = knowledge.find((e) => e.id === id);
      setConfirmState({
        title: 'Wissenseintrag löschen?',
        description: `Möchtest du „${target?.title ?? 'diesen Eintrag'}“ wirklich aus dem Wissensspeicher entfernen?`,
        action: () => {
          setKnowledge((prev) => deleteKnowledgeEntry(prev, id));
          setConfirmState(null);
          showToast('Wissenseintrag entfernt.');
        },
      });
    },
    [knowledge, showToast]
  );

  const handleAddLearningTask = useCallback(
    (domain: KnowledgeDomain, question: string) => {
      const task = createLearningTask(domain, question);
      setBrainMeta((prev) => ({ ...prev, tasks: [task, ...prev.tasks].slice(0, 80) }));
      showToast('Lernaufgabe gespeichert.');
    },
    [showToast]
  );

  const handleRunLearningTask = useCallback(
    async (taskId: string) => {
      const task = brainMeta.tasks.find((t) => t.id === taskId);
      if (!task) return;
      try {
        const learned = await runOnlineLearningTask(task.question, task.domain);
        const now = new Date().toISOString();
        let entryId = '';
        setKnowledge((prev) => {
          const res = upsertKnowledgeEntry(prev, {
            domain: learned.domain,
            title: learned.title,
            content: learned.uncertaintyNote
              ? `${learned.content}\n\nHinweis: ${learned.uncertaintyNote}`
              : learned.content,
            category: learned.category,
            confidence: learned.confidence,
            source: learned.source,
            sourceUrl: learned.sourceUrl,
            origin: 'learned',
          });
          entryId = res.entry.id;
          return res.entries;
        });
        setBrainMeta((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId
              ? { ...t, status: 'done', completedAt: now, resultEntryId: entryId, errorNote: undefined }
              : t
          ),
        }));
        showToast(`Gelernt: „${learned.title}“`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Online-Lernen fehlgeschlagen.';
        setBrainMeta((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId ? { ...t, status: 'failed', errorNote: msg } : t
          ),
        }));
        showToast(msg);
      }
    },
    [brainMeta.tasks, showToast]
  );

  const handleDeleteLearningTask = useCallback((taskId: string) => {
    setBrainMeta((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
    }));
  }, []);

  const handleMarkKnowledgeReviewed = useCallback(
    (entryId: string) => {
      const now = new Date().toISOString();
      setKnowledge((prev) =>
        prev.map((e) => (e.id === entryId ? { ...e, lastReviewedAt: now, updatedAt: now } : e))
      );
      showToast('Überprüfung vermerkt.');
    },
    [showToast]
  );

  const handleAddErrorRecord = useCallback(
    (topic: string, mistake: string, lesson: string) => {
      const rec = createErrorRecord(topic, mistake, lesson);
      setBrainMeta((prev) => ({ ...prev, errors: [rec, ...prev.errors].slice(0, 60) }));
      showToast('Lernfehler protokolliert.');
    },
    [showToast]
  );

  const handleAddProposal = useCallback(
    (title: string, description: string, area: ImprovementProposal['area']) => {
      const prop = createImprovementProposal(title, description, area);
      setBrainMeta((prev) => ({ ...prev, proposals: [prop, ...prev.proposals].slice(0, 40) }));
      showToast('Vorschlag gespeichert (wartet auf Freigabe).');
    },
    [showToast]
  );

  const handleUpdateProposalStatus = useCallback(
    (id: string, status: ImprovementProposal['status']) => {
      setBrainMeta((prev) => ({
        ...prev,
        proposals: prev.proposals.map((p) => (p.id === id ? { ...p, status } : p)),
      }));
      showToast(status === 'approved' ? 'Vorschlag freigegeben.' : 'Vorschlag abgelehnt.');
    },
    [showToast]
  );

  const handleCreateSnapshot = useCallback(
    (label: string) => {
      const res = createBrainSnapshot(
        label,
        knowledge,
        brainMeta.tasks,
        brainMeta.errors,
        brainMeta.proposals,
        memories,
        personality
      );
      setBrainSnapshots(res.snapshots);
      showToast(`Schnappschuss „${res.snapshot.label}“ erstellt.`);
    },
    [knowledge, brainMeta, memories, personality, showToast]
  );

  const handleRestoreSnapshot = useCallback(
    (snap: BrainSnapshot) => {
      setConfirmState({
        title: 'Wissensstand wiederherstellen?',
        description: `Stellt „${snap.label}“ (${snap.knowledgeCount} Wissenseinträge) wieder her. Deine persönlichen Erinnerungen und Chats bleiben unberührt.`,
        action: () => {
          setKnowledge(snap.knowledgeEntries);
          setBrainMeta({
            tasks: snap.learningTasks,
            errors: snap.learningErrors,
            proposals: snap.proposals,
          });
          setConfirmState(null);
          showToast(`Stand „${snap.label}“ wiederhergestellt.`);
        },
      });
    },
    [showToast]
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
    showToast(`Selbsttests: ${report.passed}/${report.total} bestanden.`);
  }, [knowledge, memories, personality, showToast]);

  const handleExportBackup = useCallback(() => {
    const json = exportAllData(threads, memories, personality, voiceSettings, {
      version: 1,
      knowledge,
      tasks: brainMeta.tasks,
      errors: brainMeta.errors,
      proposals: brainMeta.proposals,
      snapshots: brainSnapshots,
      lastSelfTest,
      progress: {
        totalEntries: knowledge.length,
        learnedEntries: knowledge.filter((k) => k.origin === 'learned').length,
        verifiedEntries: knowledge.filter((k) => k.status === 'verified').length,
        completedTasks: brainMeta.tasks.filter((t) => t.status === 'done').length,
        errorCount: brainMeta.errors.length,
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
    showToast('Vollständiges Backup (inkl. Gehirn-Daten) heruntergeladen.');
  }, [threads, memories, personality, voiceSettings, knowledge, brainMeta, brainSnapshots, lastSelfTest, showToast]);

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
      setKnowledge(parsed.brain.knowledge);
      setBrainMeta({
        tasks: parsed.brain.tasks,
        errors: parsed.brain.errors,
        proposals: parsed.brain.proposals,
      });
      setBrainSnapshots(parsed.brain.snapshots);
      saveSnapshots(parsed.brain.snapshots);
      setLastSelfTest(parsed.brain.lastSelfTest);
    }
    return true;
  }, []);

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

  return (
    <div
      style={shellStyle}
      className="fixed left-0 right-0 flex w-full overflow-hidden bg-[#0A0B0D] text-[#F0ECE6] safe-x"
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
      <div className="flex min-w-0 flex-1 flex-col h-full bg-[#0A0B0D]">
        {/* Compact Top Bar (<= 52px on mobile, well below 15% cap) */}
        <header className="flex-none border-b border-white/[0.07] bg-[#0D0F13]/95 backdrop-blur-md safe-top">
          <div className="flex h-[52px] items-center justify-between gap-3 px-3 sm:px-5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Menü öffnen"
                className="lg:hidden min-h-[42px] min-w-[42px] rounded-xl inline-flex items-center justify-center text-[#C8CCD4] hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <Menu className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => setActivePanel('chat')}
                className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
              >
                <span className="font-display text-[17px] font-semibold tracking-tight text-[#F0ECE6] whitespace-nowrap shrink-0">
                  Leonie
                </span>
                <span className="text-[12px] text-[#7E8592] truncate">
                  {headerSubtitle}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {tts.isSpeaking && (
                <button
                  type="button"
                  onClick={tts.stop}
                  aria-label="Vorlesen stoppen"
                  className="min-h-[40px] rounded-xl bg-[#D48A6A]/18 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#EBB096] whitespace-nowrap cursor-pointer"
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
                className="lg:hidden min-h-[42px] min-w-[42px] rounded-xl inline-flex items-center justify-center text-[#9A9FA9] hover:bg-white/[0.06] hover:text-[#F0ECE6] cursor-pointer"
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
                className="min-h-[40px] rounded-xl border border-white/[0.09] bg-[#161920] hover:bg-[#20242D] px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#EDE9E2] transition-colors whitespace-nowrap cursor-pointer"
              >
                <AudioLines className="h-4 w-4 text-[#D48A6A]" />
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
                  <div className="py-10 sm:py-16 flex flex-col items-center text-center">
                    <LeonieAvatar size="lg" />
                    <h1 className="mt-5 font-display text-[28px] sm:text-[34px] font-semibold tracking-tight text-[#F0ECE6] text-balance">
                      Na, endlich mal Zeit gefunden?
                    </h1>
                    <p className="mt-2 max-w-md text-[15px] leading-[1.6] text-[#9A9FA9]">
                      Frag mich was, quatsch mich voll oder sag einfach kurz Bescheid — ich
                      antworte schnell, ehrlich und meistens auch ohne Filter.
                    </p>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                      {personality.autoStarter && isOnline && (
                        <button
                          type="button"
                          onClick={handleConversationStarter}
                          disabled={starterLoading}
                          className="min-h-[42px] rounded-xl bg-[#D48A6A] hover:bg-[#DE997B] disabled:opacity-60 px-4 inline-flex items-center gap-2 text-[14px] font-medium text-[#0A0B0D] transition-colors whitespace-nowrap cursor-pointer"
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
                        className="min-h-[42px] rounded-xl border border-white/[0.1] bg-[#161920] hover:bg-[#20242D] px-4 inline-flex items-center gap-2 text-[14px] font-medium text-[#EDE9E2] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <AudioLines className="h-4 w-4 text-[#D48A6A]" />
                        Direkt sprechen
                      </button>
                    </div>

                    {/* Varied German topic starters */}
                    <div className="mt-10 w-full max-w-2xl">
                      <div className="mb-3 text-[12px] text-[#6C727E]">
                        Oder such dir ein Thema aus
                      </div>
                      <div className="flex flex-wrap justify-center gap-2">
                        {TOPIC_SUGGESTIONS.map((topic) => (
                          <button
                            key={topic.label}
                            type="button"
                            onClick={() => void sendMessageText(topic.prompt)}
                            className="min-h-[38px] rounded-xl border border-white/[0.08] bg-[#12151A] hover:bg-[#1B1F27] hover:border-white/[0.14] px-3.5 text-[13.5px] text-[#D2CEC8] transition-colors whitespace-nowrap cursor-pointer"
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
                  className="sticky bottom-3 left-1/2 -translate-x-1/2 z-10 min-h-[38px] rounded-full border border-white/[0.12] bg-[#181B22]/95 px-3.5 inline-flex items-center gap-1.5 text-[12.5px] text-[#EDE9E2] shadow-lg hover:bg-[#222630] cursor-pointer"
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
            snapshots={brainSnapshots}
            lastSelfTest={lastSelfTest}
            onAddOrUpdateKnowledge={handleAddOrUpdateKnowledge}
            onDeleteKnowledge={handleDeleteKnowledge}
            onAddLearningTask={handleAddLearningTask}
            onRunLearningTask={handleRunLearningTask}
            onDeleteLearningTask={handleDeleteLearningTask}
            onMarkReviewed={handleMarkKnowledgeReviewed}
            onAddErrorRecord={handleAddErrorRecord}
            onAddProposal={handleAddProposal}
            onUpdateProposalStatus={handleUpdateProposalStatus}
            onCreateSnapshot={handleCreateSnapshot}
            onRestoreSnapshot={handleRestoreSnapshot}
            onDeleteSnapshot={handleDeleteSnapshot}
            onRunSelfTests={handleRunBrainSelfTests}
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
          className="fixed top-[64px] left-1/2 -translate-x-1/2 z-[60] max-w-[90vw] rounded-xl border border-white/[0.12] bg-[#1A1E26]/95 px-4 py-2 text-[13px] text-[#F0ECE6] shadow-xl backdrop-blur-md truncate"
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
