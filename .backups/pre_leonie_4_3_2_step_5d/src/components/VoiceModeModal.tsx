import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, Square, Volume2, X } from 'lucide-react';
import { LeonieAvatar } from './LeonieAvatar';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';

interface VoiceModeModalProps {
  open: boolean;
  onClose: () => void;
  onSendTurn: (text: string) => Promise<string | null>;
  isSpeaking: boolean;
  isLoadingAudio?: boolean;
  speak: (text: string, messageId?: string, onEnd?: () => void) => boolean;
  stopSpeaking: () => void;
  unlockAudio: () => void;
  ttsSupported: boolean;
  activeVoiceLabel: string;
  sttMode?: 'auto' | 'device' | 'server';
  isOnline?: boolean;
}

type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

function formatRecTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function VoiceModeModal({
  open,
  onClose,
  onSendTurn,
  isSpeaking,
  isLoadingAudio = false,
  speak,
  stopSpeaking,
  unlockAudio,
  ttsSupported,
  activeVoiceLabel,
  sttMode = 'auto',
  isOnline = true,
}: VoiceModeModalProps) {
  const [phase, setPhase] = useState<VoiceState>('idle');
  const [userTranscript, setUserTranscript] = useState('');
  const [assistantLine, setAssistantLine] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [handsFreeBargeIn, setHandsFreeBargeIn] = useState(true);

  const activeRef = useRef(false);
  const autoLoopRef = useRef(true);
  const handsFreeRef = useRef(true);
  handsFreeRef.current = handsFreeBargeIn;
  const sessionGenRef = useRef(0);
  const relistenTimerRef = useRef<number | null>(null);

  // Local-only echo-cancelled RMS monitor used strictly for hands-free interruption while Leonie speaks.
  // Never recorded or uploaded anywhere; always torn down before starting STT to avoid duplicate mic streams.
  const bargeStreamRef = useRef<MediaStream | null>(null);
  const bargeCtxRef = useRef<AudioContext | null>(null);
  const bargeTimerRef = useRef<number | null>(null);
  const bargeStartDelayRef = useRef<number | null>(null);

  const clearRelistenTimer = useCallback(() => {
    if (relistenTimerRef.current !== null) {
      window.clearTimeout(relistenTimerRef.current);
      relistenTimerRef.current = null;
    }
  }, []);

  const stopBargeInMonitor = useCallback(() => {
    if (bargeStartDelayRef.current !== null) {
      window.clearTimeout(bargeStartDelayRef.current);
      bargeStartDelayRef.current = null;
    }
    if (bargeTimerRef.current !== null) {
      window.clearInterval(bargeTimerRef.current);
      bargeTimerRef.current = null;
    }
    if (bargeCtxRef.current) {
      const ctx = bargeCtxRef.current;
      bargeCtxRef.current = null;
      ctx.close().catch(() => {
        // ignore
      });
    }
    if (bargeStreamRef.current) {
      for (const track of bargeStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      bargeStreamRef.current = null;
    }
  }, []);

  const scheduleRelisten = useCallback(
    (delayMs: number, expectedGen: number) => {
      clearRelistenTimer();
      relistenTimerRef.current = window.setTimeout(() => {
        relistenTimerRef.current = null;
        if (
          !activeRef.current ||
          !autoLoopRef.current ||
          sessionGenRef.current !== expectedGen
        ) {
          return;
        }
        startListeningRef.current();
      }, delayMs);
    },
    [clearRelistenTimer]
  );

  const startBargeInMonitor = useCallback(
    (expectedGen: number) => {
      stopBargeInMonitor();
      if (!handsFreeRef.current) return;
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof AudioContext === 'undefined'
      ) {
        return;
      }

      // Brief grace period so initial TTS speaker burst does not self-interrupt on iPhone 14 Pro.
      bargeStartDelayRef.current = window.setTimeout(() => {
        bargeStartDelayRef.current = null;
        if (!activeRef.current || sessionGenRef.current !== expectedGen) return;

        void (async () => {
          let stream: MediaStream;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
          } catch {
            // Mic busy or denied — tap-to-interrupt still works cleanly.
            return;
          }

          if (!activeRef.current || sessionGenRef.current !== expectedGen) {
            for (const t of stream.getTracks()) t.stop();
            return;
          }

          bargeStreamRef.current = stream;
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext })
                .webkitAudioContext;
            const ctx = new AudioCtx();
            bargeCtxRef.current = ctx;
            if (ctx.state === 'suspended') {
              void ctx.resume().catch(() => {});
            }
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);
            const samples = new Uint8Array(analyser.fftSize);
            let loudTicks = 0;

            bargeTimerRef.current = window.setInterval(() => {
              if (!activeRef.current || sessionGenRef.current !== expectedGen) {
                stopBargeInMonitor();
                return;
              }
              analyser.getByteTimeDomainData(samples);
              let sumSq = 0;
              for (let i = 0; i < samples.length; i++) {
                const v = (samples[i] - 128) / 128;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / samples.length);
              // Conservative threshold (~0.065) sustained for 4 ticks (~320 ms) avoids iPhone speaker echo.
              if (rms > 0.065) {
                loudTicks += 1;
                if (loudTicks >= 4) {
                  stopBargeInMonitor();
                  stopSpeaking();
                  startListeningRef.current();
                }
              } else {
                loudTicks = Math.max(0, loudTicks - 1);
              }
            }, 80);
          } catch {
            stopBargeInMonitor();
          }
        })();
      }, 420);
    },
    [stopBargeInMonitor, stopSpeaking]
  );

  const handleFinal = useCallback(
    async (text: string) => {
      if (!activeRef.current) return;
      const myGen = sessionGenRef.current;
      clearRelistenTimer();
      stopBargeInMonitor();

      const clean = text.trim();
      if (!clean) {
        if (autoLoopRef.current) {
          scheduleRelisten(240, myGen);
        } else {
          setPhase('idle');
        }
        return;
      }

      setUserTranscript(clean);
      setPhase('thinking');
      setErrorText(null);

      try {
        const reply = await onSendTurn(clean);
        if (!activeRef.current || sessionGenRef.current !== myGen) return;

        if (reply && reply.trim()) {
          const spokenReply = reply.trim();
          setAssistantLine(spokenReply);

          if (ttsSupported) {
            setPhase('speaking');
            const started = speak(spokenReply, undefined, () => {
              if (!activeRef.current || sessionGenRef.current !== myGen) return;
              stopBargeInMonitor();
              if (autoLoopRef.current) {
                scheduleRelisten(240, myGen);
              } else {
                setPhase('idle');
              }
            });

            if (started) {
              // Start hands-free interruption monitor only while Leonie speaks (never overlaps STT!).
              startBargeInMonitor(myGen);
            } else if (autoLoopRef.current) {
              scheduleRelisten(320, myGen);
            } else {
              setPhase('idle');
            }
          } else if (autoLoopRef.current) {
            scheduleRelisten(420, myGen);
          } else {
            setPhase('idle');
          }
        } else if (autoLoopRef.current) {
          scheduleRelisten(320, myGen);
        } else {
          setPhase('idle');
        }
      } catch (err) {
        if (!activeRef.current || sessionGenRef.current !== myGen) return;
        stopBargeInMonitor();
        setErrorText(err instanceof Error ? err.message : 'Verbindungsfehler im Sprachmodus.');
        setPhase('error');
      }
    },
    [
      clearRelistenTimer,
      stopBargeInMonitor,
      scheduleRelisten,
      onSendTurn,
      ttsSupported,
      speak,
      startBargeInMonitor,
    ]
  );

  const recognition = useSpeechRecognition({
    mode: sttMode,
    isOnline,
    autoStopOnSilence: true,
    silenceMs: 1350,
    onSilenceTimeout: () => {
      // Quietly re-listen without flashing an error in continuous conversation mode.
      if (!activeRef.current || !autoLoopRef.current) return;
      scheduleRelisten(180, sessionGenRef.current);
    },
    onFinalTranscript: handleFinal,
    onInterimTranscript: (txt) => {
      setUserTranscript(txt);
    },
    onError: (msg) => {
      if (!activeRef.current) return;
      // Treat harmless "no-speech" / brief-silence notices softly inside continuous mode.
      if (autoLoopRef.current && /nichts verstanden|nichts verständliches/i.test(msg)) {
        setErrorText(null);
        scheduleRelisten(300, sessionGenRef.current);
        return;
      }
      setErrorText(msg);
      setPhase('error');
    },
  });

  const startListeningRef = useRef<() => void>(() => {});
  startListeningRef.current = () => {
    if (!activeRef.current) return;
    clearRelistenTimer();
    stopBargeInMonitor();
    stopSpeaking();
    setErrorText(null);
    const ok = recognition.start();
    if (ok) {
      setPhase('listening');
    } else {
      setPhase('idle');
    }
  };

  useEffect(() => {
    if (!open) {
      sessionGenRef.current += 1;
      activeRef.current = false;
      clearRelistenTimer();
      stopBargeInMonitor();
      recognition.abort();
      stopSpeaking();
      setPhase('idle');
      return;
    }

    sessionGenRef.current += 1;
    const myGen = sessionGenRef.current;
    activeRef.current = true;
    autoLoopRef.current = true;
    unlockAudio();
    setUserTranscript('');
    setAssistantLine('');
    setErrorText(null);

    if (recognition.supported) {
      stopBargeInMonitor();
      const ok = recognition.start();
      setPhase(ok ? 'listening' : 'idle');
    } else {
      setErrorText(
        'Dieser Browser unterstützt keine direkte Spracherkennung. Auf dem iPhone öffne Leonie in Safari, aktiviere die Diktierfunktion und erlaube das Mikrofon.'
      );
      setPhase('error');
    }

    return () => {
      if (sessionGenRef.current === myGen) {
        sessionGenRef.current += 1;
      }
      activeRef.current = false;
      clearRelistenTimer();
      stopBargeInMonitor();
      recognition.abort();
      stopSpeaking();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep barge-in monitor strictly aligned with hands-free toggle while speaking
  useEffect(() => {
    if (!open || !activeRef.current) return;
    if (phase === 'speaking' && handsFreeBargeIn) {
      startBargeInMonitor(sessionGenRef.current);
    } else {
      stopBargeInMonitor();
    }
  }, [handsFreeBargeIn, phase, open, startBargeInMonitor, stopBargeInMonitor]);

  if (!open) return null;

  const handleInterruptAndTalk = () => {
    sessionGenRef.current += 1;
    unlockAudio();
    clearRelistenTimer();
    stopBargeInMonitor();
    stopSpeaking();

    if (recognition.isListening) {
      // Graceful stop: finalize and send current sentence immediately.
      recognition.stop();
      setPhase('thinking');
    } else {
      startListeningRef.current();
    }
  };

  const handleStopSpeech = () => {
    sessionGenRef.current += 1;
    clearRelistenTimer();
    stopBargeInMonitor();
    stopSpeaking();
    if (autoLoopRef.current) {
      scheduleRelisten(200, sessionGenRef.current);
    } else {
      setPhase('idle');
    }
  };

  const handleExit = () => {
    sessionGenRef.current += 1;
    autoLoopRef.current = false;
    activeRef.current = false;
    clearRelistenTimer();
    stopBargeInMonitor();
    recognition.abort();
    stopSpeaking();
    onClose();
  };

  const isCurrentlySpeaking = phase === 'speaking' || isSpeaking;
  const ringScale =
    phase === 'listening'
      ? 1 + Math.min(0.24, recognition.audioLevel * 0.24)
      : isCurrentlySpeaking
        ? 1.04
        : 0.96;

  const stateTitle = recognition.isTranscribing
    ? 'Verstehe dich …'
    : isLoadingAudio
      ? 'Antwort wird vorbereitet …'
      : phase === 'listening'
        ? recognition.activeEngine === 'server'
          ? `Ich höre zu · ${formatRecTime(recognition.recordingSeconds)}`
          : 'Ich höre zu …'
        : phase === 'thinking'
          ? 'Moment …'
          : isCurrentlySpeaking
            ? 'Leonie spricht …'
            : phase === 'error'
              ? 'Kurzes Problem'
              : 'Bereit zum Sprechen';

  const voiceEcgState =
    phase === 'thinking' || recognition.isTranscribing || isLoadingAudio
      ? 'thinking'
      : phase === 'listening' || isCurrentlySpeaking
        ? 'speaking'
        : 'idle';

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-[#050507]/98 backdrop-blur-xl safe-top safe-bottom"
      role="dialog"
      aria-modal="true"
      aria-label="Live-Sprachmodus"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <div className="text-[13px] text-[#EDE9E4] font-medium truncate">
            Live-Sprachmodus
          </div>
          <div className="text-[11.5px] text-[#7D8390] truncate">
            {activeVoiceLabel} · automatische Pause-Erkennung
          </div>
        </div>
        <button
          type="button"
          onClick={handleExit}
          aria-label="Sprachmodus beenden"
          className="min-h-[44px] min-w-[44px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] inline-flex items-center justify-center text-[#F2EFEA] transition-colors cursor-pointer shrink-0"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Center stage */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 text-center">
        <button
          type="button"
          onClick={handleInterruptAndTalk}
          aria-label="Tippen zum Sprechen oder Unterbrechen"
          className="relative flex items-center justify-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C52D39] rounded-[34px]"
        >
          <div
            style={{ transform: `scale(${ringScale})` }}
            className={`absolute inset-[-20px] rounded-[34px] border transition-all duration-150 ${
              phase === 'listening'
                ? 'border-[#C52D39]/65 shadow-[0_0_44px_rgba(168,32,43,0.28)]'
                : phase === 'thinking' || isCurrentlySpeaking
                  ? 'border-[#B92531]/45 shadow-[0_0_32px_rgba(168,32,43,0.18)]'
                  : 'border-white/[0.08]'
            }`}
          />
          <LeonieAvatar
            size="xl"
            state={voiceEcgState}
            active={phase === 'listening' || phase === 'thinking' || isCurrentlySpeaking}
            loading={phase === 'thinking'}
          />
        </button>

        <h2 className="mt-9 font-display text-[24px] font-semibold tracking-tight text-[#F2EFEA]">
          {stateTitle}
        </h2>

        <p className="mt-2 max-w-md text-[14px] text-[#989DA8] leading-[1.5]">
          {recognition.isTranscribing
            ? 'Kurzer Moment — danach antwortet Leonie direkt per Sprache.'
            : isLoadingAudio
              ? 'Die deutsche Stimme startet gleich.'
              : isCurrentlySpeaking
                ? handsFreeBargeIn
                  ? 'Sprich einfach los oder tippe auf das Symbol, um zu unterbrechen.'
                  : 'Tippe auf das Symbol oder „Unterbrechen“, um direkt weiterzusprechen.'
                : phase === 'listening'
                  ? 'Sprich ganz normal auf Deutsch. Nach einer kurzen Pause antwortet Leonie von selbst.'
                  : 'Tippe auf „Weiter“, um das Gespräch fortzusetzen.'}
        </p>

        {/* Transcript display */}
        <div className="mt-7 w-full max-w-lg space-y-3 text-left">
          {userTranscript && (
            <div className="rounded-xl border border-white/[0.07] bg-[#0D0F14] px-4 py-3 text-[14.5px] text-[#C8CCD4]">
              <div className="text-[11px] text-[#787F8C] mb-0.5">Du</div>
              <p className="leading-[1.5]">{userTranscript}</p>
            </div>
          )}

          {assistantLine && (
            <div className="rounded-xl border border-[#B92531]/25 bg-[#A8202B]/[0.08] px-4 py-3 text-[14.5px] text-[#F2EFEA]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#E58E96] mb-0.5">
                <Volume2 className="h-3 w-3" />
                Leonie
              </div>
              <p className="leading-[1.5]">{assistantLine}</p>
            </div>
          )}

          {errorText && (
            <div className="rounded-xl border border-[#D96B6B]/25 bg-[#D96B6B]/10 px-4 py-3 text-[13.5px] text-[#F2B5B5]">
              {errorText}
            </div>
          )}
        </div>
      </div>

      {/* Bottom controls */}
      <div className="flex flex-col items-center gap-3 px-6 pb-6 pt-2">
        <div className="flex items-center justify-center gap-3">
          {isCurrentlySpeaking && (
            <button
              type="button"
              onClick={handleStopSpeech}
              className="min-h-[52px] rounded-full border border-white/[0.12] bg-[#12151D] px-5 inline-flex items-center gap-2 text-[14px] font-medium text-[#F2EFEA] hover:bg-[#1B1F2A] transition-colors cursor-pointer"
            >
              <Square className="h-4 w-4 fill-current" />
              Unterbrechen
            </button>
          )}

          <button
            type="button"
            onClick={handleInterruptAndTalk}
            disabled={recognition.isTranscribing}
            className={`min-h-[56px] min-w-[56px] px-6 rounded-full inline-flex items-center gap-2 text-[15px] font-medium transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
              recognition.isListening
                ? 'bg-[#B91C1C] text-[#FAF6F6] hover:bg-[#991B1B]'
                : 'bg-[#A8202B] text-[#FAF6F6] hover:bg-[#C02835]'
            }`}
          >
            {recognition.isTranscribing ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                Erkennen …
              </>
            ) : recognition.isListening ? (
              <>
                <MicOff className="h-5 w-5" />
                Sofort senden
              </>
            ) : (
              <>
                <Mic className="h-5 w-5" />
                Weiter
              </>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setHandsFreeBargeIn((v) => !v)}
          className="text-[12px] text-[#7E8592] hover:text-[#D2CEC8] transition-colors cursor-pointer"
        >
          Unterbrechen per Stimme: {handsFreeBargeIn ? 'An (mit Echo-Filter)' : 'Aus (nur Tippen)'}
        </button>
      </div>
    </div>
  );
}
