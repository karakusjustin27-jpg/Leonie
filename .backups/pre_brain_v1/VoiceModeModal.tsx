import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, Square, X, Volume2 } from 'lucide-react';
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
  const activeRef = useRef(false);
  const autoLoopRef = useRef(true);

  const handleFinal = useCallback(
    async (text: string) => {
      if (!activeRef.current) return;
      const clean = text.trim();
      if (!clean) {
        if (autoLoopRef.current) {
          setPhase('listening');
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
        if (!activeRef.current) return;
        if (reply && reply.trim()) {
          setAssistantLine(reply.trim());
          if (ttsSupported) {
            setPhase('speaking');
            const started = speak(reply.trim(), undefined, () => {
              if (!activeRef.current) return;
              if (autoLoopRef.current) {
                window.setTimeout(() => {
                  if (activeRef.current) startListeningRef.current();
                }, 260);
              } else {
                setPhase('idle');
              }
            });
            if (!started) {
              setPhase('idle');
            }
          } else {
            setPhase('idle');
          }
        } else {
          setPhase('idle');
        }
      } catch (err) {
        if (!activeRef.current) return;
        setErrorText(err instanceof Error ? err.message : 'Verbindungsfehler im Sprachmodus.');
        setPhase('error');
      }
    },
    [onSendTurn, speak, ttsSupported]
  );

  const recognition = useSpeechRecognition({
    mode: sttMode,
    isOnline,
    onFinalTranscript: handleFinal,
    onInterimTranscript: (txt) => {
      setUserTranscript(txt);
    },
    onError: (msg) => {
      if (!activeRef.current) return;
      setErrorText(msg);
      setPhase('error');
    },
  });

  const startListeningRef = useRef<() => void>(() => {});
  startListeningRef.current = () => {
    setErrorText(null);
    stopSpeaking();
    const ok = recognition.start();
    if (ok) {
      setPhase('listening');
    } else {
      setPhase('error');
    }
  };

  useEffect(() => {
    if (!open) {
      activeRef.current = false;
      recognition.abort();
      stopSpeaking();
      setPhase('idle');
      return;
    }

    activeRef.current = true;
    autoLoopRef.current = true;
    unlockAudio();
    setUserTranscript('');
    setAssistantLine('');
    setErrorText(null);

    if (recognition.supported) {
      // Try starting immediately; if Safari requires a direct tap on the Speak button,
      // stay calmly in 'idle' so the user can tap once instead of seeing an error flash.
      const ok = recognition.start();
      setPhase(ok ? 'listening' : 'idle');
      return () => {
        activeRef.current = false;
        recognition.abort();
        stopSpeaking();
      };
    } else {
      setErrorText(
        'Dieser Browser unterstützt keine direkte Spracherkennung. Auf dem iPhone öffne Leonie in Safari, aktiviere die Diktierfunktion und erlaube das Mikrofon.'
      );
      setPhase('error');
    }

    return () => {
      activeRef.current = false;
      recognition.abort();
      stopSpeaking();
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const handleInterruptAndTalk = () => {
    unlockAudio();
    stopSpeaking();
    if (recognition.isListening) {
      // Graceful stop so the captured German sentence is finalized and sent!
      recognition.stop();
      setPhase('thinking');
    } else {
      startListeningRef.current();
    }
  };

  const handleStopSpeech = () => {
    stopSpeaking();
    setPhase('idle');
  };

  const handleExit = () => {
    autoLoopRef.current = false;
    activeRef.current = false;
    recognition.abort();
    stopSpeaking();
    onClose();
  };

  const stateTitle = recognition.isTranscribing
    ? 'Sprache wird erkannt …'
    : isLoadingAudio
      ? 'Audio wird geladen …'
      : phase === 'listening'
        ? recognition.activeEngine === 'server'
          ? `Aufnahme ${formatRecTime(recognition.recordingSeconds)}`
          : 'Ich höre zu …'
        : phase === 'thinking'
          ? 'Leonie überlegt kurz …'
          : phase === 'speaking' || isSpeaking
            ? 'Leonie spricht …'
            : phase === 'error'
              ? 'Kurzes Problem'
              : 'Bereit zum Sprechen';

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-[#08090B]/98 backdrop-blur-xl safe-top safe-bottom"
      role="dialog"
      aria-modal="true"
      aria-label="Sprachmodus"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between px-5 py-4">
        <div className="text-[13px] text-[#8E95A2] truncate">
          Sprachmodus · {activeVoiceLabel}
        </div>
        <button
          type="button"
          onClick={handleExit}
          aria-label="Sprachmodus schließen"
          className="min-h-[44px] min-w-[44px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] inline-flex items-center justify-center text-[#F0ECE6] transition-colors cursor-pointer"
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
          className="relative flex items-center justify-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D48A6A] rounded-full"
        >
          <div
            className={`absolute inset-[-20px] rounded-full border transition-all duration-300 ${
              phase === 'listening'
                ? 'border-[#D48A6A]/55 scale-105'
                : phase === 'speaking' || isSpeaking
                  ? 'border-[#E6B8A3]/45 scale-100'
                  : 'border-white/[0.08] scale-95'
            }`}
          />
          <LeonieAvatar
            size="lg"
            active={phase === 'listening' || phase === 'speaking' || phase === 'thinking' || isSpeaking}
          />
        </button>

        <h2 className="mt-9 font-display text-[24px] font-semibold tracking-tight text-[#F0ECE6]">
          {stateTitle}
        </h2>

        <p className="mt-2 max-w-md text-[14px] text-[#8E95A2]">
          {recognition.isTranscribing
            ? 'Deine Aufnahme wird kurz in Text umgewandelt.'
            : isLoadingAudio
              ? 'Die deutsche Sprachausgabe wird vorbereitet.'
              : phase === 'speaking' || isSpeaking
                ? 'Tippe auf den Kreis oder Stopp, um Leonie jederzeit zu unterbrechen.'
                : phase === 'listening'
                  ? recognition.activeEngine === 'server'
                    ? 'Sprich ganz normal auf Deutsch. Tippe anschließend auf Stoppen, damit Leonie antwortet.'
                    : 'Sprich ganz normal auf Deutsch. Wenn du kurz pausierst, antwortet Leonie.'
                  : 'Tippe auf das Mikrofon, um weiterzusprechen.'}
        </p>

        {/* Transcript display */}
        <div className="mt-8 w-full max-w-lg space-y-3 text-left">
          {userTranscript && (
            <div className="rounded-xl border border-white/[0.07] bg-[#14171D] px-4 py-3 text-[14.5px] text-[#C8CCD4]">
              <div className="text-[11px] text-[#787F8C] mb-0.5">Du</div>
              <p className="leading-[1.5]">{userTranscript}</p>
            </div>
          )}

          {assistantLine && (
            <div className="rounded-xl border border-[#D48A6A]/20 bg-[#D48A6A]/[0.07] px-4 py-3 text-[14.5px] text-[#F0ECE6]">
              <div className="flex items-center gap-1.5 text-[11px] text-[#D4A089] mb-0.5">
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
      <div className="flex items-center justify-center gap-4 px-6 pb-6 pt-3">
        {(phase === 'speaking' || isSpeaking) && (
          <button
            type="button"
            onClick={handleStopSpeech}
            className="min-h-[52px] rounded-full border border-white/[0.12] bg-[#1B1F27] px-5 inline-flex items-center gap-2 text-[14px] font-medium text-[#F0ECE6] hover:bg-[#252A34] transition-colors cursor-pointer"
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
              ? 'bg-[#D96B6B] text-[#0A0B0D] hover:bg-[#E17D7D]'
              : 'bg-[#D48A6A] text-[#0A0B0D] hover:bg-[#DE997B]'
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
              Stoppen
            </>
          ) : (
            <>
              <Mic className="h-5 w-5" />
              Sprechen
            </>
          )}
        </button>
      </div>
    </div>
  );
}
