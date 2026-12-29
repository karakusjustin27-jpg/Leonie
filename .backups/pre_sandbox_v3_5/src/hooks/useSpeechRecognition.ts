import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function canUseMediaRecorder(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4', // iOS Safari preferred
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      // ignore
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Audio konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

function mapRecognitionErrorDe(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
      return 'Mikrofonzugriff wurde blockiert. Auf dem iPhone: Einstellungen → Safari → Mikrofon → Erlauben (und Diktierfunktion aktivieren).';
    case 'service-not-allowed':
      return 'Der Geräte-Sprachdienst ist blockiert. Prüfe in iOS: Einstellungen → Allgemein → Tastatur → Diktierfunktion.';
    case 'audio-capture':
      return 'Kein Mikrofon gefunden oder es wird gerade von einer anderen App genutzt.';
    case 'no-speech':
      return 'Ich habe nichts verstanden. Sprich etwas lauter oder näher am Mikrofon.';
    case 'language-not-supported':
      return 'Deutsch (de-DE) wird vom Browser-Sprachdienst nicht unterstützt.';
    case 'network':
      return 'Für die Spracherkennung wird gerade eine Internetverbindung benötigt.';
    case 'aborted':
      return '';
    default:
      return 'Spracherkennung wurde unterbrochen. Versuch es kurz danach erneut.';
  }
}

function mapMediaErrorDe(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Mikrofonzugriff wurde verweigert. Auf dem iPhone: Einstellungen → Safari → Mikrofon → Erlauben.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Kein Mikrofon auf diesem Gerät gefunden.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Das Mikrofon wird gerade von einer anderen App verwendet.';
  }
  if (name === 'SecurityError') {
    return 'Mikrofon ist nur über eine sichere HTTPS-Verbindung verfügbar.';
  }
  return 'Mikrofon konnte nicht gestartet werden. Bitte prüfe die Browser-Berechtigungen.';
}

export interface UseSpeechRecognitionOptions {
  mode?: 'auto' | 'device' | 'server';
  isOnline?: boolean;
  /** Automatically stop MediaRecorder after natural silence following speech (ChatGPT Voice style). */
  autoStopOnSilence?: boolean;
  /** Milliseconds of silence after speech before ending the turn (default 1350ms). */
  silenceMs?: number;
  /** Called when continuous listening heard no speech for several seconds instead of throwing an error. */
  onSilenceTimeout?: () => void;
  onFinalTranscript?: (text: string) => void;
  onInterimTranscript?: (text: string) => void;
  onError?: (message: string) => void;
}

export function useSpeechRecognition(options: UseSpeechRecognitionOptions = {}) {
  const hasBrowserSTT = Boolean(getSpeechRecognitionCtor());
  const hasRecorder = canUseMediaRecorder();
  const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
  const supported = isSecure && (hasBrowserSTT || hasRecorder);

  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [activeEngine, setActiveEngine] = useState<'device' | 'server' | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const silenceOnlyAbortRef = useRef(false);
  const latestTranscriptRef = useRef('');
  const deliveredRef = useRef(false);
  const abortedRef = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const stopVad = useCallback(() => {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      ctx.close().catch(() => {
        // ignore
      });
    }
    setAudioLevel(0);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecordingSeconds(0);
  }, []);

  const releaseMediaStream = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current = null;
    }
  }, []);

  // Hard cancel (discards pending audio/transcript) — used on unmount or switching sessions.
  const abort = useCallback(() => {
    abortedRef.current = true;
    silenceOnlyAbortRef.current = false;
    deliveredRef.current = true;
    latestTranscriptRef.current = '';
    stopTimer();
    stopVad();

    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
      } catch {
        // ignore
      }
    }

    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.ondataavailable = null;
        mr.onstop = null;
        mr.stop();
      } catch {
        // ignore
      }
    }
    mediaChunksRef.current = [];
    releaseMediaStream();

    setIsListening(false);
    setIsTranscribing(false);
    setActiveEngine(null);
    setInterimText('');
  }, [stopTimer, stopVad, releaseMediaStream]);

  // Starts real MediaRecorder + server-side Gemini transcription (works on iOS Safari & iFrames!)
  const startServerRecorder = useCallback(async (): Promise<boolean> => {
    if (!canUseMediaRecorder()) {
      const msg = 'Mikrofonaufnahme wird von diesem Browser nicht unterstützt.';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }
    if (optionsRef.current.isOnline === false) {
      const msg = 'Für die Server-Transkription wird gerade eine Internetverbindung benötigt.';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }

    abortedRef.current = false;
    setError(null);
    setInterimText('');
    mediaChunksRef.current = [];

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const msg = mapMediaErrorDe(err);
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }

    if (abortedRef.current) {
      for (const t of stream.getTracks()) t.stop();
      return false;
    }

    mediaStreamRef.current = stream;
    silenceOnlyAbortRef.current = false;
    const preferredMime = pickRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
    } catch {
      recorder = new MediaRecorder(stream);
    }

    mediaRecorderRef.current = recorder;
    setActiveEngine('server');
    setIsListening(true);
    setRecordingSeconds(0);

    const startedAt = Date.now();
    stopTimer();
    timerRef.current = window.setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);

    // Optional hands-free Voice Activity Detection on the exact same MediaStream (zero duplicate mics!).
    stopVad();
    if (optionsRef.current.autoStopOnSilence && typeof AudioContext !== 'undefined') {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const silenceLimit = Math.max(850, optionsRef.current.silenceMs ?? 1350);

        let speechFrames = 0;
        let hasSpoken = false;
        let lastLoudAt = Date.now();

        vadTimerRef.current = window.setInterval(() => {
          if (abortedRef.current || mediaRecorderRef.current !== recorder) {
            stopVad();
            return;
          }
          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            const v = (samples[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          setAudioLevel(Math.min(1, rms * 6.5));

          const now = Date.now();
          if (rms > 0.024) {
            speechFrames += 1;
            lastLoudAt = now;
            if (speechFrames >= 2) hasSpoken = true;
          } else if (rms < 0.014) {
            speechFrames = Math.max(0, speechFrames - 1);
          }

          // User finished speaking -> natural pause reached!
          if (hasSpoken && now - lastLoudAt >= silenceLimit && recorder.state === 'recording') {
            stopVad();
            try {
              recorder.stop();
            } catch {
              // ignore
            }
            return;
          }

          // Safety ceiling for single turn (30s)
          if (hasSpoken && now - startedAt >= 30000 && recorder.state === 'recording') {
            stopVad();
            try {
              recorder.stop();
            } catch {
              // ignore
            }
            return;
          }

          // Pure silence without speech for 12s -> softly notify caller (never error!)
          if (!hasSpoken && now - startedAt >= 12000 && recorder.state === 'recording') {
            silenceOnlyAbortRef.current = true;
            stopVad();
            try {
              recorder.stop();
            } catch {
              // ignore
            }
          }
        }, 80);
      } catch {
        // If Web Audio analyser fails on an older WebView, manual stop still works seamlessly.
      }
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        mediaChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      stopTimer();
      stopVad();
      releaseMediaStream();
      mediaRecorderRef.current = null;
      setIsListening(false);

      if (abortedRef.current) {
        mediaChunksRef.current = [];
        setActiveEngine(null);
        return;
      }

      if (silenceOnlyAbortRef.current) {
        silenceOnlyAbortRef.current = false;
        mediaChunksRef.current = [];
        setActiveEngine(null);
        optionsRef.current.onSilenceTimeout?.();
        return;
      }

      const chunks = mediaChunksRef.current;
      mediaChunksRef.current = [];
      const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
      const blob = new Blob(chunks, { type: mimeType });

      if (blob.size < 400) {
        setActiveEngine(null);
        const msg = 'Die Aufnahme war zu kurz. Sprich kurz einen Satz und tippe dann auf Stopp.';
        setError(msg);
        optionsRef.current.onError?.(msg);
        return;
      }

      setIsTranscribing(true);
      void (async () => {
        try {
          const base64 = await blobToBase64(blob);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) {
            throw new Error(data?.error || 'Sprachaufnahme konnte nicht erkannt werden.');
          }
          const text = (data.text ?? '').trim();
          if (!text) {
            const msg = 'Ich habe nichts Verständliches gehört. Versuch es einfach nochmal.';
            setError(msg);
            optionsRef.current.onError?.(msg);
            return;
          }
          optionsRef.current.onFinalTranscript?.(text);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Fehler bei der Spracherkennung.';
          setError(msg);
          optionsRef.current.onError?.(msg);
        } finally {
          setIsTranscribing(false);
          setActiveEngine(null);
        }
      })();
    };

    recorder.onerror = () => {
      stopTimer();
      stopVad();
      releaseMediaStream();
      mediaRecorderRef.current = null;
      setIsListening(false);
      setActiveEngine(null);
      const msg = 'Die Mikrofonaufnahme wurde unterbrochen.';
      setError(msg);
      optionsRef.current.onError?.(msg);
    };

    try {
      recorder.start();
      return true;
    } catch {
      stopTimer();
      stopVad();
      releaseMediaStream();
      mediaRecorderRef.current = null;
      setIsListening(false);
      setActiveEngine(null);
      const msg = 'Mikrofonaufnahme konnte nicht gestartet werden.';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }
  }, [stopTimer, stopVad, releaseMediaStream]);

  // Graceful stop: delivers the captured speech via browser STT OR sends recorded audio to /api/transcribe
  const stop = useCallback(() => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.stop();
      } catch {
        stopTimer();
        releaseMediaStream();
        setIsListening(false);
      }
      return;
    }

    const rec = recRef.current;
    if (!rec) {
      setIsListening(false);
      setInterimText('');
      return;
    }
    try {
      rec.stop();
    } catch {
      const pending = latestTranscriptRef.current.trim();
      recRef.current = null;
      setIsListening(false);
      setInterimText('');
      setActiveEngine(null);
      if (pending && !deliveredRef.current) {
        deliveredRef.current = true;
        optionsRef.current.onFinalTranscript?.(pending);
      }
    }
  }, [stopTimer, releaseMediaStream]);

  const start = useCallback((): boolean => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      const msg = 'Mikrofon funktioniert nur über eine sichere HTTPS-Verbindung.';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }

    if (recRef.current || mediaRecorderRef.current) {
      abort();
    }

    const mode = optionsRef.current.mode ?? 'auto';
    const isOnline = optionsRef.current.isOnline !== false;
    const Ctor = getSpeechRecognitionCtor();

    // Use real MediaRecorder -> /api/transcribe when requested or when browser STT is unavailable
    if (mode === 'server' || (mode === 'auto' && !Ctor && canUseMediaRecorder() && isOnline)) {
      void startServerRecorder();
      return true;
    }

    if (!Ctor) {
      if (canUseMediaRecorder() && !isOnline) {
        const msg =
          'Offline ohne Browser-Spracherkennung: Verbinde dich kurz mit dem Internet, um Spracheingabe zu nutzen.';
        setError(msg);
        optionsRef.current.onError?.(msg);
        return false;
      }
      const msg =
        'Dieser Browser unterstützt keine Spracherkennung. Auf dem iPhone öffne Leonie in Safari und erlaube das Mikrofon.';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }

    abortedRef.current = false;
    setError(null);
    setInterimText('');
    latestTranscriptRef.current = '';
    deliveredRef.current = false;

    const rec = new Ctor();
    rec.lang = 'de-DE';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalAccumulated = '';
    let lastInterim = '';

    rec.onstart = () => {
      setActiveEngine('device');
      setIsListening(true);
    };

    rec.onresult = (event) => {
      let finals = '';
      let interim = '';

      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res?.[0]?.transcript ?? '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          finals = finals ? `${finals} ${transcript}` : transcript;
        } else {
          interim = interim ? `${interim} ${transcript}` : transcript;
        }
      }

      if (finals) finalAccumulated = finals;
      lastInterim = interim;

      const combined = [finals, interim].filter(Boolean).join(' ').trim();
      latestTranscriptRef.current = combined;
      setInterimText(combined);
      if (combined) {
        optionsRef.current.onInterimTranscript?.(combined);
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'no-speech' && latestTranscriptRef.current.trim()) {
        return;
      }

      // Automatic fallback to real MediaRecorder -> /api/transcribe when browser STT is blocked/unsupported
      if (
        mode === 'auto' &&
        isOnline &&
        canUseMediaRecorder() &&
        (event.error === 'service-not-allowed' ||
          event.error === 'language-not-supported' ||
          event.error === 'network')
      ) {
        recRef.current = null;
        setIsListening(false);
        setActiveEngine(null);
        void startServerRecorder();
        return;
      }

      const msg = mapRecognitionErrorDe(event.error);
      if (msg) {
        setError(msg);
        optionsRef.current.onError?.(msg);
      }
      setIsListening(false);
      setActiveEngine(null);
    };

    rec.onend = () => {
      recRef.current = null;
      setIsListening(false);
      setActiveEngine(null);
      setInterimText('');

      const finalText = (finalAccumulated || lastInterim || latestTranscriptRef.current).trim();
      latestTranscriptRef.current = '';

      if (finalText && !deliveredRef.current) {
        deliveredRef.current = true;
        optionsRef.current.onFinalTranscript?.(finalText);
      }
    };

    recRef.current = rec;
    try {
      rec.start();
      return true;
    } catch {
      recRef.current = null;
      if (mode === 'auto' && isOnline && canUseMediaRecorder()) {
        void startServerRecorder();
        return true;
      }
      const msg =
        'Mikrofon konnte nicht gestartet werden. Tippe bitte erneut auf das Mikrofon-Symbol.';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return false;
    }
  }, [abort, startServerRecorder]);

  useEffect(() => {
    return () => {
      abort();
    };
  }, [abort]);

  return {
    supported,
    hasBrowserSTT,
    hasRecorder,
    isListening,
    isTranscribing,
    activeEngine,
    recordingSeconds,
    audioLevel,
    interimText,
    error,
    clearError: () => setError(null),
    start,
    stop,
    abort,
  };
}
