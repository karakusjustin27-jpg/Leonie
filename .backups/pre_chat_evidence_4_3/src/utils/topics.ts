import type { MemoryCategory, MemoryItem } from '../types/leonie';

export interface TopicSuggestion {
  label: string;
  prompt: string;
}

export const TOPIC_SUGGESTIONS: TopicSuggestion[] = [
  {
    label: 'Alltag',
    prompt: 'Na, erzähl mal — wie würdest du meinen heutigen Tag auf den Kopf stellen, wenn du könntest?',
  },
  {
    label: 'Musik',
    prompt: 'Welcher Musikgeschmack ist für dich eigentlich komplett unrettbar? Und was geht immer?',
  },
  {
    label: 'Filme',
    prompt: 'Nenn mir einen Film, den alle feiern, du aber heimlich überbewertet findest.',
  },
  {
    label: 'Autos',
    prompt: 'Wenn du dir spontan ein Auto aussuchen müsstest — eher klassisch, vernünftig oder komplett unvernünftig?',
  },
  {
    label: 'Reisen',
    prompt: 'Mal ehrlich: Stadt, Strand oder irgendwohin, wo dich keiner kennt?',
  },
  {
    label: 'Geld',
    prompt: 'Was ist die dümmste kleine Ausgabe, die trotzdem jeder ständig macht?',
  },
  {
    label: 'Wissenschaft',
    prompt: 'Erzähl mir einen schrägen Fakt aus der Wissenschaft, der kurz klingt, als wär er erfunden.',
  },
  {
    label: 'Geschichte',
    prompt: 'In welcher historischen Epoche hättest du es keine drei Tage ausgehalten?',
  },
  {
    label: 'Beziehungen',
    prompt: 'Was ist deiner Meinung nach eine unterschätzte Red Flag beim Daten?',
  },
  {
    label: 'Trockener Witz',
    prompt: 'Hau mal einen trockenen Witz raus. Wehe, der ist komplett schlecht.',
  },
];

// Normalize German numbers ("1.250,50" -> "1250.50", "4,5" -> "4.5")
function normalizeGermanNumbers(expr: string): string {
  // Replace thousands-separated numbers like 1.250,50 or 12.000
  let out = expr.replace(/\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\b/g, (match) =>
    match.replace(/\./g, '').replace(',', '.')
  );
  // Replace decimal comma with dot
  out = out.replace(/(\d),(\d)/g, '$1.$2');
  return out;
}

export interface MathEvaluation {
  ok: true;
  expression: string;
  formatted: string;
  value: number;
}

export interface MathError {
  ok: false;
  error: string;
}

// Safe recursive-descent arithmetic parser — ZERO eval(), ZERO new Function().
// Supports: + - * / ^ ( ) unary - percentages (20% von 150, 100 + 19%, 200 - 15%, 50%)
// German/English decimals, word operators ("mal", "geteilt durch", "plus", "minus", "hoch"), sqrt.
export function evaluateSafeMath(input: string): MathEvaluation | MathError | null {
  const original = input.trim();
  if (!original) return null;

  let text = original
    .toLowerCase()
    .replace(/^(?:hey\s+leonie[,!\s]*)?(?:kannst du\s+)?(?:wie viel ist|was ist|was ergibt|rechne mal|rechne bitte|rechne|berechne mal|berechne bitte|berechne)\s+/i, '')
    .replace(/\s*(?:bitte|mal|aus)?\s*[=?]+\s*$/i, '')
    .replace(/\s+bitte\s*$/i, '')
    .trim();

  if (!text) return null;

  // Handle "20% von 150" / "15 prozent von 80,5"
  const pctOfMatch = text.match(
    /^([+-]?\d+(?:[.,]\d+)?(?:\.\d{3})*)\s*(?:%|prozent)\s+von\s+([+-]?\d+(?:[.,]\d+)?(?:\.\d{3})*)$/i
  );
  if (pctOfMatch) {
    const pct = Number(normalizeGermanNumbers(pctOfMatch[1]));
    const base = Number(normalizeGermanNumbers(pctOfMatch[2]));
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = (pct / 100) * base;
      return {
        ok: true,
        expression: `${pctOfMatch[1]} % von ${pctOfMatch[2]}`,
        value: val,
        formatted: new Intl.NumberFormat('de-DE', { maximumFractionDigits: 6 }).format(val),
      };
    }
  }

  // Handle German wording
  text = normalizeGermanNumbers(text)
    .replace(/wurzel\s+(?:aus\s+)?/g, 'sqrt')
    .replace(/√\s*/g, 'sqrt')
    .replace(/geteilt\s+durch/g, '/')
    .replace(/\bdurch\b/g, '/')
    .replace(/\bmal\b/g, '*')
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\bhoch\b/g, '^')
    .replace(/\bprozent\b/g, '%')
    .replace(/×/g, '*')
    .replace(/·/g, '*')
    .replace(/÷/g, '/')
    .replace(/:/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/\s+/g, '');

  // Must look strictly like math (digits + at least one operator/percent/sqrt)
  if (!/^(?:sqrt|[0-9.+\-*/^()%]){2,100}$/.test(text)) return null;
  if (!/[+\-*/^%]|sqrt/.test(text)) return null;
  // Avoid triggering on dates like "25.12.2026" or plain phone numbers
  if (/\d+\.\d+\.\d+/.test(text)) return null;

  let pos = 0;
  const peek = () => text[pos] ?? '';
  const peekSlice = (n: number) => text.slice(pos, pos + n);
  const consume = () => text[pos++] ?? '';

  function parseNumberWithOptionalPercent(): { value: number; isPercent: boolean } {
    let str = '';
    while (/[0-9.]/.test(peek())) str += consume();
    if (!str || str === '.' || (str.match(/\./g)?.length ?? 0) > 1) {
      throw new Error('syntax');
    }
    const num = Number(str);
    if (!Number.isFinite(num)) throw new Error('syntax');
    if (peek() === '%') {
      consume();
      return { value: num, isPercent: true };
    }
    return { value: num, isPercent: false };
  }

  function parsePrimary(): { value: number; isPercent: boolean } {
    if (peekSlice(4) === 'sqrt') {
      pos += 4;
      const inner = parseUnary();
      if (inner.value < 0) throw new Error('sqrt_neg');
      return { value: Math.sqrt(inner.value), isPercent: false };
    }
    if (peek() === '(') {
      consume();
      const val = parseExpr();
      if (consume() !== ')') throw new Error('paren');
      if (peek() === '%') {
        consume();
        return { value: val, isPercent: true };
      }
      return { value: val, isPercent: false };
    }
    return parseNumberWithOptionalPercent();
  }

  function parseUnary(): { value: number; isPercent: boolean } {
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    if (peek() === '-') {
      consume();
      const res = parseUnary();
      return { value: -res.value, isPercent: res.isPercent };
    }
    return parsePrimary();
  }

  function parsePower(): { value: number; isPercent: boolean } {
    const base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      const baseVal = base.isPercent ? base.value / 100 : base.value;
      const expVal = exp.isPercent ? exp.value / 100 : exp.value;
      const val = Math.pow(baseVal, expVal);
      if (!Number.isFinite(val)) throw new Error('overflow');
      return { value: val, isPercent: false };
    }
    return base;
  }

  function parseTerm(): number {
    const first = parsePower();
    let val = first.isPercent ? first.value / 100 : first.value;
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const rightNode = parsePower();
      const right = rightNode.isPercent ? rightNode.value / 100 : rightNode.value;
      if (op === '/' && right === 0) throw new Error('div0');
      val = op === '*' ? val * right : val / right;
    }
    return val;
  }

  function parseExpr(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      // Special natural percentage handling for "100 + 19%" or "200 - 15%"
      const savedPos = pos;
      const candidate = parsePower();
      const nextCh = peek();
      if (candidate.isPercent && (nextCh === '' || nextCh === '+' || nextCh === '-' || nextCh === ')')) {
        const delta = val * (candidate.value / 100);
        val = op === '+' ? val + delta : val - delta;
      } else {
        pos = savedPos;
        const right = parseTerm();
        val = op === '+' ? val + right : val - right;
      }
    }
    return val;
  }

  try {
    const result = parseExpr();
    if (pos !== text.length || !Number.isFinite(result)) return null;
    // Clean floating point noise like 0.30000000000000004
    const cleanVal = Math.abs(result) < 1e-12 ? 0 : Number(result.toPrecision(12));
    const formatted = new Intl.NumberFormat('de-DE', {
      maximumFractionDigits: 6,
    }).format(cleanVal);
    return {
      ok: true,
      expression: original.replace(/[=?]+$/, '').trim(),
      value: cleanVal,
      formatted,
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'div0') {
      return { ok: false, error: 'Durch 0 kann man nicht teilen — auch offline nicht.' };
    }
    if (err instanceof Error && err.message === 'sqrt_neg') {
      return { ok: false, error: 'Aus einer negativen Zahl ziehe ich keine reelle Wurzel.' };
    }
    return null;
  }
}

// Conservative explicit German local memory extractor (for offline mode — never invents facts!)
export function extractLocalOfflineMemory(
  input: string,
  existing: MemoryItem[]
): { content: string; category: MemoryCategory } | null {
  const trimmed = input.trim();
  if (trimmed.length < 8 || trimmed.length > 220) return null;

  const patterns: Array<{ re: RegExp; category: MemoryCategory; format: (m: RegExpMatchArray) => string }> = [
    {
      re: /^(?:merke dir|merk dir|vergiss nicht|speichere)[:\s]+(.{4,140})$/i,
      category: 'Sonstiges',
      format: (m) => m[1].trim().replace(/[.!]+$/, ''),
    },
    {
      re: /\bich heiße\s+([A-ZÄÖÜa-zäöüß-]{2,30})/i,
      category: 'Persönlich',
      format: (m) => `Heißt ${m[1].trim()}`,
    },
    {
      re: /\bmein name ist\s+([A-ZÄÖÜa-zäöüß-]{2,30})/i,
      category: 'Persönlich',
      format: (m) => `Heißt ${m[1].trim()}`,
    },
    {
      re: /\bich wohne in\s+([A-ZÄÖÜa-zäöüß\s-]{2,35}?)(?:[.,!?]|$)/i,
      category: 'Persönlich',
      format: (m) => `Wohnt in ${m[1].trim()}`,
    },
    {
      re: /\bich fahre (?:ein(?:en)?|das|den)\s+([A-ZÄÖÜa-zäöüß0-9\s-]{2,40}?)(?:[.,!?]|$)/i,
      category: 'Autos & Reisen',
      format: (m) => `Fährt ${m[1].trim()}`,
    },
    {
      re: /\bich arbeite als\s+([A-ZÄÖÜa-zäöüß\s-]{3,40}?)(?:[.,!?]|$)/i,
      category: 'Geld & Job',
      format: (m) => `Arbeitet als ${m[1].trim()}`,
    },
  ];

  for (const p of patterns) {
    const match = trimmed.match(p.re);
    if (!match) continue;
    const content = p.format(match).slice(0, 140);
    if (content.length < 4) continue;
    const exists = existing.some(
      (item) => item.content.trim().toLowerCase() === content.toLowerCase()
    );
    if (exists) return null;
    return { content, category: p.category };
  }
  return null;
}

export interface OfflineToolResult {
  handled: boolean;
  text: string;
  savedMemory?: { content: string; category: MemoryCategory };
}

// Honest, deterministic offline helpers — NEVER pretends to be an AI model.
export function runDeterministicOfflineTool(
  input: string,
  memories: MemoryItem[],
  hasCachedLocalModel = false
): OfflineToolResult {
  const lower = input.toLowerCase().trim();

  // Explicit math calculation first so "was ist 12 mal 4" always triggers calculator
  const math = evaluateSafeMath(input);
  if (math) {
    if (math.ok) {
      return {
        handled: true,
        text: `Lokal berechnet: ${math.formatted}`,
      };
    }
    return {
      handled: true,
      text: math.error,
    };
  }

  // Time
  if (/(wie spät|uhrzeit|welche uhrzeit|wie viel uhr)/.test(lower)) {
    const now = new Intl.DateTimeFormat('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
    return {
      handled: true,
      text: `Lokale Systemzeit: Es ist gerade ${now} Uhr.`,
    };
  }

  // Date
  if (/(welcher tag|welches datum|heute für ein tag|datum heute)/.test(lower)) {
    const today = new Intl.DateTimeFormat('de-DE', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
    return {
      handled: true,
      text: `Lokales Datum: Heute ist ${today}.`,
    };
  }

  // Memory lookup
  if (/(was weißt du über mich|meine erinnerungen|was hast du dir gemerkt|gespeicherte infos)/.test(lower)) {
    if (memories.length === 0) {
      return {
        handled: true,
        text: 'Lokales Gedächtnis: Aktuell sind noch keine Erinnerungen gespeichert.',
      };
    }
    const list = memories
      .slice(0, 14)
      .map((m) => `• ${m.content} (${m.category})`)
      .join('\n');
    return {
      handled: true,
      text: `Lokales Gedächtnis (${memories.length} Einträge):\n${list}`,
    };
  }

  // Explicit local memory save
  const maybeMemory = extractLocalOfflineMemory(input, memories);
  if (maybeMemory) {
    return {
      handled: true,
      text: `Okay, hab ich mir lokal gemerkt: „${maybeMemory.content}“. (Bleibt auch ohne Internet gespeichert.)`,
      savedMemory: maybeMemory,
    };
  }

  // Keyword match against local memories
  if (memories.length > 0 && /(erinner|gemerkt|gespeichert|weißt du noch|mein auto|wo wohne|wie heiße)/.test(lower)) {
    const words = lower
      .split(/\s+/)
      .map((w) => w.replace(/[^a-zäöüß0-9]/gi, ''))
      .filter(
        (w) =>
          w.length >= 4 &&
          !['erinnerst', 'erinner', 'gemerkt', 'gespeichert', 'weißt', 'noch', 'über', 'mich', 'mein', 'meine', 'wohne', 'heiße'].includes(w)
      );
    const matches =
      lower.includes('mein auto')
        ? memories.filter((m) => m.category === 'Autos & Reisen' || /auto|golf|bmw|audi|mercedes|fährt/i.test(m.content))
        : lower.includes('wo wohne')
          ? memories.filter((m) => /wohnt|wohnort|stadt|aus /i.test(m.content))
          : lower.includes('wie heiße')
            ? memories.filter((m) => /heißt|name/i.test(m.content))
            : memories.filter((m) => words.some((w) => m.content.toLowerCase().includes(w)));
    if (matches.length > 0) {
      return {
        handled: true,
        text: `Passend im lokalen Gedächtnis gefunden:\n${matches
          .slice(0, 6)
          .map((m) => `• ${m.content}`)
          .join('\n')}`,
      };
    }
  }

  const hint = hasCachedLocalModel
    ? 'Ein lokales Modell liegt im Cache — öffne „Offline & iOS“ und tippe auf „Aus Cache aktivieren“, um frei offline weiterzuschreiben.'
    : 'Öffne „Offline & iOS“, um die Kompatibilität deines Geräts zu prüfen oder ein kompaktes lokales WebGPU-Modell zu laden.';

  return {
    handled: false,
    text: `Keine lokale KI verfügbar: Du bist gerade offline und es ist kein lokales Sprachmodell aktiv. ${hint} Direkt offline funktionieren schon jetzt: Rechnungen (auch Prozent, Kommazahlen, „20% von 150“), Uhrzeit, Datum, dein Chatverlauf und deine Erinnerungen.`,
  };
}
