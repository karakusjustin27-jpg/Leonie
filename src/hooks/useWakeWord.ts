import { useEffect, useRef, useState } from 'react';
import { getSpeechRecognitionCtor } from './useSpeechRecognition';

interface WakeWordOptions {
  enabled: boolean;
  suspended: boolean; // True while voice mode, active dictation, or TTS is speaking
  onDetected: (trailingCommand: string, matchedPhrase: string) => void;
}

const WAKE_PATTERNS: Array<{ regex: RegExp; phrase: string }> = [
  { regex: /\b(?:hey|hallo|hi)\s+leoni(?:e|y)?\b[,.!?\s]*(.*)/i, phrase: 'Hey Leonie' },
  { regex: /\b(?:hey|hallo|hi)\s+leo\b[,.!?\s]*(.*)/i, phrase: 'Hey Leo' },
  { regex: /\bleoni(?:e|y)?\b[,.!?\s]*(.*)/i, phrase: 'Leonie' },
  { regex: /\bleo\b[,.!?\s]*(.*)/i, phrase: 'Leo' },
];

export function matchWakeWord(transcript: string): { phrase: string; command: string } | null {
  const clean = transcript.trim();
  if (!clean) return null;
  for (const item of WAKE_PATTERNS) {
    const m = clean.match(item.regex);
    if (m) {
      return {
        phrase: item.phrase,
        command: (m[1] ?? '').trim(),
      };
    }
  }
  return null;
}

// Foreground-only wake-word listener (only active while app tab is open & visible).
// iOS Safari prohibits background listening when the app is closed or locked.
export function useWakeWord({ enabled, suspended, onDetected }: WakeWordOptions) {
  const supported = Boolean(getSpeechRecognitionCtor());
  const [status, setStatus] = useState<'idle' | 'listening' | 'blocked' | 'unsupported'>(
    supported ? 'idle' : 'unsupported'
  );

  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    if (!supported) {
      setStatus('unsupported');
      return;
    }
    if (!enabled || suspended) {
      setStatus('idle');
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    let cancelled = false;
    let restartTimer: number | null = null;
    let currentRec: InstanceType<NonNullable<typeof Ctor>> | null = null;
    let lastTriggerAt = 0;

    const startListening = () => {
      if (cancelled || document.visibilityState !== 'visible') return;

      const rec = new Ctor();
      rec.lang = 'de-DE';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        if (!cancelled) setStatus('listening');
      };

      rec.onresult = (event) => {
        if (cancelled) return;
        let combined = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          combined += event.results[i][0]?.transcript ?? '';
        }
        const matched = matchWakeWord(combined);
        const now = Date.now();
        if (matched && now - lastTriggerAt > 2500) {
          lastTriggerAt = now;
          try {
            rec.stop();
          } catch {
            // ignore
          }
          onDetectedRef.current(matched.command, matched.phrase);
        }
      };

      rec.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          cancelled = true;
          setStatus('blocked');
        }
      };

      rec.onend = () => {
        currentRec = null;
        if (!cancelled && document.visibilityState === 'visible') {
          restartTimer = window.setTimeout(startListening, 350);
        }
      };

      currentRec = rec;
      try {
        rec.start();
      } catch {
        restartTimer = window.setTimeout(startListening, 900);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (!currentRec && !cancelled) startListening();
      } else if (currentRec) {
        try {
          currentRec.stop();
        } catch {
          // ignore
        }
      }
    };

    startListening();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      if (currentRec) {
        try {
          currentRec.onresult = null;
          currentRec.onerror = null;
          currentRec.onend = null;
          currentRec.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [supported, enabled, suspended]);

  return { supported, status };
}
