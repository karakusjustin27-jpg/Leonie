import type { CustomVoiceStatus } from '../../types/leonie';

// Ranks installed system/iOS voices to prefer natural German female voices (de-DE).
const PREFERRED_FEMALE_NAMES = [
  'anna (erweitert)',
  'anna (premium)',
  'anna',
  'helena (erweitert)',
  'helena',
  'petra (erweitert)',
  'petra',
  'katja',
  'vicki',
  'marlene',
  'sandy',
  'shelley',
  'flo',
  'sarah',
  'amélie',
  'amelie',
  'hedda',
  'marie',
  'siri',
  'female',
  'weiblich',
];

const MALE_HINTS = [
  'markus',
  'martin',
  'yannick',
  'viktor',
  'conrad',
  'stefan',
  'klaus',
  'hans',
  'eddy',
  'reed',
  'rocko',
  'grandpa',
  'male',
  'männlich',
];

export function scoreGermanVoice(voice: SpeechSynthesisVoice): number {
  const lang = (voice.lang || '').toLowerCase();
  const name = (voice.name || '').toLowerCase();

  let score = 0;
  if (lang === 'de-de' || lang === 'de_de') score += 100;
  else if (lang.startsWith('de')) score += 60;
  else return -1000;

  if (name.includes('premium')) score += 45;
  if (name.includes('erweitert') || name.includes('enhanced')) score += 35;
  if (name.includes('siri') || name.includes('natural')) score += 30;
  if (name.includes('google deutsch')) score += 18;

  for (let i = 0; i < PREFERRED_FEMALE_NAMES.length; i++) {
    if (name.includes(PREFERRED_FEMALE_NAMES[i])) {
      score += 55 - Math.min(i, 25);
      break;
    }
  }

  for (const male of MALE_HINTS) {
    if (name.includes(male)) {
      score -= 80;
      break;
    }
  }

  // Prefer local voices on iOS Safari for instant offline synthesis
  if (voice.localService) score += 8;

  return score;
}

export function getSortedGermanVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return voices
    .filter((v) => (v.lang || '').toLowerCase().startsWith('de'))
    .sort((a, b) => scoreGermanVoice(b) - scoreGermanVoice(a));
}

export function pickBestGermanFemaleVoice(
  voices: SpeechSynthesisVoice[],
  preferredURI?: string
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;

  if (preferredURI) {
    const exact = voices.find((v) => v.voiceURI === preferredURI);
    if (exact) return exact;
  }

  const german = getSortedGermanVoices(voices);
  if (german.length > 0) return german[0];

  return null;
}

// Strips markdown & URLs so spoken output sounds natural instead of reading asterisks or links.
export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Codebeispiel ausgelassen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_~#>]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Separate provider architecture for a future authorized custom female voice.
export async function fetchCustomVoiceStatus(): Promise<CustomVoiceStatus> {
  try {
    const res = await fetch('/api/voice/custom/status');
    if (!res.ok) throw new Error('status');
    return (await res.json()) as CustomVoiceStatus;
  } catch {
    return {
      configured: false,
      provider: 'Nicht erreichbar',
      note: 'Der Status des eigenen Sprachdienstes kann gerade (offline oder ohne Server) nicht geprüft werden. Die kostenlose Gerätestimme funktioniert unabhängig davon.',
      requirements: [
        'Schriftliche Einwilligung der aufgenommenen Person',
        '10–30 Minuten saubere Mono-Sprachaufnahme (WAV/FLAC, 48 kHz)',
        'Serverseitige Anbindung über CUSTOM_VOICE_API_URL und CUSTOM_VOICE_API_KEY',
      ],
    };
  }
}
