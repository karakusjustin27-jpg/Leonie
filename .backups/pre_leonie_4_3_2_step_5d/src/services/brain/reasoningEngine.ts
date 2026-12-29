import {
  EPISTEMIC_LABELS_DE,
  type KnowledgeDomain,
  type KnowledgeEntry,
  type ReasoningTrace,
} from '../../types/brain';
import { findRelevantKnowledge } from './knowledgeStore';

const DOMAIN_PATTERNS: Array<{ domain: KnowledgeDomain; pattern: RegExp }> = [
  {
    domain: 'Mathematik',
    pattern: /(mathe|mathematik|gleichung|beweis|primzahl|integral|ableitung|wahrscheinlichkeit|stochastik|statistik|dreieck|pythagoras|prozent|rechnen|formel|logik|modulo|bruch|vektor|matrix|topologie)/i,
  },
  {
    domain: 'Physik',
    pattern: /(physik|energieerhalt|energie|kraft|masse|gravitation|schwerkraft|lichtgeschwindigkeit|quanten|relativität|thermodynamik|entropie|perpetuum|spannung|strom|widerstand|druck|geschwindigkeit|beschleunigung|frequenz|welle|wirkungsgrad|kernfusion|kernspaltung|plasma|supraleiter|laser|\batom\b|\bfusion\b)/i,
  },
  {
    domain: 'Chemie',
    pattern: /(chemie|molekül|reaktion|säure|base|ph-wert|oxidation|wasserstoff|sauerstoff|kohlenstoff|salz|bindung|katalysator|katalyse|periodensystem|phlogiston|\batom\b|\belement\b|\bh2o\b|\bco2\b)/i,
  },
  {
    domain: 'Biologie',
    pattern: /(biologie|\bdna\b|\brna\b|genetik|evolution|zelle|mitochondri|bakteri|virus|photosynthese|protein|enzym|stoffwechsel|gehirn|nerven|organismus|abiogenese|ökosystem|impfung)/i,
  },
  {
    domain: 'Astronomie',
    pattern: /(astronomie|exoplanet|planet|sonne|supernova|neutronenstern|galaxie|schwarzes loch|universum|urknall|dunkle materie|dunkle energie|komet|orbit|satellit|lichtjahr|flache erde|kosmos|\bmond\b|\bstern\b|\bmars\b|\berde\b)/i,
  },
  {
    domain: 'Informatik',
    pattern: /(informatik|algorithmus|datenstruktur|komplexität|o-notation|p vs np|datenbank|verschlüsselung|kryptografie|compiler|betriebssystem|netzwerk|protokoll|software|speicher|binär|\bapi\b|\bcpu\b|\bgpu\b|\bki\b|\bmodell\b)/i,
  },
  {
    domain: 'Naturwissenschaften',
    pattern: /(wissenschaft|forschung|studie|hypothese|theorie|beweis|kausalität|korrelation|experiment|falsifizierbar|klima|geologie|meteorologie|ökologie|fakt|widerlegt)/i,
  },
  {
    domain: 'Technik',
    pattern: /(technik|maschine|motor|akku|batterie|solar|photovoltaik|windkraft|heizung|wärmepumpe|reaktor|tokamak|halbleiter|funk|sensor|elektronik|roboter|werkstoff|schaltung|wirkungsgrad|ingenieur|\bgps\b)/i,
  },
];

const REASONING_TRIGGER_RE =
  /(warum|wieso|weshalb|erklär|wie funktioniert|vergleich|unterschied|vor-?\s*und\s*nachteile|was ist besser|logisch|beweis|widerspruch|schlussfolger|ursache|wirkung|folge|wenn.*dann|angenommen|kann man|ist es möglich|stimmt es|widerlegt|perpetuum|flache erde|korrelation|kausalität|hypothese|theorie|mathemat|physik|chemie|biologie|astronomie|informatik|thermodynamik|relativität|quanten|kernfusion|wahrscheinlichkeit|stochastik|entropie|photovoltaik|supraleiter|\bdna\b|evolution|komplexität|dunkle materie|phlogiston|\bgps\b)/i;

const SMALLTALK_FASTPATH_RE =
  /^(hey|hi|hallo|moin|servus|na|was geht|wie geht'?s?|was machst du|mir ist langweilig|erzähl mal|was gibt'?s neues|was gibts neues|schreib mal|gute nacht|guten morgen|danke|ok|okay|nice|cool|lol|haha|ja|nein|jo|hm+)\b[!.?\s]*$/i;

export function needsDeepReasoning(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 12) return false;
  if (SMALLTALK_FASTPATH_RE.test(clean)) return false;
  return REASONING_TRIGGER_RE.test(clean);
}

export function detectDomains(text: string): KnowledgeDomain[] {
  const found: KnowledgeDomain[] = [];
  for (const item of DOMAIN_PATTERNS) {
    if (item.pattern.test(text) && !found.includes(item.domain)) {
      found.push(item.domain);
    }
  }
  return found;
}

const CONTRADICTION_RULES: Array<{
  pattern: RegExp;
  message: string;
}> = [
  {
    pattern: /perpetuum\s*mobile|energie\s+aus\s+(?:dem\s+)?nichts|(?:mehr\s+energie\s+(?:raus|erzeugt|abgibt).*als\s+(?:rein|aufnimmt))|wirkungsgrad\s*(?:>|über)\s*100/i,
    message:
      'Widerspruch zu den Hauptsätzen der Thermodynamik: Energie kann weder aus dem Nichts erzeugt werden noch übersteigt der Wirkungsgrad realer Maschinen 100 %.',
  },
  {
    pattern: /flache\s+erde|erde\s+ist\s+(?:eine\s+)?scheibe/i,
    message:
      'Widerspruch zu unabhängigen Messungen aus Astronomie, Geodäsie und Raumfahrt: Die Erde ist ein annähernd kugelförmiges Rotationsellipsoid (Geoid).',
  },
  {
    pattern: /korrelation\s+(?:beweist|heißt\s+immer|bedeutet\s+immer)\s+kausalität/i,
    message:
      'Logischer Fehlschluss: Gleichzeitiges Auftreten (Korrelation) beweist allein noch keine Ursache-Wirkungs-Beziehung (Kausalität).',
  },
  {
    pattern: /phlogiston/i,
    message:
      'Historischer Widerspruch: Die Phlogiston-Theorie wurde durch Massenbilanz-Messungen bei Verbrennungen und die Sauerstoff-Theorie widerlegt.',
  },
  {
    pattern: /gleichzeitig.*(?:bewiesen|sicher).*(?:aber|und).*(?:unbewiesen|ungeklärt|widerlegt|unmöglich)/i,
    message:
      'Interner Widerspruch in der Aussage: Etwas kann im selben Kontext nicht gleichzeitig bewiesen und unbewiesen bzw. widerlegt sein.',
  },
  {
    pattern: /(?:100\s*%|garantiert|immer).*(?:vielleicht|eventuell|nie)/i,
    message:
      'Spannungsverhältnis in der Aussage: Eine absolute Behauptung („100 %“, „immer“) widerspricht einer Einschränkung („vielleicht“, „nie“) — Rahmenbedingungen klären.',
  },
];

function extractCauseEffect(text: string): string[] {
  const links: string[] = [];
  const patterns: Array<{ re: RegExp; format: (a: string, b: string) => string }> = [
    {
      re: /weil\s+([^,.;!?]{4,90})/i,
      format: (cause) => `Genannte Ursache: „${cause.trim()}“ → prüfen, ob dieser Zusammenhang wirklich hinreichend ist.`,
    },
    {
      re: /wenn\s+([^,.;!?]{4,80}),?\s+dann\s+([^,.;!?]{4,80})/i,
      format: (cond, res) => `Bedingung → Folge: Wenn „${cond.trim()}“, dann „${res.trim()}“.`,
    },
    {
      re: /([^,.;!?]{4,80})\s+(?:führt zu|bewirkt|verursacht)\s+([^,.;!?]{4,80})/i,
      format: (a, b) => `Ursache → Wirkung: „${a.trim()}“ → „${b.trim()}“.`,
    },
    {
      re: /deshalb|darum|folglich|daher/i,
      format: () => 'Schlussfolgerung im Text erkannt: Prüfen, ob die Prämisse den Schluss tatsächlich trägt.',
    },
  ];

  for (const p of patterns) {
    const m = text.match(p.re);
    if (m) {
      links.push(p.format(m[1] ?? '', m[2] ?? ''));
    }
  }
  return links;
}

function extractComparisons(text: string): string[] {
  const options: string[] = [];
  const vsMatch = text.match(/([a-zäöüß0-9\s-]{2,35})\s+(?:oder|vs\.?|gegenüber|versus|im vergleich zu)\s+([a-zäöüß0-9\s-]{2,35})/i);
  if (vsMatch) {
    options.push(`Option A: ${vsMatch[1].trim()}`);
    options.push(`Option B: ${vsMatch[2].trim().replace(/[?!.,]+$/, '')}`);
  } else if (/(vor-?\s*und\s*nachteile|unterschied|besser|vergleich)/i.test(text)) {
    options.push('Mindestens zwei Lösungswege nach Aufwand, Zuverlässigkeit und Nebenwirkungen vergleichen.');
  }
  return options;
}

function detectMissingInfo(text: string, domains: KnowledgeDomain[]): string[] {
  const questions: string[] = [];
  const lower = text.toLowerCase();
  const wordCount = text.trim().split(/\s+/).length;

  if (/\b(das|es|dies|diese[rs]?)\b/.test(lower) && wordCount <= 7 && domains.length === 0) {
    questions.push('Worauf genau beziehst du dich? Nenne bitte kurz den konkreten Gegenstand oder Kontext.');
  }
  if (/(vergleich|besser|entscheid|welches|welche)/.test(lower) && !/(ziel|kriterium|budget|zeit|schnell|genau|sicher|strom|platz)/.test(lower)) {
    questions.push('Nach welchem Kriterium soll verglichen werden (z. B. Kosten, Genauigkeit, Tempo oder Aufwand)?');
  }
  if (/(berechne|rechne|wie groß|wie viel|wie lange)/.test(lower) && !/\d/.test(lower)) {
    questions.push('Welche konkreten Zahlenwerte oder Einheiten sind gegeben?');
  }
  if (/(klima|wetter|prognose|zukunft)/.test(lower) && !/(ort|stadt|region|jahr|zeitraum)/.test(lower)) {
    questions.push('Für welche Region und welchen Zeitraum gilt die Frage?');
  }
  return questions.slice(0, 3);
}

const REFUTATION_META_TOKENS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen',
  'und', 'oder', 'aber', 'weil', 'dass', 'wenn', 'dann', 'doch', 'noch', 'schon',
  'auch', 'nur', 'sehr', 'mehr', 'mal', 'sich', 'sind', 'wird', 'kann', 'muss',
  'haben', 'mit', 'von', 'für', 'auf', 'aus', 'bei', 'beim', 'nach', 'über', 'unter',
  'durch', 'gegen', 'während', 'wegen', 'trotz', 'zwischen', 'wie', 'was', 'wer',
  'nicht', 'kein', 'keine', 'keinen', 'keiner', 'ohne', 'diese', 'dieser', 'dieses',
  'diesem', 'diesen', 'alle', 'jeder', 'jede', 'jedes', 'sowie', 'solche', 'solcher',
  'welche', 'welcher', 'welches', 'seine', 'seiner', 'ihre', 'ihrer', 'bleibt', 'bleiben',
  'enthält', 'enthielten', 'wurde', 'wurden', 'werden', 'worden', 'seien', 'hätte',
  'könnte', 'müsste', 'sollte', 'gibt', 'geben', 'gilt', 'gelten', 'besagt', 'beschreibt',
  'behauptung', 'theorie', 'annahme', 'vorstellung', 'widerlegt', 'falsch',
  'unmöglich', 'widerspricht', 'faktencheck', 'irrtum', 'weltbild', 'eindeutig',
  'historische', 'historisch', 'messung', 'messungen', 'wissenschaftlich',
  'physikalisch', 'chemisch', 'astronomisch', 'unabhängige', 'hauptsatz', 'hauptsätze',
]);

function isRefutedKnowledgeEntry(entry: KnowledgeEntry): boolean {
  return entry.category === 'refuted' || entry.status === 'refuted';
}

function tokenizeSemanticDe(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-zäöüß0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !REFUTATION_META_TOKENS.has(w));
}

function tokensMatchDe(a: string, b: string): boolean {
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  if (minLen >= 5 && Math.abs(a.length - b.length) <= 3) {
    return a.startsWith(b) || b.startsWith(a);
  }
  return false;
}

function countTokenMatches(sourceTokens: string[], targetTokens: string[]): number {
  const uniqueTarget = Array.from(new Set(targetTokens));
  let hits = 0;
  for (const t of uniqueTarget) {
    if (sourceTokens.some((q) => tokensMatchDe(q, t))) {
      hits += 1;
    }
  }
  return hits;
}

function extractRefutedClaimClause(content: string): string {
  return content
    .replace(/,?\s*(?:ist|wurde|wird)\s+durch\b.*$/i, '')
    .replace(/,?\s*widerspricht\s+dem\b.*$/i, '')
    .trim();
}

/**
 * Determines whether a query actually asserts/targets a refuted entry rather than
 * merely overlapping on shared domain words (e.g., "Erde", "Energie", "Verbrennen")
 * while supporting a scientifically valid opposing principle.
 */
function doesClaimTargetRefutedEntry(
  cleanQuery: string,
  refutedEntry: KnowledgeEntry,
  rawRelevant: KnowledgeEntry[],
  allEntries: KnowledgeEntry[]
): boolean {
  const queryTokens = tokenizeSemanticDe(cleanQuery);
  if (queryTokens.length === 0) return false;

  const byId = new Map(allEntries.map((e) => [e.id, e]));
  const contradictingValidPartners: KnowledgeEntry[] = [];
  for (const e of allEntries) {
    for (const rel of e.relations ?? []) {
      if (rel.type !== 'contradicts') continue;
      if (rel.fromId === refutedEntry.id) {
        const p = byId.get(rel.toId);
        if (p && !isRefutedKnowledgeEntry(p)) contradictingValidPartners.push(p);
      } else if (rel.toId === refutedEntry.id) {
        const p = byId.get(rel.fromId) ?? e;
        if (!isRefutedKnowledgeEntry(p)) contradictingValidPartners.push(p);
      }
    }
  }

  const sameDomainValid = rawRelevant.filter(
    (e) => e.id !== refutedEntry.id && !isRefutedKnowledgeEntry(e) && e.domain === refutedEntry.domain
  );
  const partnerTitleTokens = Array.from(
    new Set(
      [...contradictingValidPartners, ...sameDomainValid].flatMap((p) =>
        tokenizeSemanticDe(p.title)
      )
    )
  );

  const refutedTitleTokens = tokenizeSemanticDe(refutedEntry.title).filter(
    (t) => !partnerTitleTokens.some((pt) => tokensMatchDe(pt, t))
  );
  const titleHits = countTokenMatches(queryTokens, refutedTitleTokens);
  if (titleHits >= 1) {
    return true;
  }

  // Fallback for paraphrases that omit the refuted entry's title terms:
  // require multiple distinguishing claim tokens AND stronger overlap than competing valid entries.
  const claimClause = extractRefutedClaimClause(refutedEntry.content);
  const distinguishingClaimTokens = tokenizeSemanticDe(claimClause).filter(
    (t) => !partnerTitleTokens.some((pt) => tokensMatchDe(pt, t))
  );
  const claimHits = countTokenMatches(queryTokens, distinguishingClaimTokens);
  if (claimHits < 2) {
    return false;
  }

  const validCandidates = rawRelevant.filter((e) => !isRefutedKnowledgeEntry(e));
  if (validCandidates.length === 0) {
    return true;
  }

  const refutedScore = countTokenMatches(queryTokens, [
    ...refutedTitleTokens,
    ...distinguishingClaimTokens,
  ]);
  const maxValidScore = Math.max(
    ...validCandidates.map((v) =>
      countTokenMatches(queryTokens, tokenizeSemanticDe(`${v.title} ${v.content} ${v.source}`))
    )
  );
  return refutedScore > maxValidScore;
}

export function analyzeProblemLocally(
  query: string,
  knowledgeEntries: KnowledgeEntry[]
): ReasoningTrace {
  const clean = query.trim();
  const deep = needsDeepReasoning(clean);
  const detectedDomains = detectDomains(clean);
  const rawRelevant =
    deep || detectedDomains.length > 0
      ? findRelevantKnowledge(clean, knowledgeEntries, 6)
      : [];

  const targetedRefutedIds = new Set<string>();
  for (const entry of rawRelevant) {
    if (
      isRefutedKnowledgeEntry(entry) &&
      doesClaimTargetRefutedEntry(clean, entry, rawRelevant, knowledgeEntries)
    ) {
      targetedRefutedIds.add(entry.id);
    }
  }

  const hasValidRelevant = rawRelevant.some((e) => !isRefutedKnowledgeEntry(e));
  const relevantKnowledge = rawRelevant
    .filter(
      (e) =>
        !isRefutedKnowledgeEntry(e) ||
        targetedRefutedIds.has(e.id) ||
        !hasValidRelevant
    )
    .slice(0, 4);

  const contradictions: string[] = [];
  for (const rule of CONTRADICTION_RULES) {
    if (rule.pattern.test(clean)) {
      contradictions.push(rule.message);
    }
  }

  // Cross-check only against genuinely targeted refuted entries (never generic word co-matches)
  for (const entry of relevantKnowledge) {
    if (isRefutedKnowledgeEntry(entry) && targetedRefutedIds.has(entry.id)) {
      const note = `Gespeicherter Faktencheck (${entry.title}): ${EPISTEMIC_LABELS_DE.refuted}.`;
      if (!contradictions.some((c) => c.includes(entry.title))) {
        contradictions.push(note);
      }
    }
  }

  // Check active graph contradictions between two non-refuted positive knowledge entries
  const byId = new Map(knowledgeEntries.map((e) => [e.id, e]));
  const relevantIds = new Set(relevantKnowledge.map((e) => e.id));
  const seenPairs = new Set<string>();
  for (const entry of knowledgeEntries) {
    for (const rel of entry.relations ?? []) {
      if (rel.type !== 'contradicts') continue;
      const fromEntry = byId.get(rel.fromId) ?? entry;
      const toEntry = byId.get(rel.toId);
      if (!toEntry || fromEntry.id === toEntry.id) continue;
      const pairKey = [fromEntry.id, toEntry.id].sort().join('::');
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      if (!relevantIds.has(fromEntry.id) && !relevantIds.has(toEntry.id)) continue;
      if (!isRefutedKnowledgeEntry(fromEntry) && !isRefutedKnowledgeEntry(toEntry)) {
        const msg = `Graph-Widerspruch (${fromEntry.title} ↔ ${toEntry.title}): ${rel.note || 'Explizit als Widerspruch im Wissensgraph markiert.'}`;
        if (!contradictions.includes(msg)) {
          contradictions.push(msg);
        }
      }
    }
  }

  const causeEffectLinks = extractCauseEffect(clean);
  const comparisonOptions = extractComparisons(clean);
  const missingInfoQuestions = detectMissingInfo(clean, detectedDomains);

  const cautions: string[] = [];
  const hasOpenQuestion = relevantKnowledge.some((e) => e.category === 'open-question');
  const hasAssumptionOrHyp = relevantKnowledge.some(
    (e) => e.category === 'assumption' || e.category === 'hypothesis'
  );
  const hasRefuted = relevantKnowledge.some((e) => e.category === 'refuted') || contradictions.length > 0;

  if (hasRefuted) {
    cautions.push('Mindestens eine enthaltene Annahme oder ein Bezug ist wissenschaftlich widerlegt.');
  }
  if (hasOpenQuestion) {
    cautions.push('Hier gibt es eine ungeklärte wissenschaftliche Frage — keine Sicherheit vortäuschen.');
  }
  if (hasAssumptionOrHyp) {
    cautions.push('Enthält Annahmen oder Modelle/Theorien — klar von endgültig bewiesenen Fakten trennen.');
  }
  if (relevantKnowledge.length === 0 && detectedDomains.length > 0) {
    cautions.push('Kein direkter gespeicherter Eintrag im Wissensspeicher — ggf. Lernaufgabe anlegen oder online verifizieren.');
  }

  const steps: string[] = [
    `1. Problem erfassen: „${clean.slice(0, 120)}${clean.length > 120 ? '…' : ''}“${detectedDomains.length ? ` (Gebiet: ${detectedDomains.join(', ')})` : ''}`,
    `2. Vorwissen abgleichen: ${relevantKnowledge.length} relevante Einträge im lokalen Wissensspeicher gefunden.`,
  ];
  if (causeEffectLinks.length > 0) {
    steps.push(`3. Ursache-Wirkung prüfen: ${causeEffectLinks[0]}`);
  } else {
    steps.push('3. Prämissen prüfen: Keine explizite Kausalbehauptung erkannt; Aussagen auf Plausibilität testen.');
  }
  if (contradictions.length > 0) {
    steps.push(`4. Widerspruchsprüfung: ${contradictions.length} Konflikt(e) / widerlegte Behauptung(en) erkannt.`);
  } else {
    steps.push('4. Widerspruchsprüfung: Kein offensichtlicher Widerspruch zu den gespeicherten Grundregeln erkannt.');
  }
  if (comparisonOptions.length > 0) {
    steps.push(`5. Alternativen vergleichen: ${comparisonOptions.join(' | ')}`);
  }
  if (missingInfoQuestions.length > 0) {
    steps.push(`6. Fehlende Infos markiert: gezielt nachfragen statt raten (${missingInfoQuestions.length} Frage(n)).`);
  } else {
    steps.push('6. Schlussfolgerung ableiten und bei Unsicherheit offen korrigieren.');
  }

  const epistemicSummary =
    relevantKnowledge.length > 0
      ? relevantKnowledge
          .map((e) => `${e.title}: ${EPISTEMIC_LABELS_DE[e.category]} (${e.confidence} %)`)
          .join(' · ')
      : 'Keine zugeordneten Einträge im lokalen Wissensspeicher.';

  const conclusionHint =
    contradictions.length > 0
      ? 'Widerspruch klar benennen, mit geprüfter Grundlage richtigstellen und keine falsche Prämisse übernehmen.'
      : missingInfoQuestions.length > 0
        ? 'Fehlende Informationen kurz und konkret erfragen, bevor eine feste Empfehlung gegeben wird.'
        : hasOpenQuestion
          ? 'Offen sagen, was die Wissenschaft sicher weiß und welcher Teil noch ungeklärt ist.'
          : hasAssumptionOrHyp
            ? 'Zwischen belegten Fakten und gut begründeten Annahmen bzw. Theorien sauber unterscheiden.'
            : 'Nachvollziehbar und direkt auf Basis von Logik und gesichertem Wissen antworten.';

  return {
    query: clean,
    needsReasoning: deep || contradictions.length > 0 || relevantKnowledge.length > 0,
    detectedDomains,
    steps,
    causeEffectLinks,
    comparisonOptions,
    contradictions,
    missingInfoQuestions,
    relevantKnowledge,
    cautions,
    conclusionHint,
    epistemicSummary,
  };
}

export function formatReasoningContextForPrompt(trace: ReasoningTrace): string {
  if (!trace.needsReasoning) return '';

  const lines: string[] = [
    'DENK- & WAHRHEITSPRÜFUNG (interner Leitfaden — antworte trotzdem in Leonies natürlichem Deutsch ohne trockene Listen!):',
  ];

  if (trace.detectedDomains.length > 0) {
    lines.push(`- Fachgebiet(e): ${trace.detectedDomains.join(', ')}`);
  }

  if (trace.relevantKnowledge.length > 0) {
    lines.push('- Gespeichertes Wissen (strikt getrennt von persönlichen Erinnerungen):');
    for (const k of trace.relevantKnowledge.slice(0, 4)) {
      lines.push(
        `  * [${EPISTEMIC_LABELS_DE[k.category]}, ${k.confidence} %, Quelle: ${k.source}] ${k.title}: ${k.content}`
      );
    }
  }

  if (trace.contradictions.length > 0) {
    lines.push('- ERKANNTE WIDERSPRÜCHE / WIDERLEGTE BEHAUPTUNGEN:');
    for (const c of trace.contradictions) lines.push(`  * ${c}`);
  }

  if (trace.causeEffectLinks.length > 0) {
    lines.push(`- Ursache/Wirkung: ${trace.causeEffectLinks[0]}`);
  }

  if (trace.missingInfoQuestions.length > 0) {
    lines.push(`- Fehlende Info (ggf. genau 1 gezielte Rückfrage): ${trace.missingInfoQuestions[0]}`);
  }

  for (const caution of trace.cautions.slice(0, 2)) {
    lines.push(`- Vorsicht: ${caution}`);
  }

  lines.push(`- Leitlinie: ${trace.conclusionHint}`);
  lines.push(
    '- WICHTIG: Stelle Annahmen, Hypothesen oder ungeklärte Fragen niemals als endgültig bewiesene Fakten dar. Korrigiere eigene Irrtümer ehrlich. Bleibe trotzdem ganz Leonie — locker, direkt, nicht wie ein Lexikon.'
  );

  return lines.join('\n').slice(0, 2200);
}
