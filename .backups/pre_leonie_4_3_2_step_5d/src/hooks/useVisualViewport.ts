import { useEffect, useState } from 'react';

export interface ViewportMetrics {
  height: number | null;
  offsetTop: number;
  keyboardOpen: boolean;
}

// Locks the app shell to the real visible area when the iOS Safari keyboard opens,
// preventing the input bar from floating too high or jumping mid-typing.
export function useVisualViewport(): ViewportMetrics {
  const [metrics, setMetrics] = useState<ViewportMetrics>({
    height: null,
    offsetTop: 0,
    keyboardOpen: false,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const vv = window.visualViewport;
    let rafId = 0;

    const update = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (vv) {
          const h = Math.round(vv.height);
          const top = Math.max(0, Math.round(vv.offsetTop));
          const kbOpen = window.innerHeight - vv.height > 120;
          setMetrics((prev) => {
            if (prev.height === h && prev.offsetTop === top && prev.keyboardOpen === kbOpen) {
              return prev;
            }
            return { height: h, offsetTop: top, keyboardOpen: kbOpen };
          });
        } else {
          setMetrics({ height: window.innerHeight, offsetTop: 0, keyboardOpen: false });
        }
      });
    };

    update();

    if (vv) {
      vv.addEventListener('resize', update);
      vv.addEventListener('scroll', update);
    }
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);

    return () => {
      cancelAnimationFrame(rafId);
      if (vv) {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      }
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return metrics;
}
