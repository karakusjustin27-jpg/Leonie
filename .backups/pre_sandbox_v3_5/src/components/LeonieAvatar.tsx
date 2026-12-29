interface LeonieAvatarProps {
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  loading?: boolean;
}

export function LeonieAvatar({
  size = 'md',
  active = false,
  loading = false,
}: LeonieAvatarProps) {
  const dim =
    size === 'sm'
      ? 'h-8 w-8'
      : size === 'lg'
        ? 'h-20 w-20 sm:h-24 sm:w-24'
        : 'h-10 w-10';

  return (
    <div
      className={`${dim} relative shrink-0 rounded-full bg-[#050508] flex items-center justify-center p-[1px] ${
        active
          ? 'animate-voice-breathe shadow-[0_0_22px_rgba(155,107,255,0.45)]'
          : 'shadow-[0_0_12px_rgba(155,107,255,0.2)]'
      }`}
      aria-hidden="true"
    >
      {/* Subtle metallic-violet ring (rotates smoothly when loading) */}
      <span
        className={`pointer-events-none absolute inset-0 rounded-full ${
          loading
            ? 'animate-spin bg-[conic-gradient(from_0deg,rgba(155,107,255,0.95),rgba(220,226,238,0.85),rgba(155,107,255,0.12),rgba(155,107,255,0.95))]'
            : active
              ? 'border border-[#A78BFA]/70'
              : 'border border-white/15'
        }`}
      />
      <img
        src="/pwa-192x192.png"
        alt="Leonie"
        width={192}
        height={192}
        draggable={false}
        className="relative z-10 h-full w-full rounded-full object-cover bg-[#050508]"
      />
    </div>
  );
}
