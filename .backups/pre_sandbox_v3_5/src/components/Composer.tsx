import { useEffect, useRef, type KeyboardEvent } from 'react';
import {
  ArrowUp,
  Globe,
  Loader2,
  Mic,
  MicOff,
  Square,
  AudioLines,
} from 'lucide-react';

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStopStream: () => void;
  isStreaming: boolean;
  streamStatus: string | null;
  isListening: boolean;
  isTranscribing?: boolean;
  recordingSeconds?: number;
  activeEngine?: 'device' | 'server' | null;
  interimText: string;
  sttSupported: boolean;
  onToggleMic: () => void;
  onOpenVoiceMode: () => void;
  webSearchMode: 'auto' | 'on' | 'off';
  onCycleWebSearch: () => void;
  keyboardOpen: boolean;
  isOnline: boolean;
  hasLocalModel: boolean;
  micError: string | null;
  onClearMicError: () => void;
  onFocusInput?: () => void;
}

function formatRecTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export function Composer({
  value,
  onChange,
  onSend,
  onStopStream,
  isStreaming,
  streamStatus,
  isListening,
  isTranscribing = false,
  recordingSeconds = 0,
  activeEngine = null,
  interimText,
  sttSupported,
  onToggleMic,
  onOpenVoiceMode,
  webSearchMode,
  onCycleWebSearch,
  keyboardOpen,
  isOnline,
  hasLocalModel,
  micError,
  onClearMicError,
  onFocusInput,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow textarea smoothly within a bounded max height so the chat doesn't jump.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(Math.max(el.scrollHeight, 44), 132);
    el.style.height = `${next}px`;
  }, [value, interimText]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isStreaming && value.trim()) {
        onSend();
      }
    }
  };

  const displayPlaceholder = isListening
    ? interimText || 'Ich höre zu …'
    : !isOnline
      ? hasLocalModel
        ? 'Offline · Lokal-KI bereit …'
        : 'Offline · Nachricht oder Uhrzeit/Erinnerung …'
      : 'Schreib Leonie …';

  const webLabel =
    webSearchMode === 'on' ? 'Web an' : webSearchMode === 'off' ? 'Web aus' : 'Auto';

  const canSend = value.trim().length > 0;

  return (
    <div
      className={`flex-none border-t border-white/[0.07] bg-[#0D0F13]/95 backdrop-blur-md px-3 pt-2.5 sm:px-5 ${
        keyboardOpen ? 'pb-2.5' : 'safe-bottom'
      }`}
    >
      <div className="mx-auto max-w-3xl">
        {/* Compact German status, live dictation, or mic error row */}
        {isStreaming && streamStatus && (
          <div className="mb-1.5 flex items-center justify-between px-1 text-[12px] text-[#9A9FA9]">
            <span className="truncate">{streamStatus}</span>
          </div>
        )}

        {isListening && (
          <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border border-[#D48A6A]/25 bg-[#D48A6A]/10 px-3 py-1.5 text-[12.5px] text-[#F0C6B3]">
            <span className="truncate">
              {activeEngine === 'server'
                ? `Aufnahme ${formatRecTime(recordingSeconds)} · Tippe zum Stoppen & Erkennen`
                : interimText
                  ? `Erkannt: „${interimText}“`
                  : 'Ich höre zu … Sprich einfach auf Deutsch.'}
            </span>
          </div>
        )}

        {isTranscribing && (
          <div className="mb-1.5 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#161920] px-3 py-1.5 text-[12.5px] text-[#C8CCD4]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D48A6A] shrink-0" />
            <span className="truncate">Sprachaufnahme wird erkannt …</span>
          </div>
        )}

        {micError && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-[#D69E4E]/25 bg-[#D69E4E]/10 px-3 py-2 text-[12.5px] text-[#F0C886]">
            <span>{micError}</span>
            <button
              type="button"
              onClick={onClearMicError}
              className="text-[#F0C886] hover:text-white underline shrink-0 whitespace-nowrap cursor-pointer"
            >
              OK
            </button>
          </div>
        )}

        {/* Composer shell */}
        <div className="flex items-end gap-1.5 rounded-2xl border border-white/[0.1] bg-[#161920] p-1.5 focus-within:border-[#D48A6A]/55 transition-colors">
          <button
            type="button"
            onClick={onCycleWebSearch}
            title={`Websuche: ${webLabel} (tippen zum Wechseln)`}
            aria-label={`Websuche umschalten, aktuell ${webLabel}`}
            className={`min-h-[44px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              webSearchMode === 'on'
                ? 'bg-[#D48A6A]/18 text-[#EBB096]'
                : webSearchMode === 'off'
                  ? 'text-[#5C626E] hover:bg-white/[0.05]'
                  : 'text-[#8E95A2] hover:bg-white/[0.05] hover:text-[#EAE6E0]'
            }`}
          >
            <Globe className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">{webLabel}</span>
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={onFocusInput}
            placeholder={displayPlaceholder}
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
            className="flex-1 min-w-0 resize-none bg-transparent py-2.5 px-1.5 text-[16px] leading-[1.4] text-[#F0ECE6] placeholder:text-[#6C727E] focus:outline-none max-h-[132px]"
          />

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleMic}
              disabled={isTranscribing}
              aria-label={
                isTranscribing
                  ? 'Sprachaufnahme wird erkannt'
                  : isListening
                    ? 'Aufnahme stoppen'
                    : 'Per Mikrofon diktieren'
              }
              title={
                isTranscribing
                  ? 'Sprachaufnahme wird erkannt …'
                  : sttSupported
                    ? isListening
                      ? 'Aufnahme stoppen'
                      : 'Diktieren (de-DE)'
                    : 'Spracherkennung in diesem Browser nicht verfügbar'
              }
              className={`min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                isListening
                  ? 'bg-[#D96B6B]/22 text-[#F59B9B]'
                  : isTranscribing
                    ? 'bg-[#D48A6A]/15 text-[#EBB096]'
                    : sttSupported
                      ? 'text-[#9A9FA9] hover:bg-white/[0.06] hover:text-[#F0ECE6]'
                      : 'text-[#525761] hover:bg-white/[0.04]'
              }`}
            >
              {isTranscribing ? (
                <Loader2 className="h-[19px] w-[19px] animate-spin" />
              ) : isListening ? (
                <MicOff className="h-[19px] w-[19px]" />
              ) : (
                <Mic className="h-[19px] w-[19px]" />
              )}
            </button>

            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStream}
                aria-label="Antwort stoppen"
                title="Antwort stoppen"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#2B303A] text-[#F0ECE6] hover:bg-[#383E4A] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            ) : canSend ? (
              <button
                type="button"
                onClick={onSend}
                aria-label="Nachricht senden"
                title="Senden"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#D48A6A] text-[#0A0B0D] hover:bg-[#DE997B] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <ArrowUp className="h-5 w-5 stroke-[2.2]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenVoiceMode}
                aria-label="Sprachmodus öffnen"
                title="Sprachmodus"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#D48A6A]/18 text-[#EBB096] hover:bg-[#D48A6A]/28 inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <AudioLines className="h-[19px] w-[19px]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
