import { useEffect, useState } from 'react';
import {
  Info,
  Mic,
  Play,
  Square,
  Volume2,
  ShieldCheck,
} from 'lucide-react';
import type { CustomVoiceStatus, VoiceSettings } from '../types/leonie';
import { fetchCustomVoiceStatus } from '../services/voice/voiceProvider';

interface VoicePanelProps {
  settings: VoiceSettings;
  onChange: (next: VoiceSettings) => void;
  germanVoices: SpeechSynthesisVoice[];
  activeVoice: SpeechSynthesisVoice | null;
  ttsSupported: boolean;
  sttSupported: boolean;
  hasBrowserSTT?: boolean;
  serverAudioAvailable?: boolean | null;
  isLoadingAudio?: boolean;
  wakeWordStatus: 'idle' | 'listening' | 'blocked' | 'unsupported';
  isSpeaking: boolean;
  onTestVoice: () => void;
  onStopVoice: () => void;
}

export function VoicePanel({
  settings,
  onChange,
  germanVoices,
  activeVoice,
  ttsSupported,
  sttSupported,
  hasBrowserSTT = false,
  serverAudioAvailable = null,
  isLoadingAudio = false,
  wakeWordStatus,
  isSpeaking,
  onTestVoice,
  onStopVoice,
}: VoicePanelProps) {
  const [customStatus, setCustomStatus] = useState<CustomVoiceStatus | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCustomVoiceStatus().then((st) => {
      if (active) setCustomStatus(st);
    });
    return () => {
      active = false;
    };
  }, []);

  const update = <K extends keyof VoiceSettings>(key: K, value: VoiceSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  const wakeLabel =
    wakeWordStatus === 'listening'
      ? 'Aktiv (solange diese App offen ist)'
      : wakeWordStatus === 'blocked'
        ? 'Mikrofonzugriff wurde blockiert'
        : wakeWordStatus === 'unsupported'
          ? 'In diesem Browser nicht verfügbar'
          : 'Ausgeschaltet';

  return (
    <div className="chat-scroll flex-1 min-h-0 px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-8 pb-8">
        <div>
          <h1 className="font-display text-[26px] font-semibold tracking-tight text-[#F2EFEA]">
            Stimme & Weckwort
          </h1>
          <p className="mt-1.5 text-[14.5px] leading-[1.6] text-[#989DA8]">
            Kostenlose deutsche Sprachausgabe über die Stimmen deines Geräts,
            Spracheingabe und eine sauber getrennte Architektur für eine spätere
            eigene Stimme.
          </p>
        </div>

        {/* Free German device voice */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#F2EFEA] flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-[#D93848]" />
                Standard-Stimme (Kostenlos, lokal)
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                {ttsSupported
                  ? activeVoice
                    ? `Aktiv: ${activeVoice.name} (${activeVoice.lang})`
                    : 'Es wurde noch keine deutsche Stimme gefunden.'
                  : 'Sprachausgabe wird von diesem Browser nicht unterstützt.'}
              </p>
            </div>

            <button
              type="button"
              onClick={isSpeaking || isLoadingAudio ? onStopVoice : onTestVoice}
              disabled={!ttsSupported}
              className="min-h-[44px] rounded-xl bg-[#A8202B] hover:bg-[#C02835] disabled:opacity-40 px-4 inline-flex items-center gap-2 text-[13.5px] font-medium text-[#FAF6F6] transition-colors whitespace-nowrap cursor-pointer"
            >
              {isSpeaking || isLoadingAudio ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  {isLoadingAudio ? 'Lädt …' : 'Stopp'}
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Stimme testen
                </>
              )}
            </button>
          </div>

          <div className="space-y-2 border-t border-white/[0.06] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="text-[#C8CCD4]">Sprachausgabe-Modus</span>
              <span className="text-[12px] text-[#787F8C]">
                {serverAudioAvailable === true
                  ? 'Online-HD verfügbar'
                  : serverAudioAvailable === false
                    ? 'Nur Gerätestimme verfügbar'
                    : 'Wird geprüft …'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#07080B] p-1 border border-white/[0.06]">
              {(
                [
                  { id: 'auto', label: 'Automatisch' },
                  { id: 'device', label: 'Gerät' },
                  { id: 'server', label: 'Online-HD' },
                ] as const
              ).map((opt) => {
                const active = (settings.ttsMode ?? 'auto') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update('ttsMode', opt.id)}
                    className={`min-h-[40px] rounded-lg px-2 text-[12.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#A8202B] text-[#FAF6F6]'
                        : 'text-[#989DA8] hover:text-[#F2EFEA] hover:bg-white/[0.04]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[12px] text-[#787F8C] leading-[1.5]">
              „Gerät“ ist kostenlos und funktioniert offline. „Automatisch“ nutzt auf dem iPhone die natürliche, situationsabhängige Online-HD-Stimme (klarer ohne Roboterklang), solange keine erweiterte iOS-Stimme gewählt wurde.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="leonie-voice-select" className="text-[13px] text-[#C8CCD4]">
              Deutsche Stimme auswählen
            </label>
            <select
              id="leonie-voice-select"
              value={settings.voiceURI}
              onChange={(e) => update('voiceURI', e.target.value)}
              disabled={!ttsSupported || germanVoices.length === 0}
              className="w-full min-h-[44px] rounded-xl border border-white/[0.09] bg-[#07080B] px-3.5 text-[14.5px] text-[#F2EFEA] focus:outline-none focus:border-[#B92531]/60 disabled:opacity-50"
            >
              <option value="">Automatisch (beste weibliche de-DE Stimme)</option>
              {germanVoices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} · {v.lang}
                  {v.localService ? ' · lokal' : ''}
                </option>
              ))}
            </select>
            <p className="text-[12px] text-[#787F8C] leading-[1.5]">
              iPhone-Tipp: Unter <span className="text-[#B8BDC7]">Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen → Deutsch</span> kannst du bessere Stimmen wie „Anna (Erweitert)“ oder „Helena (Erweitert)“ kostenlos laden.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3 pt-1">
            <label className="space-y-2 block">
              <div className="flex justify-between text-[13px]">
                <span className="text-[#C8CCD4]">Lautstärke</span>
                <span className="tabular-nums text-[#9A9FA9]">
                  {Math.round(settings.volume * 100)} %
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.volume}
                onChange={(e) => update('volume', Number(e.target.value))}
                className="leonie-slider w-full"
              />
            </label>

            <label className="space-y-2 block">
              <div className="flex justify-between text-[13px]">
                <span className="text-[#C8CCD4]">Tempo</span>
                <span className="tabular-nums text-[#9A9FA9]">
                  {settings.rate.toFixed(2).replace('.', ',')}×
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.4}
                step={0.05}
                value={settings.rate}
                onChange={(e) => update('rate', Number(e.target.value))}
                className="leonie-slider w-full"
              />
            </label>

            <label className="space-y-2 block">
              <div className="flex justify-between text-[13px]">
                <span className="text-[#C8CCD4]">Tonhöhe</span>
                <span className="tabular-nums text-[#9A9FA9]">
                  {settings.pitch.toFixed(2).replace('.', ',')}
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.25}
                step={0.02}
                value={settings.pitch}
                onChange={(e) => update('pitch', Number(e.target.value))}
                className="leonie-slider w-full"
              />
            </label>
          </div>

          <label className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4 cursor-pointer">
            <div>
              <div className="text-[14.5px] text-[#EDE9E2]">
                Antworten automatisch vorlesen
              </div>
              <div className="text-[12.5px] text-[#7E8592]">
                Liest jede neue Antwort von Leonie direkt nach dem Empfang vor.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoSpeak}
              onChange={(e) => update('autoSpeak', e.target.checked)}
              className="h-5 w-5 accent-[#B92531] rounded cursor-pointer shrink-0"
            />
          </label>
        </section>

        {/* Wake-Word Section */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-[16px] font-semibold text-[#F2EFEA] flex items-center gap-2">
                <Mic className="h-4 w-4 text-[#D93848]" />
                Weckwörter (Vordergrund)
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                Erkennt: „Leonie“, „Hey Leonie“, „Leo“, „Hey Leo“
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.wakeWordEnabled}
              disabled={!sttSupported}
              onChange={(e) => update('wakeWordEnabled', e.target.checked)}
              aria-label="Weckwort-Erkennung aktivieren"
              className="h-5 w-5 mt-1 accent-[#B92531] rounded cursor-pointer shrink-0 disabled:opacity-40"
            />
          </div>

          <div className="space-y-2 border-t border-white/[0.06] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="text-[#C8CCD4]">Spracherkennung-Modus</span>
              <span className="text-[12px] text-[#787F8C]">
                {hasBrowserSTT ? 'Browser-Diktat vorhanden' : 'Nutzt Aufnahme + Server'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#07080B] p-1 border border-white/[0.06]">
              {(
                [
                  { id: 'auto', label: 'Automatisch' },
                  { id: 'device', label: 'Gerät' },
                  { id: 'server', label: 'Server (iPhone)' },
                ] as const
              ).map((opt) => {
                const active = (settings.sttMode ?? 'auto') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update('sttMode', opt.id)}
                    className={`min-h-[40px] rounded-lg px-2 text-[12.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#A8202B] text-[#FAF6F6]'
                        : 'text-[#989DA8] hover:text-[#F2EFEA] hover:bg-white/[0.04]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[12px] text-[#787F8C] leading-[1.5]">
              „Server (iPhone)“ nimmt Audio direkt auf und erkennt Deutsch zuverlässig auch in Safari, PWAs oder wenn die Browser-Diktierfunktion blockiert ist.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] border-t border-white/[0.06] pt-3.5">
            <span className="text-[#9A9FA9]">Status: {wakeLabel}</span>
            <select
              value={settings.wakeWordAction}
              onChange={(e) =>
                update('wakeWordAction', e.target.value as 'voice-mode' | 'focus-chat')
              }
              className="min-h-[40px] rounded-xl border border-white/[0.09] bg-[#07080B] px-3 text-[13px] text-[#E6E2DC]"
            >
              <option value="voice-mode">Sprachmodus starten</option>
              <option value="focus-chat">Eingabe öffnen</option>
            </select>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#07080B] p-3.5 flex items-start gap-2.5 text-[12.5px] leading-[1.55] text-[#989DA8]">
            <Info className="h-4 w-4 text-[#D93848] shrink-0 mt-0.5" />
            <span>
              Einschränkung in iOS Safari / PWA: Solange die App geschlossen oder
              das iPhone gesperrt ist, verbietet Apple dauerhaftes Mithören im
              Hintergrund komplett. Die Weckwort-Erkennung läuft hier deshalb ehrlich
              nur dann, wenn Leonie geöffnet und sichtbar ist.
            </span>
          </div>
        </section>

        {/* Separate future custom voice architecture */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#F2EFEA] flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#8E95A2]" />
                Eigene weibliche Stimme (Vorbereitet)
              </h2>
              <p className="mt-1 text-[13px] text-[#8E95A2]">
                Sauber getrennt von der kostenlosen Standard-Stimme.
              </p>
            </div>
            <span className="text-[12px] text-[#989DA8] whitespace-nowrap">
              {customStatus?.configured ? 'Verbunden' : 'Nicht aktiv'}
            </span>
          </div>

          <p className="text-[13.5px] leading-[1.58] text-[#A6ABB5]">
            {customStatus?.note ||
              'Die Schnittstelle für eine zukünftige eigene Stimme auf Basis einer autorisierten Aufnahme ist vorbereitet, aber noch nicht mit einem externen Dienst verbunden.'}
          </p>

          <ul className="space-y-1.5 text-[13px] text-[#8E95A2] pl-4 list-disc marker:text-[#B92531]/70">
            {(
              customStatus?.requirements ?? [
                'Schriftliche Einwilligung der aufgenommenen Person',
                '10–30 Minuten saubere Mono-Sprachaufnahme (WAV/FLAC, 48 kHz)',
                'Serverseitige Anbindung über CUSTOM_VOICE_API_URL und CUSTOM_VOICE_API_KEY',
              ]
            ).map((req, idx) => (
              <li key={idx}>{req}</li>
            ))}
          </ul>

          <p className="text-[12px] text-[#6C727E] pt-1">
            Kostenhinweis: Externe Voice-Cloning-Dienste sind in der Regel kostenpflichtig
            (oder erfordern einen eigenen Server). Die Standard-Stimme oben bleibt dauerhaft
            kostenlos.
          </p>
        </section>
      </div>
    </div>
  );
}
