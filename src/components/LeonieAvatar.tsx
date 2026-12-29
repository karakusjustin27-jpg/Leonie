import { useId } from 'react';

export type LeonieEcgState = 'idle' | 'thinking' | 'speaking';

interface LeonieAvatarProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  active?: boolean;
  loading?: boolean;
  state?: LeonieEcgState;
}

/**
 * Minimalist futuristic ECG mark on deep pitch black with a discreet crimson corner heart.
 * Replaces the former crown-L emblem across chat, header, sidebar, start screen, and voice mode.
 */
export function LeonieAvatar({
  size = 'md',
  active = false,
  loading = false,
  state,
}: LeonieAvatarProps) {
  const uid = useId().replace(/:/g, '');
  const resolvedState: LeonieEcgState =
    state ?? (loading ? 'thinking' : active ? 'speaking' : 'idle');

  const dim =
    size === 'sm'
      ? 'h-8 w-8 rounded-xl'
      : size === 'lg'
        ? 'h-20 w-20 sm:h-24 sm:w-24 rounded-[24px]'
        : size === 'xl'
          ? 'h-24 w-24 sm:h-28 sm:w-28 rounded-[28px]'
          : 'h-10 w-10 rounded-xl';

  const strokeWidth = size === 'sm' ? 4.2 : size === 'md' ? 3.8 : 3.1;
  const glowWidth = size === 'sm' ? 7.5 : size === 'md' ? 6.8 : 6.0;

  const isThinking = resolvedState === 'thinking';
  const isSpeaking = resolvedState === 'speaking';

  const traceClass = isThinking
    ? 'animate-ecg-thinking'
    : isSpeaking
      ? 'animate-ecg-speaking'
      : 'animate-ecg-idle';

  return (
    <div
      className={`${dim} relative shrink-0 bg-[#050507] flex items-center justify-center overflow-hidden border transition-colors duration-200 ${
        isThinking
          ? 'border-[#C52D39]/55 shadow-[0_0_24px_rgba(168,32,43,0.3)]'
          : isSpeaking
            ? 'border-[#B92531]/45 shadow-[0_0_20px_rgba(168,32,43,0.22)] animate-voice-breathe'
            : 'border-white/[0.11] shadow-[0_0_14px_rgba(127,29,29,0.14)]'
      }`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 120 120"
        fill="none"
        className="h-full w-full"
        shapeRendering="geometricPrecision"
      >
        <defs>
          <radialGradient id={`ecgBg-${uid}`} cx="50%" cy="52%" r="58%">
            <stop offset="0%" stopColor="#24070B" />
            <stop offset="65%" stopColor="#0A0608" />
            <stop offset="100%" stopColor="#050507" />
          </radialGradient>
          <linearGradient
            id={`ecgLine-${uid}`}
            x1="10"
            y1="63"
            x2="110"
            y2="63"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#5C1219" />
            <stop offset="28%" stopColor="#9E1C26" />
            <stop offset="50%" stopColor="#DC2B3C" />
            <stop offset="72%" stopColor="#9E1C26" />
            <stop offset="100%" stopColor="#5C1219" />
          </linearGradient>
          <linearGradient
            id={`ecgHeart-${uid}`}
            x1="93"
            y1="18"
            x2="103"
            y2="28"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#CF2437" />
            <stop offset="100%" stopColor="#881324" />
          </linearGradient>
        </defs>

        {/* Pitch-black canvas with subtle crimson core vignette */}
        <rect width="120" height="120" fill={`url(#ecgBg-${uid})`} />

        {/* Subtle horizon reference line */}
        <line
          x1="10"
          y1="63"
          x2="110"
          y2="63"
          stroke="#FFFFFF"
          strokeOpacity="0.055"
          strokeWidth="0.75"
        />

        {/* Soft ambient crimson trail */}
        <path
          d="M10 63 H33.3 C36.1 63 37.1 58.6 39.9 58.6 C42.7 58.6 43.7 63 46.5 63 H50.2 L53 69.2 L60 32.5 L67 85.8 L72.2 63 H76.5 C79.8 63 81.2 55 85 55 C88.8 55 90.2 63 94 63 H110"
          stroke="#881324"
          strokeOpacity="0.32"
          strokeWidth={glowWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Fine animated dark-red ECG waveform */}
        <path
          d="M10 63 H33.3 C36.1 63 37.1 58.6 39.9 58.6 C42.7 58.6 43.7 63 46.5 63 H50.2 L53 69.2 L60 32.5 L67 85.8 L72.2 63 H76.5 C79.8 63 81.2 55 85 55 C88.8 55 90.2 63 94 63 H110"
          stroke={`url(#ecgLine-${uid})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={isThinking ? '118 42' : '150 18'}
          className={traceClass}
        />

        {/* Crisp inner QRS highlight */}
        <path
          d="M50.2 63 L53 69.2 L60 32.5 L67 85.8 L72.2 63"
          stroke="#FCA5A5"
          strokeOpacity={isThinking || isSpeaking ? 0.5 : 0.32}
          strokeWidth={size === 'sm' ? 1.15 : 0.95}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Discreet small crimson heart in the upper-right corner */}
        <path
          d="M98.5 27.6 C98.5 27.6 93.4 24.3 93.4 20.9 C93.4 19 94.8 17.6 96.5 17.6 C97.5 17.6 98.2 18.1 98.5 18.8 C98.8 18.1 99.5 17.6 100.5 17.6 C102.2 17.6 103.6 19 103.6 20.9 C103.6 24.3 98.5 27.6 98.5 27.6 Z"
          fill={`url(#ecgHeart-${uid})`}
          className={!isThinking ? 'animate-ecg-heart' : undefined}
        />
      </svg>
    </div>
  );
}

interface LeonieEcgCoverProps {
  state?: LeonieEcgState;
}

/**
 * Wide minimalist ECG cover card used as the focal identity centerpiece on Leonie's start screen.
 */
export function LeonieEcgCover({ state = 'idle' }: LeonieEcgCoverProps) {
  const uid = useId().replace(/:/g, '');
  const isThinking = state === 'thinking';
  const isSpeaking = state === 'speaking';

  const traceClass = isThinking
    ? 'animate-ecg-thinking'
    : isSpeaking
      ? 'animate-ecg-speaking'
      : 'animate-ecg-idle';

  return (
    <div
      className="relative w-full max-w-[340px] sm:max-w-[400px] aspect-[16/9] rounded-[24px] bg-[#050507] border border-white/[0.1] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.75),0_0_36px_rgba(136,19,36,0.14)]"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 400 225"
        fill="none"
        className="h-full w-full"
        shapeRendering="geometricPrecision"
      >
        <defs>
          <radialGradient id={`coverBg-${uid}`} cx="50%" cy="54%" r="62%">
            <stop offset="0%" stopColor="#26070C" />
            <stop offset="56%" stopColor="#0C0709" />
            <stop offset="100%" stopColor="#050507" />
          </radialGradient>
          <linearGradient
            id={`coverLine-${uid}`}
            x1="24"
            y1="118"
            x2="376"
            y2="118"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#4A0F15" stopOpacity="0.35" />
            <stop offset="25%" stopColor="#9E1C26" />
            <stop offset="50%" stopColor="#DC2B3C" />
            <stop offset="75%" stopColor="#9E1C26" />
            <stop offset="100%" stopColor="#4A0F15" stopOpacity="0.35" />
          </linearGradient>
          <linearGradient
            id={`coverHeart-${uid}`}
            x1="348"
            y1="26"
            x2="368"
            y2="46"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#CF2437" />
            <stop offset="100%" stopColor="#881324" />
          </linearGradient>
        </defs>

        <rect width="400" height="225" fill={`url(#coverBg-${uid})`} />

        {/* Subtle minimalist precision reference grid */}
        <line x1="24" y1="118" x2="376" y2="118" stroke="#FFFFFF" strokeOpacity="0.05" strokeWidth="1" />
        <line x1="200" y1="24" x2="200" y2="201" stroke="#FFFFFF" strokeOpacity="0.03" strokeWidth="1" />

        {/* Soft crimson glow behind ECG waveform */}
        <path
          d="M24 118 H126 C135 118 139 108 147 108 C155 108 159 118 168 118 H178 L187 132 L202 52 L218 176 L231 118 H244 C254 118 259 100 269 100 C279 100 284 118 294 118 H376"
          stroke="#881324"
          strokeOpacity="0.28"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Primary fine dark-red ECG line */}
        <path
          d="M24 118 H126 C135 118 139 108 147 108 C155 108 159 118 168 118 H178 L187 132 L202 52 L218 176 L231 118 H244 C254 118 259 100 269 100 C279 100 284 118 294 118 H376"
          stroke={`url(#coverLine-${uid})`}
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={isThinking ? '130 38' : '380 28'}
          className={traceClass}
        />

        {/* Fine bright QRS edge */}
        <path
          d="M178 118 L187 132 L202 52 L218 176 L231 118"
          stroke="#FCA5A5"
          strokeOpacity="0.34"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Discreet small red heart in the upper-right corner */}
        <path
          d="M358 45 C358 45 347.5 38.3 347.5 31.3 C347.5 27.5 350.4 24.6 353.9 24.6 C356 24.6 357.5 25.7 358 27 C358.5 25.7 360 24.6 362.1 24.6 C365.6 24.6 368.5 27.5 368.5 31.3 C368.5 38.3 358 45 358 45 Z"
          fill={`url(#coverHeart-${uid})`}
          className={!isThinking ? 'animate-ecg-heart' : undefined}
        />
      </svg>
    </div>
  );
}
