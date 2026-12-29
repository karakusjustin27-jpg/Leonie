import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceSettings } from '../types/leonie';
import {
  cleanTextForSpeech,
  getSortedGermanVoices,
  pickBestGermanFemaleVoice,
} from '../services/voice/voiceProvider';

// Tiny valid silent mono PCM WAV used to unlock HTMLAudioElement playback inside an iOS user gesture.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

function isHighQualityGermanVoice(voice: SpeechSynthesisVoice | null): boolean {
  if (!voice) return false;
  return /enhanced|erweitert|premium|siri|neural|natural|google deutsch/i.test(
    voice.name
  );
}

// Splits longer replies into natural German chunks so Safari/Chrome never cuts off mid-sentence.
function splitIntoSpeechChunks(text: string, maxLen = 220): string[] {
  const cleaned = text.trim();
  if (cleaned.length <= maxLen) return cleaned ? [cleaned] : [];

  const sentences = cleaned.match(/[^.!?;\n]+[.!?;]?\s*/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = '';

  for (const part of sentences) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if ((current + ' ' + trimmed).trim().length <= maxLen) {
      current = current ? `${current} ${trimmed}` : trimmed;
    } else {
      if (current) chunks.push(current);
      if (trimmed.length <= maxLen) {
        current = trimmed;
      } else {
        const words = trimmed.split(/\s+/);
        let sub = '';
        for (const w of words) {
          if ((sub + ' ' + w).trim().length <= maxLen) {
            sub = sub ? `${sub} ${w}` : w;
          } else {
            if (sub) chunks.push(sub);
            sub = w;
          }
        }
        current = sub;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function useSpeechSynthesis(settings: VoiceSettings, isOnline = true) {
  const deviceSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  // Either free device TTS OR server HD German TTS when online
  const supported = deviceSupported || isOnline;

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionIdRef = useRef(0);
  const delayTimerRef = useRef<number | null>(null);
  const startWatchdogRef = useRef<number | null>(null);
  const onEndCallbackRef = useRef<(() => void) | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioAbortRef = useRef<AbortController | null>(null);
  const audioUnlockedRef = useRef(false);

  useEffect(() => {
    if (!deviceSupported) return;

    const loadVoices = () => {
      try {
        const all = window.speechSynthesis.getVoices();
        if (all.length > 0) {
          setVoices(all);
        }
      } catch {
        // ignore
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    const t1 = window.setTimeout(loadVoices, 350);
    const t2 = window.setTimeout(loadVoices, 1200);

    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [deviceSupported]);

  const germanVoices = useMemo(() => getSortedGermanVoices(voices), [voices]);
  const activeVoice = useMemo(
    () => pickBestGermanFemaleVoice(voices, settings.voiceURI),
    [voices, settings.voiceURI]
  );

  const clearTimers = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (startWatchdogRef.current !== null) {
      window.clearTimeout(startWatchdogRef.current);
      startWatchdogRef.current = null;
    }
  }, []);

  const stopAudioElement = useCallback(() => {
    if (audioAbortRef.current) {
      audioAbortRef.current.abort();
      audioAbortRef.current = null;
    }
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.removeAttribute('src');
      } catch {
        // ignore
      }
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }, []);

  const getOrCreateAudioEl = useCallback(() => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = 'auto';
      el.muted = false;
      el.setAttribute('playsinline', 'true');
      el.setAttribute('webkit-playsinline', 'true');
      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  // Gentle audio resume + silent WAV unlock for iOS Safari & installed Home Screen PWA.
  const unlock = useCallback(() => {
    if (deviceSupported) {
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        const all = window.speechSynthesis.getVoices();
        if (all.length > 0) setVoices(all);
      } catch {
        // ignore
      }
    }
    if (typeof Audio !== 'undefined') {
      const el = getOrCreateAudioEl();
      if (!audioUnlockedRef.current && el.paused && !el.currentSrc) {
        try {
          el.src = SILENT_WAV_DATA_URI;
          el.muted = false;
          const p = el.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              audioUnlockedRef.current = true;
              el.pause();
              el.currentTime = 0;
            }).catch(() => {
              // Ignorieren, wird beim nächsten direkten Tippen erneut versucht
            });
          } else {
            audioUnlockedRef.current = true;
          }
        } catch {
          // ignore
        }
      }
    }
  }, [deviceSupported, getOrCreateAudioEl]);

  const stop = useCallback(() => {
    sessionIdRef.current += 1;
    clearTimers();
    onEndCallbackRef.current = null;
    stopAudioElement();
    if (deviceSupported) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // ignore
      }
    }
    setIsSpeaking(false);
    setIsLoadingAudio(false);
    setSpeakingMessageId(null);
  }, [deviceSupported, clearTimers, stopAudioElement]);

  // Plays real German female WAV audio from /api/tts (works even when Safari lacks German voices!)
  const playServerTTS = useCallback(
    async (
      cleaned: string,
      mySession: number,
      messageId: string | undefined,
      finish: (errMsg?: string) => void
    ) => {
      if (!isOnline) {
        finish('Offline ist keine deutsche Gerätestimme verfügbar. Bitte lade in iOS eine deutsche Stimme herunter.');
        return;
      }

      setIsLoadingAudio(true);
      setSpeakingMessageId(messageId ?? null);

      const controller = new AbortController();
      audioAbortRef.current = controller;

      try {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: cleaned.slice(0, 1200),
            voice: 'Kore',
          }),
          signal: controller.signal,
        });

        if (sessionIdRef.current !== mySession) return;

        if (!res.ok) {
          let errMsg = 'Online-Sprachausgabe konnte gerade nicht geladen werden.';
          try {
            const json = (await res.json()) as { error?: string };
            if (json?.error) errMsg = json.error;
          } catch {
            // behalten
          }
          throw new Error(errMsg);
        }

        const blob = await res.blob();
        if (sessionIdRef.current !== mySession) return;

        stopAudioElement();
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;

        const audio = getOrCreateAudioEl();
        audio.src = url;
        audio.volume = Math.max(0, Math.min(1, settings.volume));
        audio.playbackRate = Math.max(0.75, Math.min(1.4, settings.rate));

        audio.onended = () => {
          if (sessionIdRef.current !== mySession) return;
          stopAudioElement();
          finish();
        };
        audio.onerror = () => {
          if (sessionIdRef.current !== mySession) return;
          stopAudioElement();
          finish('Audio konnte in diesem Browser nicht abgespielt werden.');
        };

        setIsLoadingAudio(false);
        setIsSpeaking(true);
        await audio.play();
        audioUnlockedRef.current = true;
      } catch (err) {
        if (sessionIdRef.current !== mySession) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        stopAudioElement();
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          finish(
            'iOS hat die Audiowiedergabe blockiert. Tippe direkt auf das Lautsprecher-Symbol und prüfe den Stumm-Schalter an deinem iPhone.'
          );
          return;
        }
        finish(
          err instanceof Error
            ? err.message
            : 'Sprachausgabe konnte nicht gestartet werden.'
        );
      }
    },
    [isOnline, settings.volume, settings.rate, getOrCreateAudioEl, stopAudioElement]
  );

  const speak = useCallback(
    (text: string, messageId?: string, onEnd?: () => void) => {
      setError(null);
      const cleaned = cleanTextForSpeech(text);
      if (!cleaned) {
        onEnd?.();
        return false;
      }

      const mySession = ++sessionIdRef.current;
      clearTimers();
      stopAudioElement();
      onEndCallbackRef.current = onEnd ?? null;

      const finish = (errMsg?: string) => {
        if (sessionIdRef.current !== mySession) return;
        clearTimers();
        const cb = onEndCallbackRef.current;
        onEndCallbackRef.current = null;
        setIsSpeaking(false);
        setIsLoadingAudio(false);
        setSpeakingMessageId(null);
        if (errMsg) setError(errMsg);
        cb?.();
      };

      const mode = settings.ttsMode ?? 'auto';
      const freshVoices = deviceSupported ? window.speechSynthesis.getVoices() : [];
      const chosenVoice = pickBestGermanFemaleVoice(
        freshVoices.length > 0 ? freshVoices : voices,
        settings.voiceURI
      );

      // On iOS, standard bundled voices often sound robotic or clip in PWAs.
      // When mode is "auto" and online, prefer natural German Online-HD unless the user picked a specific voice
      // or already has an Enhanced/Premium/Siri German voice installed.
      const preferServerOnIOS =
        isIOSDevice() &&
        isOnline &&
        !settings.voiceURI &&
        !isHighQualityGermanVoice(chosenVoice);

      // Explicitly use server HD voice, OR auto-use it if no German device voice is installed (or only basic iOS voice)
      if (
        mode === 'server' ||
        (mode === 'auto' && isOnline && (!chosenVoice || preferServerOnIOS))
      ) {
        if (deviceSupported) {
          try {
            if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
              window.speechSynthesis.cancel();
            }
          } catch {
            // ignore
          }
        }
        void playServerTTS(cleaned, mySession, messageId, finish);
        return true;
      }

      if (!deviceSupported) {
        finish('Sprachausgabe wird von diesem Browser nicht unterstützt.');
        return false;
      }

      const chunks = splitIntoSpeechChunks(cleaned, 220);
      if (chunks.length === 0) {
        finish();
        return false;
      }

      const startSpeakingQueue = () => {
        if (sessionIdRef.current !== mySession) return;

        try {
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
          }
        } catch {
          // ignore
        }

        let index = 0;
        let startedAny = false;

        // If Safari/Chrome silently refuses to start device TTS within 1.1s, fall back to real server WAV audio!
        if (mode === 'auto' && isOnline) {
          startWatchdogRef.current = window.setTimeout(() => {
            if (sessionIdRef.current === mySession && !startedAny && !window.speechSynthesis.speaking) {
              try {
                window.speechSynthesis.cancel();
              } catch {
                // ignore
              }
              void playServerTTS(cleaned, mySession, messageId, finish);
            }
          }, 1100);
        }

        const speakNext = () => {
          if (sessionIdRef.current !== mySession) return;
          if (index >= chunks.length) {
            finish();
            return;
          }

          const utterance = new SpeechSynthesisUtterance(chunks[index++]);
          utterance.lang = chosenVoice?.lang || 'de-DE';
          if (chosenVoice) {
            utterance.voice = chosenVoice;
          }
          utterance.rate = Math.max(0.7, Math.min(1.5, settings.rate));
          utterance.pitch = Math.max(0.7, Math.min(1.4, settings.pitch));
          utterance.volume = Math.max(0, Math.min(1, settings.volume));

          utterance.onstart = () => {
            if (sessionIdRef.current !== mySession) return;
            startedAny = true;
            clearTimers();
            setIsSpeaking(true);
            setSpeakingMessageId(messageId ?? null);
          };

          utterance.onend = () => {
            if (sessionIdRef.current !== mySession) return;
            speakNext();
          };

          utterance.onerror = (ev) => {
            if (sessionIdRef.current !== mySession) return;
            const errType = (ev as SpeechSynthesisErrorEvent)?.error;
            if (errType === 'interrupted' || errType === 'canceled') {
              finish();
              return;
            }
            if (mode === 'auto' && isOnline && !startedAny) {
              clearTimers();
              void playServerTTS(cleaned, mySession, messageId, finish);
              return;
            }
            finish('Die Sprachausgabe hat auf diesem Gerät gerade nicht reagiert. Prüfe Lautstärke oder wechsle auf Online-HD.');
          };

          try {
            window.speechSynthesis.speak(utterance);
          } catch {
            if (mode === 'auto' && isOnline && !startedAny) {
              void playServerTTS(cleaned, mySession, messageId, finish);
            } else {
              finish('Sprachausgabe konnte nicht gestartet werden.');
            }
          }
        };

        setIsSpeaking(true);
        setSpeakingMessageId(messageId ?? null);
        speakNext();
      };

      const wasBusy = window.speechSynthesis.speaking || window.speechSynthesis.pending;
      if (wasBusy) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        delayTimerRef.current = window.setTimeout(startSpeakingQueue, 70);
      } else {
        startSpeakingQueue();
      }

      return true;
    },
    [
      deviceSupported,
      voices,
      settings.ttsMode,
      settings.voiceURI,
      settings.rate,
      settings.pitch,
      settings.volume,
      isOnline,
      clearTimers,
      stopAudioElement,
      playServerTTS,
    ]
  );

  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      clearTimers();
      stopAudioElement();
      if (deviceSupported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [deviceSupported, clearTimers, stopAudioElement]);

  return {
    supported,
    deviceSupported,
    voices,
    germanVoices,
    activeVoice,
    isSpeaking,
    isLoadingAudio,
    speakingMessageId,
    error,
    clearError: () => setError(null),
    unlock,
    speak,
    stop,
  };
}
