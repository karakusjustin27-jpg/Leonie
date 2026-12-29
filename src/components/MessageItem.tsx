import { useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  RotateCcw,
  Square,
  Volume2,
  AlertCircle,
} from 'lucide-react';
import type { ChatMessage } from '../types/leonie';
import { formatTimeDe } from '../utils/storage';
import { LeonieAvatar } from './LeonieAvatar';

interface MessageItemProps {
  message: ChatMessage;
  isSpeakingThis: boolean;
  isLoadingAudioThis?: boolean;
  ttsSupported: boolean;
  onToggleSpeak: (message: ChatMessage) => void;
  onRetry?: () => void;
}

// Safe inline markdown rendering (bold, italic, inline code, links) without dangerouslySetInnerHTML.
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-[#F6F2EC]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={key++} className="italic text-[#E4DFD8]">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[13px] text-[#F2A7AF]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (m) {
        parts.push(
          <a
            key={key++}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-[#B92531]/55 underline-offset-2 text-[#EEA5AC] hover:text-[#F6C8CD]"
          >
            {m[1]}
          </a>
        );
      } else {
        parts.push(token);
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function renderFormattedContent(content: string): ReactNode {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let key = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key++} className="my-1.5 space-y-1 pl-4 list-disc marker:text-[#B92531]/75">
        {listItems.map((item, idx) => (
          <li key={idx} className="leading-[1.6]">
            {renderInline(item)}
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^[-•*]\s+/.test(trimmed)) {
      listItems.push(trimmed.replace(/^[-•*]\s+/, ''));
      continue;
    }
    flushList();
    if (!trimmed) {
      blocks.push(<div key={key++} className="h-2" />);
    } else {
      blocks.push(
        <p key={key++} className="leading-[1.62] whitespace-pre-wrap break-words">
          {renderInline(rawLine)}
        </p>
      );
    }
  }
  flushList();

  return blocks;
}

export function MessageItem({
  message,
  isSpeakingThis,
  isLoadingAudioThis = false,
  ttsSupported,
  onToggleSpeak,
  onRetry,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const safeContent =
    typeof message.content === 'string'
      ? message.content
      : String(message.content ?? '');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(safeContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard nicht erlaubt
    }
  };

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] sm:max-w-[72%]">
          <div className="rounded-2xl rounded-br-md bg-[#13161E] px-4 py-2.5 text-[15px] leading-[1.58] text-[#F2EFEA] border border-white/[0.07] whitespace-pre-wrap break-words shadow-[0_4px_18px_rgba(0,0,0,0.3)]">
            {safeContent}
          </div>
          <div className="mt-1 flex justify-end text-[11px] text-[#686E7A] tabular-nums pr-1">
            {formatTimeDe(message.createdAt)}
          </div>
        </div>
      </div>
    );
  }

  const originLabel =
    message.origin === 'local-llm'
      ? 'Lokal-KI'
      : message.origin === 'offline-tool'
        ? 'Lokal'
        : message.usedWebSearch
          ? 'Mit Websuche'
          : null;

  const avatarState = message.isStreaming
    ? safeContent
      ? 'speaking'
      : 'thinking'
    : isSpeakingThis
      ? 'speaking'
      : 'idle';

  return (
    <div className="flex items-start gap-3">
      <div className="pt-0.5">
        <LeonieAvatar
          size="sm"
          state={avatarState}
          active={Boolean(message.isStreaming || isSpeakingThis)}
          loading={Boolean(message.isStreaming && !safeContent)}
        />
      </div>

      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 text-[12px] text-[#8E95A2]">
          <span className="font-medium text-[#D8D3CC]">Leonie</span>
          {originLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span>{originLabel}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="tabular-nums text-[#6C727E]">
            {formatTimeDe(message.createdAt)}
          </span>
        </div>

        {message.error ? (
          <div className="rounded-xl border border-[#D96B6B]/25 bg-[#D96B6B]/10 px-3.5 py-2.5 text-[14px] text-[#F2B5B5]">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="leading-[1.5]">{safeContent}</p>
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#F6D0D0] hover:text-white underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Nochmal versuchen
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-[15.5px] text-[#EBE7E1] tracking-[0.005em]">
            {safeContent ? (
              <>
                {renderFormattedContent(safeContent)}
                {message.isStreaming && (
                  <span
                    className="inline-block ml-1 h-4 w-[2px] align-middle bg-[#D93848] animate-caret"
                    aria-hidden="true"
                  />
                )}
              </>
            ) : message.isStreaming ? (
              <span className="inline-flex items-center gap-2 text-[14px] text-[#8E95A2]">
                <span className="inline-block h-3.5 w-[2px] bg-[#D93848] animate-caret" />
                Antwort kommt …
              </span>
            ) : null}
          </div>
        )}

        {/* Verified web search citations */}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1.5 text-[12px] text-[#989DA8]">
            <span className="text-[#686E7A]">Quellen:</span>
            {message.sources.map((src, idx) => {
              const isSafeHttpUrl = typeof src.url === 'string' && /^https?:\/\//i.test(src.url.trim());
              let host = src.title || src.url;
              if (!src.title && isSafeHttpUrl) {
                try {
                  host = new URL(src.url).hostname.replace(/^www\./, '');
                } catch {
                  host = src.url;
                }
              }
              if (!isSafeHttpUrl) {
                return (
                  <span
                    key={`${src.url}-${idx}`}
                    className="inline-flex items-center gap-1 text-[#989DA8] truncate max-w-[220px]"
                  >
                    <span className="truncate">{host}</span>
                  </span>
                );
              }
              return (
                <a
                  key={`${src.url}-${idx}`}
                  href={src.url.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#EEA5AC] hover:text-[#F6C8CD] transition-colors truncate max-w-[220px]"
                >
                  <span className="truncate">{host}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              );
            })}
          </div>
        )}

        {/* Quiet action row on completed assistant messages */}
        {!message.isStreaming && !message.error && safeContent && (
          <div className="mt-1.5 flex items-center gap-1 -ml-1.5">
            <button
              type="button"
              onClick={() => onToggleSpeak(message)}
              disabled={!ttsSupported}
              aria-label={
                isLoadingAudioThis
                  ? 'Audio wird geladen, tippen zum Abbrechen'
                  : isSpeakingThis
                    ? 'Vorlesen stoppen'
                    : 'Antwort vorlesen'
              }
              title={
                ttsSupported
                  ? isLoadingAudioThis
                    ? 'Audio wird geladen …'
                    : isSpeakingThis
                      ? 'Vorlesen stoppen'
                      : 'Antwort vorlesen'
                  : 'Sprachausgabe nicht verfügbar'
              }
              className={`min-h-[36px] min-w-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 text-[12px] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isSpeakingThis || isLoadingAudioThis
                  ? 'bg-[#A8202B]/18 text-[#F2AEB5]'
                  : 'text-[#7F8693] hover:bg-white/[0.06] hover:text-[#E6E2DC]'
              }`}
            >
              {isLoadingAudioThis ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Lädt …</span>
                </>
              ) : isSpeakingThis ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stopp</span>
                </>
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={handleCopy}
              aria-label="Nachricht kopieren"
              title="Kopieren"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg px-2 text-[#7F8693] hover:bg-white/[0.06] hover:text-[#E6E2DC] transition-colors cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#5BB890]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
