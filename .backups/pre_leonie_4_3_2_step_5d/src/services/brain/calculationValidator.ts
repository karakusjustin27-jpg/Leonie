/**
 * LEONIE 4.3.2 – Deterministic Calculation & SI Dimensional Validator
 *
 * Pure, side-effect-free validator (no eval(), no new Function(), no network calls).
 * Canonical SI base dimensions: { kg, m, s, A, K, mol, cd }.
 * Volume is NEVER a base dimension: 1 L = 1 dm³ = 10⁻³ m³.
 *
 * Validates all 5 calculation dimensions separately:
 *   formula | substitution | steps | units | result
 * Never auto-passes recognized formulas or short numeric results without proof.
 */

import type {
  EvidenceErrorOrigin,
  EvidenceValidationVerdict,
  ValidationCheckDetail,
} from '../../types/competence';

export interface SiDims {
  kg: number;
  m: number;
  s: number;
  A: number;
  K: number;
  mol: number;
  cd: number;
}

export interface UnitSpec {
  factor: number; // multiplicative factor to canonical SI base unit
  dims: SiDims;
  affineCelsius?: boolean;
}

export interface QuantitySi {
  value: number; // original numeric value in given unit
  siValue: number; // converted to canonical SI base units
  unitRaw: string;
  dims: SiDims;
  affineCelsius: boolean;
}

export interface CalculationValidationResult {
  detected: boolean;
  verdict: EvidenceValidationVerdict;
  errorOrigin?: EvidenceErrorOrigin;
  modelName?: string;
  checks: ValidationCheckDetail[];
  reasonDe: string;
  validatedScore?: number; // Defined ONLY when verdict === 'valid'
  mistakeDe?: string;
  correctionDe?: string;
}

export function zeroDims(): SiDims {
  return { kg: 0, m: 0, s: 0, A: 0, K: 0, mol: 0, cd: 0 };
}

export function cloneDims(d: SiDims): SiDims {
  return { ...d };
}

export function addDims(a: SiDims, b: SiDims, sign = 1): SiDims {
  return {
    kg: a.kg + sign * b.kg,
    m: a.m + sign * b.m,
    s: a.s + sign * b.s,
    A: a.A + sign * b.A,
    K: a.K + sign * b.K,
    mol: a.mol + sign * b.mol,
    cd: a.cd + sign * b.cd,
  };
}

export function scaleDims(a: SiDims, exp: number): SiDims {
  return {
    kg: a.kg * exp,
    m: a.m * exp,
    s: a.s * exp,
    A: a.A * exp,
    K: a.K * exp,
    mol: a.mol * exp,
    cd: a.cd * exp,
  };
}

export function dimsEqual(a: SiDims, b: SiDims): boolean {
  return (
    a.kg === b.kg &&
    a.m === b.m &&
    a.s === b.s &&
    a.A === b.A &&
    a.K === b.K &&
    a.mol === b.mol &&
    a.cd === b.cd
  );
}

export function formatDims(d: SiDims): string {
  const keys: Array<keyof SiDims> = ['kg', 'm', 's', 'A', 'K', 'mol', 'cd'];
  const parts: string[] = [];
  for (const k of keys) {
    const e = d[k];
    if (e === 0) continue;
    parts.push(e === 1 ? k : `${k}^${e}`);
  }
  return parts.length > 0 ? parts.join('·') : '1';
}

const makeUnit = (factor: number, dims: Partial<SiDims>, affineCelsius = false): UnitSpec => ({
  factor,
  dims: { ...zeroDims(), ...dims },
  ...(affineCelsius ? { affineCelsius: true } : {}),
});

// Exact SI definitions and conversions (1 L = 1 dm³ = 10^-3 m³)
const UNIT_TABLE: Record<string, UnitSpec> = {
  // Dimensionless / percent handled separately when needed
  '1': makeUnit(1, {}),
  // Length
  m: makeUnit(1, { m: 1 }),
  km: makeUnit(1e3, { m: 1 }),
  dm: makeUnit(1e-1, { m: 1 }),
  cm: makeUnit(1e-2, { m: 1 }),
  mm: makeUnit(1e-3, { m: 1 }),
  um: makeUnit(1e-6, { m: 1 }),
  'µm': makeUnit(1e-6, { m: 1 }),
  nm: makeUnit(1e-9, { m: 1 }),
  // Volume (SI derived from m³: 1 L = 10^-3 m³)
  l: makeUnit(1e-3, { m: 3 }),
  L: makeUnit(1e-3, { m: 3 }),
  mL: makeUnit(1e-6, { m: 3 }),
  ml: makeUnit(1e-6, { m: 3 }),
  uL: makeUnit(1e-9, { m: 3 }),
  'µL': makeUnit(1e-9, { m: 3 }),
  ul: makeUnit(1e-9, { m: 3 }),
  dL: makeUnit(1e-4, { m: 3 }),
  cL: makeUnit(1e-5, { m: 3 }),
  // Mass
  kg: makeUnit(1, { kg: 1 }),
  g: makeUnit(1e-3, { kg: 1 }),
  mg: makeUnit(1e-6, { kg: 1 }),
  ug: makeUnit(1e-9, { kg: 1 }),
  'µg': makeUnit(1e-9, { kg: 1 }),
  t: makeUnit(1e3, { kg: 1 }),
  // Time
  s: makeUnit(1, { s: 1 }),
  sec: makeUnit(1, { s: 1 }),
  sek: makeUnit(1, { s: 1 }),
  ms: makeUnit(1e-3, { s: 1 }),
  us: makeUnit(1e-6, { s: 1 }),
  'µs': makeUnit(1e-6, { s: 1 }),
  ns: makeUnit(1e-9, { s: 1 }),
  min: makeUnit(60, { s: 1 }),
  h: makeUnit(3600, { s: 1 }),
  d: makeUnit(86400, { s: 1 }),
  // Amount of substance
  mol: makeUnit(1, { mol: 1 }),
  mmol: makeUnit(1e-3, { mol: 1 }),
  umol: makeUnit(1e-6, { mol: 1 }),
  'µmol': makeUnit(1e-6, { mol: 1 }),
  nmol: makeUnit(1e-9, { mol: 1 }),
  // Molarity shorthand (1 M = 1 mol/L = 10^3 mol/m³)
  M: makeUnit(1e3, { mol: 1, m: -3 }),
  mM: makeUnit(1, { mol: 1, m: -3 }),
  uM: makeUnit(1e-3, { mol: 1, m: -3 }),
  'µM': makeUnit(1e-3, { mol: 1, m: -3 }),
  // Electric current / temperature / luminosity
  A: makeUnit(1, { A: 1 }),
  mA: makeUnit(1e-3, { A: 1 }),
  K: makeUnit(1, { K: 1 }),
  '°C': makeUnit(1, { K: 1 }, true),
  degC: makeUnit(1, { K: 1 }, true),
  cd: makeUnit(1, { cd: 1 }),
  // Derived SI units
  Hz: makeUnit(1, { s: -1 }),
  kHz: makeUnit(1e3, { s: -1 }),
  MHz: makeUnit(1e6, { s: -1 }),
  GHz: makeUnit(1e9, { s: -1 }),
  N: makeUnit(1, { kg: 1, m: 1, s: -2 }),
  kN: makeUnit(1e3, { kg: 1, m: 1, s: -2 }),
  J: makeUnit(1, { kg: 1, m: 2, s: -2 }),
  kJ: makeUnit(1e3, { kg: 1, m: 2, s: -2 }),
  MJ: makeUnit(1e6, { kg: 1, m: 2, s: -2 }),
  W: makeUnit(1, { kg: 1, m: 2, s: -3 }),
  kW: makeUnit(1e3, { kg: 1, m: 2, s: -3 }),
  Pa: makeUnit(1, { kg: 1, m: -1, s: -2 }),
  hPa: makeUnit(1e2, { kg: 1, m: -1, s: -2 }),
  kPa: makeUnit(1e3, { kg: 1, m: -1, s: -2 }),
  bar: makeUnit(1e5, { kg: 1, m: -1, s: -2 }),
  C: makeUnit(1, { A: 1, s: 1 }),
  V: makeUnit(1, { kg: 1, m: 2, s: -3, A: -1 }),
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁻': '-',
  '⁺': '+',
};

function normalizeUnicodeMath(input: string): string {
  let out = input
    .replace(/[·∙⋅×]/g, '*')
    .replace(/[−–—]/g, '-')
    .replace(/½/g, '(1/2)')
    .replace(/¼/g, '(1/4)')
    .replace(/¾/g, '(3/4)')
    .replace(/μ/g, 'µ');
  // Replace superscript runs like ⁻¹, ², ³ with ^(-1), ^(2), ^(3)
  out = out.replace(/[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (seq) => {
    const mapped = seq
      .split('')
      .map((ch) => SUPERSCRIPT_MAP[ch] ?? ch)
      .join('');
    return `^(${mapped})`;
  });
  return out;
}

function normalizeUnitString(raw: string): string {
  return normalizeUnicodeMath(raw)
    .replace(/\bsek\b/gi, 's')
    .replace(/\bsec\b/gi, 's')
    .replace(/\s+/g, '')
    .replace(/\.+$/, '')
    .replace(/[,;:]+$/, '')
    .trim();
}

/**
 * Pure recursive-descent unit expression parser.
 * Supports products (*), quotients (/), parentheses, integer exponents (^-1, ^2, ^(-3)).
 */
export function parseUnitExpression(raw: string): UnitSpec | null {
  const s = normalizeUnitString(raw);
  if (!s || s.length > 48) return null;

  let pos = 0;

  const parseInteger = (): number | null => {
    let start = pos;
    if (s[pos] === '+' || s[pos] === '-') pos++;
    const digitStart = pos;
    while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
    if (pos === digitStart) {
      pos = start;
      return null;
    }
    const n = parseInt(s.slice(start, pos), 10);
    return Number.isInteger(n) && Math.abs(n) <= 9 ? n : null;
  };

  const parseFactor = (): UnitSpec | null => {
    let base: UnitSpec | null = null;
    if (s[pos] === '(') {
      pos++;
      base = parseExpr();
      if (!base || s[pos] !== ')') return null;
      pos++;
    } else if (s[pos] === '1' && (pos + 1 === s.length || ['/', '*', ')'].includes(s[pos + 1]))) {
      pos++;
      base = makeUnit(1, {});
    } else {
      const start = pos;
      while (pos < s.length && /[A-Za-zµ°]/.test(s[pos])) pos++;
      const token = s.slice(start, pos);
      if (!token) return null;
      const spec = UNIT_TABLE[token];
      if (!spec) return null;
      base = { factor: spec.factor, dims: cloneDims(spec.dims), ...(spec.affineCelsius ? { affineCelsius: true } : {}) };
    }

    if (s[pos] === '^') {
      pos++;
      let exp: number | null = null;
      if (s[pos] === '(') {
        pos++;
        exp = parseInteger();
        if (exp === null || s[pos] !== ')') return null;
        pos++;
      } else {
        exp = parseInteger();
      }
      if (exp === null) return null;
      base = {
        factor: Math.pow(base.factor, exp),
        dims: scaleDims(base.dims, exp),
        ...(base.affineCelsius ? { affineCelsius: true } : {}),
      };
    }
    return base;
  };

  const parseExpr = (): UnitSpec | null => {
    let left = parseFactor();
    if (!left) return null;
    while (pos < s.length) {
      const ch = s[pos];
      if (ch === '*') {
        pos++;
        const right = parseFactor();
        if (!right) return null;
        left = {
          factor: left.factor * right.factor,
          dims: addDims(left.dims, right.dims, 1),
          ...(left.affineCelsius || right.affineCelsius ? { affineCelsius: true } : {}),
        };
      } else if (ch === '/') {
        pos++;
        const right = parseFactor();
        if (!right) return null;
        left = {
          factor: left.factor / right.factor,
          dims: addDims(left.dims, right.dims, -1),
          ...(left.affineCelsius || right.affineCelsius ? { affineCelsius: true } : {}),
        };
      } else {
        break;
      }
    }
    return left;
  };

  const res = parseExpr();
  if (!res || pos !== s.length || !Number.isFinite(res.factor) || res.factor <= 0) {
    return null;
  }
  return res;
}

export function convertUnitValue(value: number, unitRaw: string): QuantitySi | null {
  if (!Number.isFinite(value)) return null;
  const spec = parseUnitExpression(unitRaw);
  if (!spec) return null;
  return {
    value,
    siValue: value * spec.factor,
    unitRaw: unitRaw.trim(),
    dims: spec.dims,
    affineCelsius: Boolean(spec.affineCelsius),
  };
}

/**
 * Parses a localized number string ("0,1", "2.5", "1e-3") safely.
 */
function parseLocaleNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  // Reject thousands ambiguity like "1.234,56" -> handle safely
  let norm = cleaned;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(norm)) {
    norm = norm.replace(/\./g, '').replace(',', '.');
  } else {
    norm = norm.replace(',', '.');
  }
  const n = Number(norm);
  return Number.isFinite(n) ? n : null;
}

/**
 * Pure recursive-descent numeric expression evaluator (no eval / no Function).
 * Supports + - * / ^ ( ), ln(), log()/log10(), sqrt(), exp(), pi.
 */
export function evalNumericExpression(rawExpr: string): number | null {
  const s = normalizeUnicodeMath(rawExpr).replace(/\s+/g, '');
  if (!s || s.length > 100) return null;
  let pos = 0;

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      const op = s[pos++];
      const right = parsePower();
      if (right === null) return null;
      if (op === '/' && right === 0) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    if (s[pos] === '^') {
      pos++;
      const exp = parsePower();
      if (exp === null) return null;
      const val = Math.pow(base, exp);
      return Number.isFinite(val) ? val : null;
    }
    return base;
  };

  const parseUnary = (): number | null => {
    if (s[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (s[pos] === '-') {
      pos++;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    if (s[pos] === '(') {
      pos++;
      const v = parseExpr();
      if (v === null || s[pos] !== ')') return null;
      pos++;
      return v;
    }
    // Functions / constants
    if (/[A-Za-z]/.test(s[pos] ?? '')) {
      const start = pos;
      while (pos < s.length && /[A-Za-z0-9]/.test(s[pos])) pos++;
      const ident = s.slice(start, pos).toLowerCase();
      if (ident === 'pi') return Math.PI;
      if (ident === 'e') return Math.E;
      if (s[pos] !== '(') return null;
      pos++;
      const arg = parseExpr();
      if (arg === null || s[pos] !== ')') return null;
      pos++;
      if (ident === 'ln') return arg > 0 ? Math.log(arg) : null;
      if (ident === 'log' || ident === 'log10') return arg > 0 ? Math.log10(arg) : null;
      if (ident === 'sqrt') return arg >= 0 ? Math.sqrt(arg) : null;
      if (ident === 'exp') return Math.exp(arg);
      return null;
    }
    // Number (supports comma or dot decimals and scientific notation e-3)
    const start = pos;
    while (pos < s.length && /[0-9.,]/.test(s[pos])) pos++;
    if (pos < s.length && (s[pos] === 'e' || s[pos] === 'E')) {
      pos++;
      if (s[pos] === '+' || s[pos] === '-') pos++;
      while (pos < s.length && /[0-9]/.test(s[pos])) pos++;
    }
    const numStr = s.slice(start, pos);
    return parseLocaleNumber(numStr);
  };

  const val = parseExpr();
  if (val === null || pos !== s.length || !Number.isFinite(val)) return null;
  return val;
}

const KNOWN_UNIT_REGEX =
  '(?:mmol|µmol|umol|nmol|mol|mL|ml|µL|uL|L|l|km|dm|cm|mm|µm|um|nm|m|kg|mg|µg|ug|g|t|ms|µs|us|ns|min|sek|sec|s|h|d|kHz|MHz|GHz|Hz|kN|N|MJ|kJ|J|kW|W|hPa|kPa|Pa|bar|mM|µM|uM|M|mA|A|K|°C|degC|C|V|cd)(?![A-Za-zµ°])';

const UNIT_ATOM_WITH_EXP = `${KNOWN_UNIT_REGEX}(?:\\^\\(?[+-]?\\d+\\)?)?`;
const UNIT_GROUP_REGEX = `(?:\\(${UNIT_ATOM_WITH_EXP}(?:[\\*·/]${UNIT_ATOM_WITH_EXP})*\\)|${UNIT_ATOM_WITH_EXP})`;
const UNIT_EXPR_REGEX = `${UNIT_GROUP_REGEX}(?:[\\*·/]${UNIT_GROUP_REGEX})*`;

/**
 * Strips trailing unit expressions from an arithmetic segment so the numeric
 * part can be evaluated safely (e.g. "0,1 s^-1 * 2 mol/L" -> "0,1 * 2").
 */
function stripUnitsFromNumericExpr(raw: string): string {
  return normalizeUnicodeMath(raw)
    .replace(new RegExp(`(?<=\\d|\\))\\s*${UNIT_EXPR_REGEX}`, 'g'), '')
    .replace(/\b(ln|log10|log|sqrt|exp|pi)\b/gi, (m) => m.toLowerCase())
    .replace(/\s+/g, ' ')
    .trim();
}

function relativeDiff(a: number, b: number): number {
  const denom = Math.max(Math.abs(b), 1e-12);
  return Math.abs(a - b) / denom;
}

interface ParsedQuantityMatch {
  operator: '=' | '≈';
  rawSegment: string;
  numericValue: number;
  unitStr: string | null;
  si: QuantitySi | null;
  hasSymbolicFormula: boolean;
  hasSubstitutionStep: boolean;
  stepCheck: 'pass' | 'fail' | 'missing';
  stepDetailDe: string;
}

function parseAssignmentForSymbol(
  text: string,
  symbolRe: RegExp,
  expectedFormulaRe?: RegExp
): ParsedQuantityMatch | null {
  const normalized = text.replace(/[−–—]/g, '-');
  const clauses = normalized
    .split(/(?:;|\n|(?<=[a-zA-Z0-9)])\s*,\s*(?=[vtkr\[c]|Halbwertszeit)|(?<=\.)\s+)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const m = symbolRe.exec(clause);
    if (!m) continue;
    const afterSymbol = clause.slice(m.index + m[0].length);
    // Split on '=' or '≈' / 'ca.'
    const eqParts: Array<{ op: '=' | '≈'; expr: string }> = [];
    const opRe = /(=|≈|\bca\.\s*)/g;
    let lastOp: '=' | '≈' = '=';
    let startIdx = 0;
    let foundFirst = false;
    let match: RegExpExecArray | null;
    while ((match = opRe.exec(afterSymbol)) !== null) {
      if (foundFirst) {
        eqParts.push({ op: lastOp, expr: afterSymbol.slice(startIdx, match.index).trim() });
      } else {
        // Ensure symbol is directly followed by '=' or '≈'
        const prefix = afterSymbol.slice(0, match.index).trim();
        if (prefix.length > 0 && !/^(ist|ergibt|beträgt|entspricht)?$/i.test(prefix)) {
          eqParts.length = 0;
          break;
        }
        foundFirst = true;
      }
      lastOp = match[1].includes('≈') || /ca\./i.test(match[1]) ? '≈' : '=';
      startIdx = match.index + match[0].length;
    }
    if (!foundFirst) continue;
    const tail = afterSymbol.slice(startIdx).trim();
    if (!tail) continue;
    eqParts.push({ op: lastOp, expr: tail });
    if (eqParts.length === 0) continue;

    // Extract final value + optional unit from last eqPart (case-sensitive unit matching!)
    const finalPart = eqParts[eqParts.length - 1];
    const normFinal = normalizeUnicodeMath(finalPart.expr);
    const valRe = new RegExp(
      `^([+-]?\\d+(?:[.,]\\d+)?(?:[eE][+-]?\\d+)?)\\s*(${UNIT_EXPR_REGEX}|1/s|1/min)?`
    );
    const vm = valRe.exec(normFinal);
    if (!vm) continue;
    const numericValue = parseLocaleNumber(vm[1]);
    if (numericValue === null) continue;
    const rawUnit = vm[2] ? vm[2].trim().replace(/[.,;:]+$/, '') : null;
    const unitStr = rawUnit && rawUnit.length > 0 ? rawUnit : null;
    const si = unitStr ? convertUnitValue(numericValue, unitStr) : null;

    // Check intermediate parts for formula and substitution step
    const middleParts = eqParts.slice(0, -1).map((p) => p.expr);
    const allMiddle = middleParts.join(' = ');
    const hasSymbolicFormula = expectedFormulaRe
      ? expectedFormulaRe.test(allMiddle)
      : /[A-Za-z\[].*[·*\/]/.test(allMiddle);
    // Find a numeric substitution expression (contains numbers and an operator, not just a variable or pure final value)
    let substitutionExpr: string | null = null;
    for (const mp of middleParts) {
      if (/\d/.test(mp) && /[·*×\/+\-^]|ln\(|log\(|sqrt\(/i.test(mp)) {
        substitutionExpr = mp;
      }
    }

    let stepCheck: 'pass' | 'fail' | 'missing' = 'missing';
    let stepDetailDe = 'Kein expliziter Rechenweg/Einsetzungsschritt angegeben.';
    if (substitutionExpr) {
      const stripped = stripUnitsFromNumericExpr(substitutionExpr);
      const evalVal = evalNumericExpression(stripped);
      if (evalVal === null) {
        stepCheck = 'missing';
        stepDetailDe = 'Zwischenausdruck konnte nicht eindeutig ausgewertet werden.';
      } else {
        const tol = finalPart.op === '≈' ? 0.025 : 0.006;
        // Also allow verified SI scale conversions (e.g. mol/(L*s) -> mol/(m^3*s), s -> ms)
        const siConvertedMatch =
          si !== null &&
          expectedFormulaRe !== undefined &&
          (relativeDiff(evalVal, si.siValue) <= tol ||
            (Math.abs(evalVal) > 0 &&
              [1e3, 1e-3, 60, 1 / 60, 3600, 1 / 3600].some(
                (f) => relativeDiff(evalVal * f, numericValue) <= tol
              )));
        if (relativeDiff(evalVal, numericValue) <= tol) {
          stepCheck = 'pass';
          stepDetailDe = `Rechenweg geprüft: Ausdruck ≈ ${Number(evalVal.toPrecision(4))} passt zu ${numericValue}.`;
        } else if (siConvertedMatch) {
          stepCheck = 'pass';
          stepDetailDe = `Rechenweg inkl. SI-Umrechnung geprüft: Ausdruck ${Number(evalVal.toPrecision(4))} passt nach Einheitenumrechnung zu ${numericValue} ${unitStr ?? ''}.`;
        } else {
          stepCheck = 'fail';
          stepDetailDe = `Rechenweg fehlerhaft: Ausdruck ergibt ${Number(evalVal.toPrecision(4))}, angegeben wurde ${numericValue}.`;
        }
      }
    }

    return {
      operator: finalPart.op,
      rawSegment: clause,
      numericValue,
      unitStr,
      si,
      hasSymbolicFormula,
      hasSubstitutionStep: Boolean(substitutionExpr),
      stepCheck,
      stepDetailDe,
    };
  }
  return null;
}

/**
 * Extracts a simple parameter assignment (e.g. k = 0,1 s^-1 or [A] = 2 mol/L) from text.
 * Returns all distinct matches so conflicting task parameters can be detected!
 */
function extractAllParamValues(text: string, symbolRe: RegExp): QuantitySi[] {
  const results: QuantitySi[] = [];
  const norm = normalizeUnicodeMath(text);
  // Require explicit assignment operator (=, ≈, beträgt, ist) and disallow leading operator (*, /)
  // so `[A]` inside `v = k * [A] = 0.1 s^-1` is NEVER misread as `[A] = 0.1 s^-1`.
  // Case-sensitive matching prevents unit `m` from bleeding into `min`/`ms`/`mol`!
  const fullRe = new RegExp(
    `(?<![\\*/·])${symbolRe.source}\\s*(?:=|≈|beträgt|ist)\\s*([+-]?\\d+(?:[.,]\\d+)?(?:[eE][+-]?\\d+)?)\\s*(${UNIT_EXPR_REGEX}|1/s|1/min)`,
    'g'
  );
  let m: RegExpExecArray | null;
  while ((m = fullRe.exec(norm)) !== null) {
    const val = parseLocaleNumber(m[1]);
    if (val === null) continue;
    const si = convertUnitValue(val, m[2]);
    if (si) results.push(si);
  }
  return results;
}

function hasConflictingQuantities(list: QuantitySi[]): boolean {
  if (list.length < 2) return false;
  const first = list[0];
  for (let i = 1; i < list.length; i++) {
    if (!dimsEqual(first.dims, list[i].dims)) return true;
    if (relativeDiff(first.siValue, list[i].siValue) > 0.005) return true;
  }
  return false;
}

/**
 * Content-based check for whether a reply contains a substantive calculation
 * (replaces rigid length gates like 25 / 60 chars).
 * Excludes pure symbolic formulas, bare numbers, everyday timestamps/distances, and trailing questions.
 */
export function hasSubstantiveCalculation(text: string): boolean {
  const t = text.trim();
  if (!t || t.length < 6) return false;
  // Exclude pure questions with no numeric result
  if (t.endsWith('?') && !/(?:=|≈)\s*\d/.test(t)) return false;
  // Must contain an assignment operator (= or ≈) followed by a number
  const hasNumericAssignment = /(?:=|≈|\bca\.\s*)\s*[+-]?\d+(?:[.,]\d+)?/i.test(t);
  if (!hasNumericAssignment) return false;
  // Exclude everyday clock times like "18:00 Uhr" or standalone dates without formula
  const looksLikeEverydayOnly =
    /^\s*(?:treffen|termin|uhrzeit|datum|kosten|preis|abfahrt)/i.test(t) &&
    !/[a-zA-Z\[\]]\s*(?:=|≈)/.test(t);
  if (looksLikeEverydayOnly) return false;
  // Require either a known physical unit right after the numeric value OR a multi-step arithmetic expression
  const hasUnitAfterNumber = new RegExp(
    `(?:=|≈|\\bca\\.\\s*)\\s*[+-]?\\d+(?:[.,]\\d+)?(?:[eE][+-]?\\d+)?\\s*(?:${KNOWN_UNIT_REGEX}|1/s|1/min|%)`,
    'i'
  ).test(t);
  const hasArithmeticStep =
    /(?:=|≈)\s*[^=≈\n]{1,60}[\*·×\/+\-][^=≈\n]{1,60}(?:=|≈)\s*[+-]?\d/.test(
      normalizeUnicodeMath(t)
    );
  return hasUnitAfterNumber || hasArithmeticStep;
}

/**
 * Validates first-order chemical kinetics calculations (v = k·[A], t½ = ln(2)/k)
 * using canonical SI base dimensions (1 L = 10^-3 m³) and all 5 checks.
 */
function validateFirstOrderKinetics(
  userMessage: string,
  assistantReply: string
): CalculationValidationResult | null {
  const combined = `${userMessage}\n${assistantReply}`;
  const isFirstOrder =
    /(?:1\.\s*ordnung|erster\s*ordnung|first[- ]order)/i.test(combined);
  const isSecondOrder = /(?:2\.\s*ordnung|zweiter\s*ordnung|second[- ]order)/i.test(combined);
  const mentionsKinetics =
    /(?:reaktionsgeschwindigkeit|halbwertszeit|t_?1\/2|t½|reaktionskinetik|zerfallsrate|\bk\s*=)/i.test(
      combined
    );

  if (!mentionsKinetics) return null;

  // Ambiguous order if user mentions kinetics without specifying order (and reply calculates v or t½)
  if (!isFirstOrder && !isSecondOrder) {
    if (/(?:halbwertszeit|t½|t_?1\/2|reaktionsgeschwindigkeit|\bv\s*(?:=|≈))/i.test(assistantReply)) {
      return {
        detected: true,
        verdict: 'ambiguous',
        errorOrigin: 'insufficient-data',
        modelName: 'Reaktionskinetik (Ordnung unklar)',
        checks: [
          {
            criterion: 'formula',
            status: 'missing',
            detailDe: 'Reaktionsordnung (z. B. 1. oder 2. Ordnung) nicht eindeutig angegeben.',
          },
          { criterion: 'substitution', status: 'skipped', detailDe: 'Offen wegen fehlender Reaktionsordnung.' },
          { criterion: 'steps', status: 'skipped', detailDe: 'Offen wegen fehlender Reaktionsordnung.' },
          { criterion: 'units', status: 'skipped', detailDe: 'Offen wegen fehlender Reaktionsordnung.' },
          { criterion: 'result', status: 'skipped', detailDe: 'Offen wegen fehlender Reaktionsordnung.' },
        ],
        reasonDe: 'Reaktionsordnung fehlt oder ist mehrdeutig — keine automatische Bewertung.',
      };
    }
    return null;
  }

  if (isSecondOrder && !isFirstOrder) {
    return null; // Not handled by 1st-order model -> falls through to general/unverifiable
  }

  // Extract task parameters from userMessage FIRST (source of truth for task validity)
  const taskKList = extractAllParamValues(userMessage, /\bk\b/);
  const taskAList = extractAllParamValues(userMessage, /(?:\[\s*A\s*\]|\bc\s*\(\s*A\s*\)|\bc_A\b)/);

  // Detect task-level errors (NEVER blame Leonie!)
  const expectedKDims = scaleDims(makeUnit(1, { s: 1 }).dims, -1); // { s: -1 }
  const expectedConcDims: SiDims = { ...zeroDims(), mol: 1, m: -3 }; // mol/m³ (1 mol/L = 1000 mol/m³)
  const expectedRateDims: SiDims = { ...zeroDims(), mol: 1, m: -3, s: -1 };
  const expectedTimeDims: SiDims = { ...zeroDims(), s: 1 };

  if (hasConflictingQuantities(taskKList) || hasConflictingQuantities(taskAList)) {
    return {
      detected: true,
      verdict: 'ambiguous',
      errorOrigin: 'task-error',
      modelName: 'Reaktionskinetik 1. Ordnung',
      checks: [
        { criterion: 'formula', status: 'pass', detailDe: 'Modell: Reaktion 1. Ordnung.' },
        {
          criterion: 'substitution',
          status: 'fail',
          detailDe: 'Aufgabenstellung enthält widersprüchliche Parameterwerte.',
        },
        { criterion: 'steps', status: 'skipped', detailDe: 'Nicht bewertet wegen Aufgabenkonflikt.' },
        { criterion: 'units', status: 'skipped', detailDe: 'Nicht bewertet wegen Aufgabenkonflikt.' },
        { criterion: 'result', status: 'skipped', detailDe: 'Nicht bewertet wegen Aufgabenkonflikt.' },
      ],
      reasonDe: 'Widersprüchliche Angaben in der Aufgabenstellung (kein Fehler von Leonie).',
    };
  }

  const taskK = taskKList[0] ?? null;
  const taskA = taskAList[0] ?? null;

  if (
    (taskK && (taskK.siValue <= 0 || !dimsEqual(taskK.dims, expectedKDims))) ||
    (taskA && (taskA.siValue < 0 || !dimsEqual(taskA.dims, expectedConcDims)))
  ) {
    return {
      detected: true,
      verdict: 'invalid',
      errorOrigin: 'task-error',
      modelName: 'Reaktionskinetik 1. Ordnung',
      checks: [
        { criterion: 'formula', status: 'pass', detailDe: 'Modell: Reaktion 1. Ordnung.' },
        {
          criterion: 'substitution',
          status: 'fail',
          detailDe:
            taskK && taskK.siValue <= 0
              ? 'Aufgabenfehler: Geschwindigkeitskonstante k muss > 0 sein.'
              : taskK && !dimsEqual(taskK.dims, expectedKDims)
                ? `Aufgabenfehler: k hat Einheit ${taskK.unitRaw} (${formatDims(taskK.dims)}), erwartet wird s^-1.`
                : 'Aufgabenfehler: Konzentration [A] hat unzulässigen Wert oder falsche Dimension.',
        },
        { criterion: 'steps', status: 'skipped', detailDe: 'Wegen Aufgabenfehler nicht als Leonie-Fehler gewertet.' },
        { criterion: 'units', status: 'fail', detailDe: 'Vorgegebene Aufgabeneinheit passt nicht zur 1. Ordnung.' },
        { criterion: 'result', status: 'skipped', detailDe: 'Nicht als Leonie-Fehler gewertet.' },
      ],
      reasonDe: 'Fehlerhafte oder widersprüchliche Aufgabenstellung — nicht als Fehler von Leonie gespeichert.',
    };
  }

  if (!taskK) {
    return {
      detected: true,
      verdict: 'incomplete',
      errorOrigin: 'insufficient-data',
      modelName: 'Reaktionskinetik 1. Ordnung',
      checks: [
        { criterion: 'formula', status: 'skipped', detailDe: 'k fehlt in der Aufgabenstellung.' },
        { criterion: 'substitution', status: 'missing', detailDe: 'Geschwindigkeitskonstante k nicht angegeben.' },
        { criterion: 'steps', status: 'skipped', detailDe: 'Nicht prüfbar ohne k.' },
        { criterion: 'units', status: 'skipped', detailDe: 'Nicht prüfbar ohne k.' },
        { criterion: 'result', status: 'skipped', detailDe: 'Nicht prüfbar ohne k.' },
      ],
      reasonDe: 'Unzureichende Datenlage: Parameter k fehlt in der Aufgabe.',
    };
  }

  // Parse Leonie's computed v and t½
  const vAns = parseAssignmentForSymbol(
    assistantReply,
    /(?:\bv\b|\br\b|Reaktionsgeschwindigkeit(?:\s+v)?)/i,
    /\bk\s*[\*·×]\s*\[\s*A\s*\]|\bk\s*[\*·×]\s*c/i
  );
  const tAns = parseAssignmentForSymbol(
    assistantReply,
    /(?:\bt\s*_?\s*(?:\(1\/2\)|1\/2|½)|Halbwertszeit(?:\s+t[½_1/2]*)?)/i,
    /(?:ln\s*\(\s*2\s*\)|0[.,]693\d*)\s*\/\s*k/i
  );

  // Detect wrong formula explicitly stated in reply (e.g. t½ = k / ln(2) or v = k / [A])
  const wrongHalfLifeFormula =
    /(?:t\s*_?\s*(?:1\/2|½)|halbwertszeit)[^;\n]{0,30}=\s*k\s*\/\s*(?:ln\s*\(\s*2\s*\)|0[.,]693)/i.test(
      assistantReply
    );
  const wrongRateFormula =
    /\bv\b[^;\n]{0,20}=\s*(?:k\s*\/\s*\[\s*A\s*\]|k\s*\+\s*\[\s*A\s*\]|k\s*[\*·×]\s*\[\s*A\s*\]\s*\^\s*2)/i.test(
      assistantReply
    );

  const expectsRate = Boolean(taskA) || Boolean(vAns);
  if (!vAns && !tAns) {
    return null;
  }

  // Build strict checks across the requested quantities
  const checks: ValidationCheckDetail[] = [];
  let hasFail = false;
  let hasMissing = false;
  const failReasons: string[] = [];

  // Check if reply used wrong substituted parameter values vs unambiguous task params
  const replyKList = extractAllParamValues(assistantReply, /\bk\b/);
  const replyAList = extractAllParamValues(assistantReply, /(?:\[\s*A\s*\]|\bc\s*\(\s*A\s*\)|\bc_A\b)/);
  let substitutionMismatch = false;
  if (replyKList.length > 0 && !replyKList.some((rk) => dimsEqual(rk.dims, taskK.dims) && relativeDiff(rk.siValue, taskK.siValue) <= 0.005)) {
    substitutionMismatch = true;
    failReasons.push(`Eingesetzter Wert für k weicht von der Aufgabe ab (${replyKList[0].value} ${replyKList[0].unitRaw}).`);
  }
  if (taskA && replyAList.length > 0 && !replyAList.some((ra) => dimsEqual(ra.dims, taskA.dims) && relativeDiff(ra.siValue, taskA.siValue) <= 0.005)) {
    substitutionMismatch = true;
    failReasons.push(`Eingesetzter Wert für [A] weicht von der Aufgabe ab (${replyAList[0].value} ${replyAList[0].unitRaw}).`);
  }

  // Also inspect inline substitution numbers inside vAns/tAns when reply didn't write "k = ..."
  const checkInlineSubRate = (seg: string): boolean => {
    const numMatches = seg.match(/\d+(?:[.,]\d+)?/g) ?? [];
    if (numMatches.length < 2) return true;
    return true;
  };
  if (vAns && !substitutionMismatch && taskA) {
    checkInlineSubRate(vAns.rawSegment);
    // Check if an explicit substitution like "0,1 * 5 = 0,5" used a wrong value for [A] or k
    const prodMatch = normalizeUnicodeMath(vAns.rawSegment).match(
      /=\s*([+-]?\d+(?:[.,]\d+)?)\s*(?:[A-Za-zµ°/()^0-9\-]+)?\s*\*\s*([+-]?\d+(?:[.,]\d+)?)/
    );
    if (prodMatch) {
      const f1 = parseLocaleNumber(prodMatch[1]);
      const f2 = parseLocaleNumber(prodMatch[2]);
      const kVals = [taskK.value, taskK.siValue];
      const aVals = [taskA.value, taskA.siValue];
      if (f1 !== null && f2 !== null) {
        const matchDirect =
          kVals.some((kv) => relativeDiff(f1, kv) <= 0.01) &&
          aVals.some((av) => relativeDiff(f2, av) <= 0.01);
        const matchSwapped =
          aVals.some((av) => relativeDiff(f1, av) <= 0.01) &&
          kVals.some((kv) => relativeDiff(f2, kv) <= 0.01);
        if (!matchDirect && !matchSwapped) {
          substitutionMismatch = true;
          failReasons.push(
            `Eingesetzte Faktoren (${f1} · ${f2}) passen nicht zu k = ${taskK.value} ${taskK.unitRaw} und [A] = ${taskA.value} ${taskA.unitRaw}.`
          );
        }
      }
    }
  }

  // 1. Formula check
  if (wrongRateFormula || wrongHalfLifeFormula) {
    hasFail = true;
    failReasons.push(
      wrongHalfLifeFormula
        ? 'Falsche Halbwertszeit-Formel (korrekt ist t½ = ln(2)/k, nicht k/ln(2)).'
        : 'Falsche Geschwindigkeitsformel für Reaktion 1. Ordnung (korrekt ist v = k·[A]).'
    );
    checks.push({ criterion: 'formula', status: 'fail', detailDe: failReasons[failReasons.length - 1] });
  } else {
    const rateFormulaOk = !expectsRate || Boolean(vAns?.hasSymbolicFormula);
    const tFormulaOk = !tAns || tAns.hasSymbolicFormula;
    if (rateFormulaOk && tFormulaOk && (vAns || tAns)) {
      checks.push({ criterion: 'formula', status: 'pass', detailDe: 'Korrekte Formel(n) für Reaktion 1. Ordnung angegeben.' });
    } else {
      hasMissing = true;
      checks.push({
        criterion: 'formula',
        status: 'missing',
        detailDe: 'Symbolische Formel (v = k·[A] bzw. t½ = ln(2)/k) nicht vollständig angegeben.',
      });
    }
  }

  // 2. Substitution check
  if (substitutionMismatch) {
    hasFail = true;
    checks.push({ criterion: 'substitution', status: 'fail', detailDe: failReasons[failReasons.length - 1] });
  } else {
    const rateSubOk = !expectsRate || Boolean(vAns?.hasSubstitutionStep);
    const tSubOk = !tAns || tAns.hasSubstitutionStep;
    if (rateSubOk && tSubOk && (vAns || tAns)) {
      checks.push({ criterion: 'substitution', status: 'pass', detailDe: 'Aufgabenwerte konsistent eingesetzt.' });
    } else {
      hasMissing = true;
      checks.push({
        criterion: 'substitution',
        status: 'missing',
        detailDe: 'Eingesetzte Zahlenwerte nicht explizit im Rechenweg gezeigt.',
      });
    }
  }

  // 3. Steps check
  const stepFails = [vAns, tAns].filter((x) => x && x.stepCheck === 'fail');
  const stepMissing = [vAns, tAns].filter((x) => x && x.stepCheck === 'missing');
  if (stepFails.length > 0) {
    hasFail = true;
    failReasons.push(stepFails[0]!.stepDetailDe);
    checks.push({ criterion: 'steps', status: 'fail', detailDe: stepFails[0]!.stepDetailDe });
  } else if (stepMissing.length > 0 || (expectsRate && !vAns)) {
    hasMissing = true;
    checks.push({
      criterion: 'steps',
      status: 'missing',
      detailDe: 'Rechenweg/Zwischenschritt fehlt für mindestens eine gesuchte Größe.',
    });
  } else {
    checks.push({ criterion: 'steps', status: 'pass', detailDe: 'Rechenweg Schritt für Schritt korrekt.' });
  }

  // 4. Units & SI conversion check (1 L = 10^-3 m³)
  const unitIssues: string[] = [];
  let unitMissing = false;
  if (vAns) {
    if (!vAns.unitStr) {
      unitMissing = true;
    } else if (!vAns.si) {
      unitMissing = true;
    } else if (!dimsEqual(vAns.si.dims, expectedRateDims)) {
      unitIssues.push(
        `Einheit von v ist ${vAns.unitStr} (${formatDims(vAns.si.dims)}), erwartet wird mol·m^-3·s^-1 (z. B. mol/(L·s)).`
      );
    }
  }
  if (tAns) {
    if (!tAns.unitStr || !tAns.si) {
      unitMissing = true;
    } else if (!dimsEqual(tAns.si.dims, expectedTimeDims)) {
      unitIssues.push(
        `Einheit von t½ ist ${tAns.unitStr} (${formatDims(tAns.si.dims)}), erwartet wird Zeit s (z. B. s, ms, min).`
      );
    }
  }
  if (unitIssues.length > 0) {
    hasFail = true;
    failReasons.push(unitIssues.join(' '));
    checks.push({ criterion: 'units', status: 'fail', detailDe: unitIssues.join(' ') });
  } else if (unitMissing) {
    hasMissing = true;
    checks.push({ criterion: 'units', status: 'missing', detailDe: 'Mindestens eine Einheit fehlt oder ist unbekannt.' });
  } else {
    checks.push({
      criterion: 'units',
      status: 'pass',
      detailDe: 'SI-Dimensionsprüfung bestanden (inkl. 1 L = 10^-3 m³).',
    });
  }

  // 5. Numeric SI Result check
  const resultIssues: string[] = [];
  let resultMissing = false;
  if (taskA && vAns) {
    const expectedVSi = taskK.siValue * taskA.siValue; // canonical mol/(m³·s)
    const tol = vAns.operator === '≈' ? 0.02 : 0.005;
    if (vAns.si) {
      if (dimsEqual(vAns.si.dims, expectedRateDims) && relativeDiff(vAns.si.siValue, expectedVSi) > tol) {
        resultIssues.push(
          `Reaktionsgeschwindigkeit v falsch: angegeben ${vAns.numericValue} ${vAns.unitStr} (= ${Number(vAns.si.siValue.toPrecision(4))} mol/(m³·s)), erwartet ${Number(expectedVSi.toPrecision(4))} mol/(m³·s).`
        );
      }
    } else {
      resultMissing = true;
    }
  } else if (taskA && !vAns) {
    resultMissing = true;
  }

  if (tAns) {
    const expectedTSi = Math.LN2 / taskK.siValue; // canonical seconds
    const tol = tAns.operator === '≈' ? 0.02 : 0.005;
    if (tAns.si) {
      if (dimsEqual(tAns.si.dims, expectedTimeDims) && relativeDiff(tAns.si.siValue, expectedTSi) > tol) {
        resultIssues.push(
          `Halbwertszeit t½ falsch: angegeben ${tAns.numericValue} ${tAns.unitStr} (= ${Number(tAns.si.siValue.toPrecision(4))} s), erwartet ${Number(expectedTSi.toPrecision(4))} s.`
        );
      }
    } else {
      resultMissing = true;
    }
  }

  if (resultIssues.length > 0) {
    hasFail = true;
    failReasons.push(resultIssues.join(' '));
    checks.push({ criterion: 'result', status: 'fail', detailDe: resultIssues.join(' ') });
  } else if (resultMissing) {
    hasMissing = true;
    checks.push({
      criterion: 'result',
      status: 'missing',
      detailDe: 'Mindestens ein gefordertes Ergebnis (oder dessen Einheit zur SI-Prüfung) fehlt.',
    });
  } else {
    checks.push({
      criterion: 'result',
      status: 'pass',
      detailDe: 'SI-konvertiertes Ergebnis stimmt innerhalb der Toleranz überein.',
    });
  }

  if (hasFail) {
    return {
      detected: true,
      verdict: 'invalid',
      errorOrigin: 'leonie-error',
      modelName: 'Reaktionskinetik 1. Ordnung',
      checks,
      reasonDe: failReasons[0] || 'Fachlicher Fehler in der Berechnung erkannt.',
      mistakeDe: failReasons.join(' ').slice(0, 200),
      correctionDe: 'Reaktion 1. Ordnung prüfen: v = k·[A] [mol/(L·s)] und t½ = ln(2)/k [s] mit 1 L = 10^-3 m³.',
    };
  }

  if (hasMissing) {
    return {
      detected: true,
      verdict: 'incomplete',
      errorOrigin: 'insufficient-data',
      modelName: 'Reaktionskinetik 1. Ordnung',
      checks,
      reasonDe: 'Ergebnis/Einheit plausibel, aber Formel, Einsetzung oder Rechenweg unvollständig — bleibt offen (Pending).',
    };
  }

  // All 5 strict checks PASSED deterministically -> compute conservative verified score
  const usesApprox = vAns?.operator === '≈' || tAns?.operator === '≈';
  const validatedScore = usesApprox ? 84 : 88;
  return {
    detected: true,
    verdict: 'valid',
    modelName: 'Reaktionskinetik 1. Ordnung',
    checks,
    reasonDe: 'Alle 5 Rechenkriterien (Formel, Einsetzung, Rechenweg, SI-Einheiten, Ergebnis) deterministisch bestanden.',
    validatedScore,
  };
}

/**
 * Fallback deterministic check for generic explicit arithmetic steps like "x = 3 * 4 = 12 m/s".
 * Verifies the arithmetic step itself, but returns 'unverifiable' for the domain formula
 * so unmodeled formulas NEVER auto-pass as verified Apply evidence.
 */
function validateGenericCalculation(assistantReply: string): CalculationValidationResult | null {
  if (!hasSubstantiveCalculation(assistantReply)) return null;

  // Guard against affine °C temperature errors in ratio/product calculations
  if (/°C|degC/i.test(assistantReply) && /[\*·\/]/.test(assistantReply)) {
    return {
      detected: true,
      verdict: 'unverifiable',
      errorOrigin: 'insufficient-data',
      modelName: 'Temperaturrechnung (°C-Warnung)',
      checks: [
        { criterion: 'formula', status: 'skipped', detailDe: 'Kein allgemeines Formelmodell hinterlegt.' },
        { criterion: 'substitution', status: 'skipped', detailDe: 'Nicht eindeutig prüfbar.' },
        { criterion: 'steps', status: 'skipped', detailDe: 'Nicht eindeutig prüfbar.' },
        {
          criterion: 'units',
          status: 'fail',
          detailDe: '°C ist eine verschobene Skala; für Multiplikation/Verhältnisse ist Kelvin (K) erforderlich.',
        },
        { criterion: 'result', status: 'skipped', detailDe: 'Offen wegen fehlender Kelvin-Umrechnung.' },
      ],
      reasonDe: 'Temperatur in °C bei multiplikativer/Verhältnis-Rechnung nicht ohne Kelvin-Umrechnung verifizierbar.',
    };
  }

  // Check if an explicit step "expr = result" is arithmetically wrong!
  const norm = normalizeUnicodeMath(assistantReply);
  const stepMatch = norm.match(
    /=\s*([^=≈\n;]{1,60}[\*·\/+\-][^=≈\n;]{1,60})\s*(=|≈)\s*([+-]?\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?)/
  );
  if (stepMatch) {
    const exprPart = stripUnitsFromNumericExpr(stepMatch[1]);
    const op = stepMatch[2];
    const claimed = parseLocaleNumber(stepMatch[3]);
    const actual = evalNumericExpression(exprPart);
    if (actual !== null && claimed !== null) {
      const tol = op === '≈' ? 0.025 : 0.006;
      if (relativeDiff(actual, claimed) > tol) {
        return {
          detected: true,
          verdict: 'invalid',
          errorOrigin: 'leonie-error',
          modelName: 'Arithmetik-Schrittprüfung',
          checks: [
            { criterion: 'formula', status: 'skipped', detailDe: 'Fachformelmodell nicht registriert.' },
            { criterion: 'substitution', status: 'skipped', detailDe: 'Nicht gegen Modell prüfbar.' },
            {
              criterion: 'steps',
              status: 'fail',
              detailDe: `Rechenschritt fehlerhaft: ${exprPart} = ${Number(actual.toPrecision(4))}, angegeben ${claimed}.`,
            },
            { criterion: 'units', status: 'skipped', detailDe: 'Nicht gegen Modell prüfbar.' },
            {
              criterion: 'result',
              status: 'fail',
              detailDe: `Abweichung vom Rechenausdruck (${Number(actual.toPrecision(4))} ≠ ${claimed}).`,
            },
          ],
          reasonDe: `Rechenfehler im angegebenen Zwischenschritt (${Number(actual.toPrecision(4))} ≠ ${claimed}).`,
          mistakeDe: `Rechenschritt ergibt ${Number(actual.toPrecision(4))}, angegeben wurde ${claimed}.`,
          correctionDe: 'Arithmetischen Rechenschritt und Einheiten erneut prüfen.',
        };
      }
      return {
        detected: true,
        verdict: 'unverifiable',
        errorOrigin: 'insufficient-data',
        modelName: 'Arithmetik geprüft (ohne Fachmodell)',
        checks: [
          {
            criterion: 'formula',
            status: 'missing',
            detailDe: 'Kein deterministisches Fachformelmodell für diese Gleichung registriert.',
          },
          { criterion: 'substitution', status: 'skipped', detailDe: 'Nicht gegen Fachmodell prüfbar.' },
          {
            criterion: 'steps',
            status: 'pass',
            detailDe: `Arithmetischer Zwischenschritt stimmt (${Number(actual.toPrecision(4))} ≈ ${claimed}).`,
          },
          { criterion: 'units', status: 'skipped', detailDe: 'Keine erwartete SI-Zieldimension registriert.' },
          { criterion: 'result', status: 'skipped', detailDe: 'Ohne Fachmodell nicht automatisch als bestanden gewertet.' },
        ],
        reasonDe: 'Arithmetik konsistent, aber kein Fachmodell zur vollständigen Validierung — bleibt Pending.',
      };
    }
  }

  return {
    detected: true,
    verdict: 'unverifiable',
    errorOrigin: 'insufficient-data',
    checks: [
      { criterion: 'formula', status: 'missing', detailDe: 'Kein deterministisches Fachmodell für diese Rechnung.' },
      { criterion: 'substitution', status: 'missing', detailDe: 'Parameterzuordnung nicht deterministisch verifizierbar.' },
      { criterion: 'steps', status: 'missing', detailDe: 'Kein auswertbarer Rechenschritt gefunden.' },
      { criterion: 'units', status: 'skipped', detailDe: 'Keine Zieldimension hinterlegt.' },
      { criterion: 'result', status: 'skipped', detailDe: 'Wird nicht automatisch als bestanden gewertet.' },
    ],
    reasonDe: 'Rechenantwort erkannt, aber nicht deterministisch verifizierbar — bleibt Pending.',
  };
}

/**
 * Main entry point for deterministic calculation validation.
 */
export function validateCalculation(
  userMessage: string,
  assistantReply: string
): CalculationValidationResult {
  const kineticsRes = validateFirstOrderKinetics(userMessage, assistantReply);
  if (kineticsRes) return kineticsRes;

  const genericRes = validateGenericCalculation(assistantReply);
  if (genericRes) return genericRes;

  return {
    detected: false,
    verdict: 'unverifiable',
    checks: [],
    reasonDe: 'Keine prüfbare Berechnung erkannt.',
  };
}
