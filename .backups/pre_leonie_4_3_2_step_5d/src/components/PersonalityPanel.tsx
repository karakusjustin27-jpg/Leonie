import { RotateCcw } from 'lucide-react';
import type { PersonalitySettings } from '../types/leonie';
import { DEFAULT_PERSONALITY } from '../utils/storage';

interface PersonalityPanelProps {
  settings: PersonalitySettings;
  onChange: (next: PersonalitySettings) => void;
}

export function PersonalityPanel({ settings, onChange }: PersonalityPanelProps) {
  const update = <K extends keyof PersonalitySettings>(
    key: K,
    value: PersonalitySettings[K]
  ) => {
    onChange({ ...settings, [key]: value });
  };

  const sliders: Array<{
    key: 'arrogance' | 'warmth' | 'sarcasm' | 'playfulness' | 'initiative';
    label: string;
    left: string;
    right: string;
    desc: string;
  }> = [
    {
      key: 'arrogance',
      label: 'Selbstbewusstsein & Arroganz',
      left: 'Bescheiden',
      right: 'Leicht überheblich',
      desc: 'Bestimmt, wie überzeugt und trocken Leonie ihre Meinung sagt.',
    },
    {
      key: 'warmth',
      label: 'Kühle vs. Wärme',
      left: 'Eher kühl',
      right: 'Herzlicher',
      desc: 'Bei ernsten Gesprächen wird Leonie automatisch sensibler und fürsorglicher.',
    },
    {
      key: 'sarcasm',
      label: 'Sarkasmus & Frechheit',
      left: 'Brav',
      right: 'Frech & provokant',
      desc: 'Wie oft sie dich neckt, trockene Kommentare bringt oder mal leicht gelangweilt wirkt.',
    },
    {
      key: 'playfulness',
      label: 'Verspieltheit & Verpeiltheit',
      left: 'Nüchtern',
      right: 'Naiv & albern',
      desc: 'Wie locker, manchmal leicht verwirrt oder witzig sie reagiert — ohne dumm zu sein.',
    },
    {
      key: 'initiative',
      label: 'Gesprächsinitiative',
      left: 'Reagiert nur',
      right: 'Führt Gespräche',
      desc: 'Wie oft sie eigene Themen vorschlägt oder echte Rückfragen stellt.',
    },
  ];

  return (
    <div className="chat-scroll flex-1 min-h-0 px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6 pb-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] font-semibold tracking-tight text-[#F2EFEA]">
              Persönlichkeit
            </h1>
            <p className="mt-1.5 text-[14.5px] leading-[1.6] text-[#989DA8]">
              Leonies Charakter bleibt über alle Gespräche konsistent. Alles wird
              sofort lokal gespeichert.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChange(DEFAULT_PERSONALITY)}
            className="min-h-[42px] rounded-xl border border-white/[0.09] bg-[#101218] hover:bg-[#181C26] px-3.5 inline-flex items-center gap-2 text-[13px] text-[#D8D3CC] whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Standardwerte
          </button>
        </div>

        {/* Trait sliders */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] divide-y divide-white/[0.06]">
          {sliders.map((s) => (
            <div key={s.key} className="p-4 sm:p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor={`slider-${s.key}`}
                  className="text-[14.5px] font-medium text-[#EDE9E4]"
                >
                  {s.label}
                </label>
                <span className="text-[13px] tabular-nums text-[#E58E96]">
                  {settings[s.key]} %
                </span>
              </div>
              <input
                id={`slider-${s.key}`}
                type="range"
                min={0}
                max={100}
                value={settings[s.key]}
                onChange={(e) => update(s.key, Number(e.target.value))}
                className="leonie-slider w-full"
              />
              <div className="flex justify-between text-[11.5px] text-[#6C727E]">
                <span>{s.left}</span>
                <span>{s.right}</span>
              </div>
              <p className="text-[12.5px] text-[#8E95A2]">{s.desc}</p>
            </div>
          ))}
        </section>

        {/* Behavior options */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0D12] p-5 space-y-5">
          <div className="space-y-2">
            <div className="text-[14.5px] font-medium text-[#EDE9E4]">
              Standard-Antwortlänge
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#07080B] border border-white/[0.06] p-1">
              {(
                [
                  { id: 'kurz', label: 'Kurz (schnell)' },
                  { id: 'normal', label: 'Ausgeglichen' },
                  { id: 'ausfuehrlich', label: 'Ausführlicher' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update('replyLength', opt.id)}
                  className={`min-h-[38px] rounded-lg px-2 text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    settings.replyLength === opt.id
                      ? 'bg-[#22262F] text-[#F0ECE6]'
                      : 'text-[#8E95A2] hover:text-[#D8D3CC]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[14.5px] font-medium text-[#EDE9E4]">
              Aktuelle Websuche (Online)
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#07080B] border border-white/[0.06] p-1">
              {(
                [
                  { id: 'auto', label: 'Automatisch' },
                  { id: 'on', label: 'Immer an' },
                  { id: 'off', label: 'Aus (schnell)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update('webSearchMode', opt.id)}
                  className={`min-h-[38px] rounded-lg px-2 text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    settings.webSearchMode === opt.id
                      ? 'bg-[#22262F] text-[#F0ECE6]'
                      : 'text-[#8E95A2] hover:text-[#D8D3CC]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4 cursor-pointer">
            <div>
              <div className="text-[14.5px] text-[#EDE9E2]">
                Wichtige Details automatisch merken
              </div>
              <div className="text-[12.5px] text-[#7E8592]">
                Läuft erst nach der Antwort im Hintergrund — bremst das Streaming nicht.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoMemory}
              onChange={(e) => update('autoMemory', e.target.checked)}
              className="h-5 w-5 accent-[#B92531] rounded cursor-pointer shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4 cursor-pointer">
            <div>
              <div className="text-[14.5px] text-[#EDE9E4]">
                Leonie darf Gespräche beginnen
              </div>
              <div className="text-[12.5px] text-[#7E8592]">
                Zeigt im leeren Chat einen echten Starter-Knopf für spontane Themenvorschläge.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoStarter}
              onChange={(e) => update('autoStarter', e.target.checked)}
              className="h-5 w-5 accent-[#B92531] rounded cursor-pointer shrink-0"
            />
          </label>
        </section>
      </div>
    </div>
  );
}
