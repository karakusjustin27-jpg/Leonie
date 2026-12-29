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
      className={`flex-none border-t border-white/[0.06] bg-[#07080B]/92 backdrop-blur-xl px-3 pt-2.5 sm:px-5 ${
        keyboardOpen ? 'pb-2.5' : 'safe-bottom'
      }`}
    >
      <div className="mx-auto max-w-3xl">
        {/* Compact German status, live dictation, or mic error row */}
        {isStreaming && streamStatus && (
          <div className="mb-1.5 flex items-center justify-between px-1 text-[12px] text-[#989DA8]">
            <span className="truncate">{streamStatus}</span>
          </div>
        )}

        {isListening && (
          <div className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-[#B92531]/30 bg-[#A8202B]/12 px-3 py-1.5 text-[12.5px] text-[#F5C2C7]">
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
          <div className="mb-1.5 flex items-center gap-2 rounded-xl border border-white/[0.09] bg-[#101218] px-3 py-1.5 text-[12.5px] text-[#C8CCD4]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D93848] shrink-0" />
            <span className="truncate">Sprachaufnahme wird erkannt …</span>
          </div>
        )}

        {micError && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-xl border border-[#D69E4E]/25 bg-[#D69E4E]/10 px-3 py-2 text-[12.5px] text-[#F0C886]">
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
        <div className="flex items-end gap-1.5 rounded-2xl border border-white/[0.09] bg-[#101218] p-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.45)] focus-within:border-[#B92531]/55 focus-within:shadow-[0_0_24px_rgba(168,32,43,0.12)] transition-all duration-150">
          <button
            type="button"
            onClick={onCycleWebSearch}
            title={`Websuche: ${webLabel} (tippen zum Wechseln)`}
            aria-label={`Websuche umschalten, aktuell ${webLabel}`}
            className={`min-h-[44px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              webSearchMode === 'on'
                ? 'bg-[#A8202B]/18 text-[#F2AEB5] border border-[#B92531]/25'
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
            className="flex-1 min-w-0 resize-none bg-transparent py-2.5 px-1.5 text-[16px] leading-[1.4] text-[#F2EFEA] placeholder:text-[#686E7A] focus:outline-none max-h-[132px]"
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
                  ? 'bg-[#B92531]/25 text-[#F6B4BA]'
                  : isTranscribing
                    ? 'bg-[#A8202B]/18 text-[#F2AEB5]'
                    : sttSupported
                      ? 'text-[#989DA8] hover:bg-white/[0.06] hover:text-[#F2EFEA]'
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
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#1E222C] border border-white/[0.08] text-[#F2EFEA] hover:bg-[#282D3A] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            ) : canSend ? (
              <button
                type="button"
                onClick={onSend}
                aria-label="Nachricht senden"
                title="Senden"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#A8202B] text-[#FAF6F6] hover:bg-[#C02835] shadow-[0_4px_14px_rgba(168,32,43,0.3)] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <ArrowUp className="h-5 w-5 stroke-[2.2]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenVoiceMode}
                aria-label="Sprachmodus öffnen"
                title="Sprachmodus"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#A8202B]/16 border border-[#B92531]/25 text-[#F2AEB5] hover:bg-[#A8202B]/26 inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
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
