import { useCallback, useEffect, useState } from 'react';
import { resolveApiUrl } from '../services/chatClient';

export interface OnlineStatus {
  isOnline: boolean;
  serverConfigured: boolean | null;
  serverAudioAvailable: boolean | null;
  activeModel: string | null;
  primaryCooldownActive: boolean;
  primaryCooldownMinutes: number;
  checking: boolean;
  refreshHealth: () => Promise<void>;
}

export function useOnlineStatus(): OnlineStatus {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);
  const [serverAudioAvailable, setServerAudioAvailable] = useState<boolean | null>(null);
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [primaryCooldownActive, setPrimaryCooldownActive] = useState(false);
  const [primaryCooldownMinutes, setPrimaryCooldownMinutes] = useState(0);
  const [checking, setChecking] = useState(false);

  const refreshHealth = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      setServerConfigured(false);
      setServerAudioAvailable(false);
      return;
    }
    setChecking(true);
    let timeoutId: number | undefined;
    try {
      const controller = new AbortController();
      timeoutId = window.setTimeout(() => controller.abort(), 7000);
      const res = await fetch(resolveApiUrl('/api/health'), {
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          onlineConfigured?: boolean;
          serverAudioAvailable?: boolean;
          model?: string;
          primaryCooldownActive?: boolean;
          primaryCooldownMinutes?: number;
        };
        setIsOnline(true);
        setServerConfigured(Boolean(data.onlineConfigured));
        setServerAudioAvailable(Boolean(data.serverAudioAvailable));
        setActiveModel(typeof data.model === 'string' ? data.model : null);
        setPrimaryCooldownActive(Boolean(data.primaryCooldownActive));
        setPrimaryCooldownMinutes(
          typeof data.primaryCooldownMinutes === 'number' ? data.primaryCooldownMinutes : 0
        );
      } else {
        setServerConfigured(false);
        setServerAudioAvailable(false);
      }
    } catch {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
      }
      setServerConfigured(false);
      setServerAudioAvailable(false);
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void refreshHealth();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (navigator.onLine) {
          setIsOnline(true);
          void refreshHealth();
        } else {
          setIsOnline(false);
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    void refreshHealth();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshHealth]);

  return {
    isOnline,
    serverConfigured,
    serverAudioAvailable,
    activeModel,
    primaryCooldownActive,
    primaryCooldownMinutes,
    checking,
    refreshHealth,
  };
}
