import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCw,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  ConnectionDiagnostic,
  DeviceCapabilityReport,
  OfflineModelMeta,
} from '../types/leonie';
import {
  LOCAL_MODEL_OPTIONS,
  NATIVE_IOS_ARCHITECTURE_SPEC,
  checkInterruptedModelLoad,
  clearInterruptedModelLoad,
  deleteLocalWebLLMModel,
  detectDeviceCapabilities,
  inspectCachedWebLLMModels,
  loadLocalWebLLMModel,
  unloadLocalWebLLMModel,
} from '../services/offline/localModelService';
import { runHealthDiagnostic } from '../services/chatClient';
import { clearDiagnostics, formatTimeDe, loadDiagnostics } from '../utils/storage';

interface OfflinePanelProps {
  isOnline: boolean;
  serverConfigured: boolean | null;
  activeModel?: string | null;
  primaryCooldownActive?: boolean;
  primaryCooldownMinutes?: number;
  loadedModelId: string | null;
  onModelChange: (modelId: string | null) => void;
  onLoadingChange?: (loading: boolean) => void;
  onCacheStateChange?: (hasCached: boolean) => void;
  onRefreshHealth: () => void;
}

export function OfflinePanel({
  isOnline,
  serverConfigured,
  activeModel,
  primaryCooldownActive = false,
  primaryCooldownMinutes = 0,
  loadedModelId,
  onModelChange,
  onLoadingChange,
  onCacheStateChange,
  onRefreshHealth,
}: OfflinePanelProps) {
  const [report, setReport] = useState<DeviceCapabilityReport | null>(null);
  const [selectedModel, setSelectedModel] = useState(LOCAL_MODEL_OPTIONS[0].id);
  const [cachedModelIds, setCachedModelIds] = useState<string[]>([]);
  const [installedMeta, setInstalledMeta] = useState<OfflineModelMeta | null>(null);
  const [interruptedLoad, setInterruptedLoad] = useState<{
    interrupted: boolean;
    modelId: string | null;
  }>({ interrupted: false, modelId: null });
  const [loadingProgress, setLoadingProgress] = useState<{ text: string; percent: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedSpec, setCopiedSpec] = useState(false);

  // Diagnostics state (no secrets or keys ever shown)
  const [diagnostics, setDiagnostics] = useState<ConnectionDiagnostic[]>(() => loadDiagnostics());
  const [testingConn, setTestingConn] = useState(false);
  const [lastDiagSummary, setLastDiagSummary] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);

  const runCheck = useCallback(async () => {
    const [cap, cacheInfo] = await Promise.all([
      detectDeviceCapabilities(),
      inspectCachedWebLLMModels(),
    ]);
    setReport(cap);
    setCachedModelIds(cacheInfo.cachedModelIds);
    setInstalledMeta(cacheInfo.meta);
    onCacheStateChange?.(cacheInfo.cachedModelIds.length > 0 || Boolean(cacheInfo.meta));
    setDiagnostics(loadDiagnostics());
    const interrupted = checkInterruptedModelLoad();
    setInterruptedLoad(interrupted);
    if (cacheInfo.meta && LOCAL_MODEL_OPTIONS.some((m) => m.id === cacheInfo.meta?.modelId)) {
      setSelectedModel(cacheInfo.meta.modelId);
    } else if (!cap.isIOS) {
      setSelectedModel(LOCAL_MODEL_OPTIONS[1].id);
    } else {
      setSelectedModel(LOCAL_MODEL_OPTIONS[0].id);
    }
  }, [onCacheStateChange]);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const selectedSpec =
    LOCAL_MODEL_OPTIONS.find((m) => m.id === selectedModel) ?? LOCAL_MODEL_OPTIONS[0];
  const isSelectedCached =
    cachedModelIds.includes(selectedModel) || installedMeta?.modelId === selectedModel;

  const handleLoadModel = async (forceUpdate = false) => {
    setLoadError(null);
    onLoadingChange?.(true);
    setLoadingProgress({
      text: forceUpdate ? 'Aktualisiere Modell …' : isSelectedCached ? 'Lade aus lokalem Cache …' : 'Starte Download …',
      percent: 2,
    });
    try {
      await loadLocalWebLLMModel(
        selectedModel,
        (text, percent) => {
          setLoadingProgress({ text, percent });
        },
        { forceUpdate }
      );
      onModelChange(selectedModel);
      setLoadingProgress(null);
      await runCheck();
    } catch (err) {
      setLoadingProgress(null);
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Das lokale Modell konnte in diesem Browser nicht geladen werden.'
      );
    } finally {
      onLoadingChange?.(false);
    }
  };

  const handleUnload = async () => {
    await unloadLocalWebLLMModel();
    onModelChange(null);
  };

  const handleDeleteModel = async () => {
    setLoadError(null);
    await deleteLocalWebLLMModel(selectedModel);
    onModelChange(null);
    await runCheck();
  };

  const handleRunDiagnostic = async () => {
    setTestingConn(true);
    setLastDiagSummary(null);
    try {
      const res = await runHealthDiagnostic();
      setLastDiagSummary(res.detail);
      setDiagnostics(loadDiagnostics());
      onRefreshHealth();
    } finally {
      setTestingConn(false);
    }
  };

  const handleCopyDiag = async () => {
    const swStatus =
      typeof navigator !== 'undefined' && navigator.serviceWorker?.controller
        ? 'aktiv'
        : 'inaktiv';
    const lines = [
      'LEONIE Verbindungs-Diagnose',
      `Zeit: ${new Date().toISOString()}`,
      `Origin: ${window.location.origin}`,
      `Modus: ${report?.isStandalone ? 'Installierte PWA (Standalone)' : 'Browser'}`,
      `Plattform: ${report?.isIPhone ? 'iPhone' : report?.isIOS ? 'iOS' : 'Desktop/Sonst.'} · Safari: ${report?.isSafari ? 'ja' : 'nein'}`,
      `navigator.onLine: ${navigator.onLine ? 'ja' : 'nein'}`,
      `Service Worker: ${swStatus}`,
      `Server-Modell: ${activeModel || 'unbekannt'}${primaryCooldownActive ? ` (Fallback aktiv, ${primaryCooldownMinutes} Min.)` : ''}`,
      `WebGPU: ${report?.hasWebGPU ? 'ja' : 'nein'} · Lokales Modell aktiv: ${loadedModelId || 'keines'}`,
      '',
      'Letzte Anfragen:',
      ...diagnostics.slice(0, 8).map(
        (d) =>
          `- [${formatTimeDe(d.timestamp)}] ${d.mode} ${d.endpoint} -> ${d.ok ? 'OK' : 'FEHLER'} (${d.httpStatus ?? '-'}, ${d.elapsedMs} ms, PWA:${d.isStandalone ? 'ja' : 'nein'}): ${d.detail}`
      ),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopySpec = async () => {
    try {
      await navigator.clipboard.writeText(NATIVE_IOS_ARCHITECTURE_SPEC);
      setCopiedSpec(true);
      window.setTimeout(() => setCopiedSpec(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadSpec = () => {
    const blob = new Blob([NATIVE_IOS_ARCHITECTURE_SPEC], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'LEONIE-iOS-Offline-Architektur.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const currentModeBadge = loadingProgress
    ? 'Lokales Modell wird geladen'
    : !isOnline
      ? loadedModelId
        ? 'Lokales Modell aktiv'
        : 'Kein lokales Modell verfügbar'
      : serverConfigured === false
        ? 'Verbindungsfehler'
        : 'Online';

  return (
    <div className="chat-scroll flex-1 min-h-0 px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6 pb-8">
        <div>
          <h1 className="font-display text-[26px] font-semibold tracking-tight text-[#F0ECE6]">
            Offline & iOS-Plan
          </h1>
          <p className="mt-1.5 text-[14.5px] leading-[1.6] text-[#9A9FA9]">
            Echte Online/Offline-Umschaltung, Verbindungs-Diagnose für die
            installierte iPhone-PWA und Verwaltung eines lokalen WebGPU-Modells.
            Leonie faked keine Offline-KI.
          </p>
        </div>

        {/* Live Mode & Server Status */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[15px] font-medium text-[#F2EFEA]">
              {isOnline ? (
                <Wifi className="h-4 w-4 text-[#5BB890]" />
              ) : (
                <WifiOff className="h-4 w-4 text-[#D69E4E]" />
              )}
              <span>Modus: {currentModeBadge}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                onRefreshHealth();
                void runCheck();
              }}
              className="min-h-[40px] rounded-xl border border-white/[0.09] bg-[#07080B] hover:bg-[#141720] px-3 inline-flex items-center gap-1.5 text-[12.5px] text-[#C8CCD4] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Neu prüfen
            </button>
          </div>
          <div className="text-[13px] text-[#9A9FA9] space-y-1">
            <div>
              Online-Gehirn (Gemini · {activeModel || 'gemini-helium'}):{' '}
              <span className="text-[#E6E2DC]">
                {serverConfigured === true
                  ? primaryCooldownActive
                    ? `Bereit (Fallback aktiv, noch ca. ${primaryCooldownMinutes} Min.)`
                    : 'Verbunden'
                  : serverConfigured === false
                    ? 'Nicht erreichbar oder Schlüssel fehlt'
                    : 'Wird geprüft …'}
              </span>
            </div>
            <div>
              Lokales Modell im Arbeitsspeicher:{' '}
              <span className="text-[#E6E2DC]">
                {loadedModelId || 'Nicht aktiv'}
              </span>
            </div>
            <div>
              Lokale Erinnerungen & Rechner:{' '}
              <span className="text-[#E6E2DC]">
                Immer offline verfügbar (Prozent, Kommazahlen, Uhrzeit, Datum)
              </span>
            </div>
          </div>
        </section>

        {/* Visible Connection Diagnostics (No secrets / no API keys) */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#F2EFEA] flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#D93848]" />
                Verbindungs-Diagnose
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                Zeigt die echte Ursache bei Timeouts in Safari oder der Home-Screen-App
                (ohne API-Schlüssel).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleRunDiagnostic()}
                disabled={testingConn}
                className="min-h-[40px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-50 px-3.5 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#FAF6F6] cursor-pointer whitespace-nowrap transition-colors"
              >
                {testingConn ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Verbindung testen
              </button>
              <button
                type="button"
                onClick={handleCopyDiag}
                className="min-h-[40px] rounded-xl border border-white/[0.1] bg-[#07080B] hover:bg-[#141720] px-3 inline-flex items-center gap-1.5 text-[12.5px] text-[#E6E2DC] cursor-pointer whitespace-nowrap"
              >
                {copiedDiag ? <Check className="h-3.5 w-3.5 text-[#5BB890]" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedDiag ? 'Kopiert' : 'Kopieren'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-[12.5px] border-t border-white/[0.06] pt-3">
            <div className="truncate">
              <span className="text-[#6C727E]">Backend-Ziel: </span>
              <span className="text-[#EAE6E0] font-mono text-[11.5px]">
                {typeof window !== 'undefined' ? window.location.origin : ''}
              </span>
            </div>
            <div>
              <span className="text-[#6C727E]">Startmodus: </span>
              <span className="text-[#EAE6E0]">
                {report?.isStandalone ? 'Installierte PWA (Standalone)' : 'Safari / Browser'}
              </span>
            </div>
            <div>
              <span className="text-[#6C727E]">Service Worker: </span>
              <span className="text-[#EAE6E0]">
                {typeof navigator !== 'undefined' && navigator.serviceWorker?.controller
                  ? 'Aktiv (API = NetworkOnly)'
                  : 'Nicht aktiv / Dev-Modus'}
              </span>
            </div>
            <div>
              <span className="text-[#6C727E]">Netzwerk-Signal: </span>
              <span className="text-[#EAE6E0]">
                {typeof navigator !== 'undefined' && navigator.onLine ? 'Online' : 'Offline'}
              </span>
            </div>
          </div>

          {lastDiagSummary && (
            <div className="rounded-xl border border-white/[0.08] bg-[#07080B] px-3.5 py-2.5 text-[12.5px] text-[#EAE6E0]">
              {lastDiagSummary}
            </div>
          )}

          {diagnostics.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[12px] text-[#7E8592]">
                <span>Letzte Verbindungsereignisse</span>
                <button
                  type="button"
                  onClick={() => {
                    clearDiagnostics();
                    setDiagnostics([]);
                  }}
                  className="hover:text-[#EAE6E0] underline cursor-pointer"
                >
                  Protokoll leeren
                </button>
              </div>
              <div className="space-y-1.5 max-h-[210px] overflow-y-auto chat-scroll pr-1">
                {diagnostics.slice(0, 6).map((d) => (
                  <div
                    key={d.id}
                    className={`rounded-lg border px-3 py-2 text-[12px] leading-[1.45] ${
                      d.ok
                        ? 'border-white/[0.06] bg-[#07080B] text-[#C8CCD4]'
                        : 'border-[#D96B6B]/25 bg-[#D96B6B]/10 text-[#F2B5B5]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] opacity-80">
                      <span>
                        {formatTimeDe(d.timestamp)} · {d.mode} · {d.endpoint}
                      </span>
                      <span className="tabular-nums">
                        {d.httpStatus ? `HTTP ${d.httpStatus} · ` : ''}
                        {d.elapsedMs} ms
                      </span>
                    </div>
                    <div className="mt-0.5">{d.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Honest Device Capability Evaluation */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-4">
          <div>
            <h2 className="text-[16px] font-semibold text-[#F0ECE6]">
              Geräteprüfung (Echtzeit)
            </h2>
            {report && (
              <p
                className={`mt-1 text-[13.5px] font-medium ${
                  report.verdict === 'ready'
                    ? 'text-[#66C29B]'
                    : report.verdict === 'limited'
                      ? 'text-[#E8B86A]'
                      : 'text-[#D4A089]'
                }`}
              >
                {report.verdictTitle}
              </p>
            )}
          </div>

          {report ? (
            <>
              <p className="text-[13.5px] leading-[1.6] text-[#A6ABB5]">
                {report.verdictDetail}
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 border-t border-white/[0.06] pt-4 text-[13px]">
                <div>
                  <div className="text-[#6C727E]">WebGPU</div>
                  <div className="text-[#EAE6E0] mt-0.5">
                    {report.hasWebGPU ? 'Verfügbar' : 'Nicht verfügbar'}
                  </div>
                </div>
                <div>
                  <div className="text-[#6C727E]">Plattform</div>
                  <div className="text-[#EAE6E0] mt-0.5">
                    {report.isIPhone
                      ? report.isSafari
                        ? 'iPhone Safari'
                        : 'iPhone Browser'
                      : report.isIOS
                        ? 'iOS'
                        : 'Desktop / Sonst.'}
                    {report.isStandalone ? ' (PWA)' : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[#6C727E]">Speicher-Schutz</div>
                  <div className="text-[#EAE6E0] mt-0.5">
                    {report.storagePersisted === true
                      ? 'Dauerhaft'
                      : report.storagePersisted === false
                        ? 'Standard'
                        : 'Unbekannt'}
                  </div>
                </div>
                <div>
                  <div className="text-[#6C727E]">Spracheingabe</div>
                  <div className="text-[#EAE6E0] mt-0.5">
                    {report.hasSpeechRecognition ? 'Verfügbar' : 'Nicht verfügbar'}
                  </div>
                </div>
                <div>
                  <div className="text-[#6C727E]">Sprachausgabe</div>
                  <div className="text-[#EAE6E0] mt-0.5">
                    {report.hasSpeechSynthesis ? 'Verfügbar' : 'Nicht verfügbar'}
                  </div>
                </div>
                <div>
                  <div className="text-[#6C727E]">Browser-Speicher</div>
                  <div className="text-[#EAE6E0] mt-0.5 tabular-nums">
                    {report.storageQuotaMB !== null
                      ? `${report.storageUsageMB ?? 0} / ${report.storageQuotaMB} MB`
                      : 'Unbekannt'}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <p className="text-[13.5px] text-[#7E8592]">Prüfe Gerätefunktionen …</p>
          )}
        </section>

        {/* Real Persistent WebLLM / WebGPU Model Manager */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-4">
          <div>
            <h2 className="text-[16px] font-semibold text-[#F2EFEA] flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-[#D93848]" />
              Lokales KI-Modell (WebLLM · WebGPU)
            </h2>
            <p className="mt-1 text-[13px] leading-[1.55] text-[#8E95A2]">
              Lädt echte 4-Bit-quantisierte Gewichte dauerhaft in den Browser-Cache
              deines Geräts. Ein Download startet niemals automatisch ohne deinen
              Klick.
            </p>
          </div>

          {interruptedLoad.interrupted && (
            <div className="rounded-xl border border-[#D96B6B]/30 bg-[#D96B6B]/12 p-3.5 space-y-2.5 text-[13px] text-[#F4C4C4]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Der letzte Ladeversuch
                  {interruptedLoad.modelId ? ` (${interruptedLoad.modelId})` : ''} wurde
                  unterbrochen — auf dem iPhone passiert das meist, wenn Safari/PWA das
                  RAM-Limit erreicht und die App neu lädt.
                </span>
              </div>
              <div className="flex flex-wrap gap-2 pl-6">
                <button
                  type="button"
                  onClick={() => {
                    clearInterruptedModelLoad();
                    setInterruptedLoad({ interrupted: false, modelId: null });
                    setSelectedModel(LOCAL_MODEL_OPTIONS[0].id);
                  }}
                  className="min-h-[38px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] px-3 text-[12.5px] font-medium text-[#FAF6F6] cursor-pointer"
                >
                  Zu SmolLM2 360M wechseln (250 MB)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearInterruptedModelLoad();
                    setInterruptedLoad({ interrupted: false, modelId: null });
                  }}
                  className="min-h-[38px] rounded-xl border border-white/[0.15] px-3 text-[12.5px] text-[#F4C4C4] hover:bg-white/[0.06] cursor-pointer"
                >
                  Hinweis schließen
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            {LOCAL_MODEL_OPTIONS.map((model) => {
              const selected = selectedModel === model.id;
              const isCached =
                cachedModelIds.includes(model.id) || installedMeta?.modelId === model.id;
              const isActive = loadedModelId === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => setSelectedModel(model.id)}
                  className={`w-full text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#B92531]/55 bg-[#A8202B]/[0.09]'
                      : 'border-white/[0.07] bg-[#07080B] hover:bg-[#12151E]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[14px] font-medium text-[#F0ECE6]">
                      {model.label}
                    </span>
                    <span className="text-[12px] tabular-nums text-[#9A9FA9]">
                      {isActive
                        ? 'Aktiv'
                        : isCached
                          ? 'Im Cache'
                          : `ca. ${model.sizeMB} MB`}
                    </span>
                  </div>
                  <div className="mt-1 text-[12.5px] text-[#8E95A2]">
                    {model.germanQuality} · {model.minRamNote}
                  </div>
                  <div className="mt-1 text-[12px] text-[#D8A972]">
                    {model.iPhoneWarning}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Transparent storage warning before downloading */}
          {!isSelectedCached && (
            <div className="rounded-xl border border-[#D69E4E]/25 bg-[#D69E4E]/10 px-3.5 py-2.5 text-[12.5px] text-[#F0C886]">
              Speicherbedarf vor dem Download: ca.{' '}
              <strong className="font-semibold">{selectedSpec.sizeMB} MB</strong>{' '}
              (einmalig mit WLAN empfohlen). Danach bleibt das Modell lokal gespeichert.
            </div>
          )}

          {installedMeta && (
            <div className="text-[12.5px] text-[#9A9FA9]">
              Gespeichertes Modell: <span className="text-[#E6E2DC]">{installedMeta.modelId}</span>{' '}
              · Version {installedMeta.version} · gespeichert am{' '}
              {new Intl.DateTimeFormat('de-DE').format(new Date(installedMeta.installedAt))}
            </div>
          )}

          {loadingProgress && (
            <div className="space-y-2">
              <div className="flex justify-between text-[12.5px] text-[#C8CCD4]">
                <span className="truncate pr-2">{loadingProgress.text}</span>
                <span className="tabular-nums shrink-0">{loadingProgress.percent} %</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-[#B92531] transition-all duration-200"
                  style={{ width: `${Math.max(2, Math.min(100, loadingProgress.percent))}%` }}
                />
              </div>
            </div>
          )}

          {loadError && (
            <div className="rounded-xl border border-[#D96B6B]/25 bg-[#D96B6B]/10 p-3 flex items-start gap-2 text-[13px] text-[#F2B5B5]">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{loadError}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleLoadModel(false)}
              disabled={
                !report?.hasWebGPU ||
                Boolean(loadingProgress) ||
                (!isOnline && !isSelectedCached) ||
                loadedModelId === selectedModel
              }
              className="min-h-[44px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-40 disabled:cursor-not-allowed px-4 inline-flex items-center gap-2 text-[13.5px] font-medium text-[#FAF6F6] transition-colors whitespace-nowrap cursor-pointer"
            >
              {loadingProgress ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {loadedModelId === selectedModel
                ? 'Modell ist aktiv'
                : isSelectedCached
                  ? 'Aus Cache aktivieren'
                  : `Herunterladen (ca. ${selectedSpec.sizeMB} MB)`}
            </button>

            {isSelectedCached && (
              <button
                type="button"
                onClick={() => void handleLoadModel(true)}
                disabled={!report?.hasWebGPU || Boolean(loadingProgress) || !isOnline}
                className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#101218] hover:bg-[#181C26] disabled:opacity-40 px-4 inline-flex items-center gap-2 text-[13.5px] text-[#E6E2DC] cursor-pointer whitespace-nowrap"
              >
                <RotateCw className="h-4 w-4" />
                Aktualisieren
              </button>
            )}

            {loadedModelId && (
              <button
                type="button"
                onClick={() => void handleUnload()}
                className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#101218] hover:bg-[#181C26] px-4 inline-flex items-center gap-2 text-[13.5px] text-[#E6E2DC] cursor-pointer whitespace-nowrap"
              >
                Entladen
              </button>
            )}

            {(isSelectedCached || loadedModelId) && (
              <button
                type="button"
                onClick={() => void handleDeleteModel()}
                disabled={Boolean(loadingProgress)}
                className="min-h-[44px] rounded-xl border border-[#D96B6B]/25 bg-[#D96B6B]/10 hover:bg-[#D96B6B]/18 disabled:opacity-40 px-4 inline-flex items-center gap-2 text-[13.5px] text-[#F2B5B5] cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-4 w-4" />
                Modell löschen
              </button>
            )}
          </div>
        </section>

        {/* Native iOS Blueprint */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#F2EFEA]">
                Technische Vorlage: Native iOS-App (iPhone 14 Pro)
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                Ohne Safari-Speicherlimit laufen dort 3B-Modelle lokal und schnell
                auf der Apple Silicon GPU / Neural Engine.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopySpec}
                className="min-h-[40px] rounded-xl border border-white/[0.1] bg-[#07080B] hover:bg-[#141720] px-3 inline-flex items-center gap-1.5 text-[12.5px] text-[#E6E2DC] cursor-pointer"
              >
                {copiedSpec ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#5BB890]" />
                    Kopiert
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Kopieren
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadSpec}
                className="min-h-[40px] rounded-xl border border-white/[0.1] bg-[#07080B] hover:bg-[#141720] px-3 inline-flex items-center gap-1.5 text-[12.5px] text-[#E6E2DC] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                TXT laden
              </button>
            </div>
          </div>

          <pre className="chat-scroll max-h-[320px] rounded-xl border border-white/[0.06] bg-[#050507] p-4 font-mono text-[12px] leading-[1.6] text-[#B8BDC7] whitespace-pre-wrap">
            {NATIVE_IOS_ARCHITECTURE_SPEC}
          </pre>
        </section>
      </div>
    </div>
  );
}
