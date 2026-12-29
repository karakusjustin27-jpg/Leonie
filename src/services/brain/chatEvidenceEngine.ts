import type { KnowledgeEntry } from '../../types/brain';
import type {
  CompetenceEventType,
  CompetenceLevel,
  EvidenceErrorOrigin,
  EvidenceValidationMethod,
  EvidenceValidationVerdict,
  PendingChatEvidence,
  PendingEvidenceResolution,
  TransferRelationCheck,
  ValidationCheckDetail,
} from '../../types/competence';
import {
  advanceCompetenceOnEvent,
  buildEvidenceDedupKey,
  ensureCompetenceRecord,
} from './competenceEngine';
import { analyzeProblemLocally } from './reasoningEngine';
import {
  hasSubstantiveCalculation,
  validateCalculation,
} from './calculationValidator';

export type EvidenceAssignmentStatus = 'matched' | 'unassigned' | 'ambiguous';

export interface ChatEvidenceCandidate {
  detected: boolean;
  eventType?: Extract<
    CompetenceEventType,
    'mistake' | 'correction' | 'comprehension' | 'apply' | 'transfer'
  >;
  topicHint: string;
  fallbackContext?: string;
  summaryDe: string;
  score?: number;
  mistake?: string;
  correction?: string;
  explicitEntryId?: string;
  turnId?: string;
  stage?: 'detected' | 'validated';
  validationVerdict?: EvidenceValidationVerdict;
  validationMethod?: EvidenceValidationMethod;
  errorOrigin?: EvidenceErrorOrigin;
  validationChecks?: ValidationCheckDetail[];
  transferRelation?: TransferRelationCheck;
}

export interface DisambiguationResult {
  status: EvidenceAssignmentStatus;
  entry?: KnowledgeEntry;
  score: number;
  secondScore: number;
  reasonDe: string;
}

export interface ChatEvidenceApplicationResult {
  applied: boolean;
  duplicateSkipped: boolean;
  assignmentStatus: EvidenceAssignmentStatus;
  entryId?: string;
  entryTitle?: string;
  eventType?: CompetenceEventType;
  evidenceId?: string;
  levelBefore?: CompetenceLevel;
  levelAfter?: CompetenceLevel;
  reasonDe: string;
  pendingCandidate?: PendingChatEvidence;
  entries: KnowledgeEntry[];
}

export interface ChatEvidenceBatchResult {
  appliedResults: ChatEvidenceApplicationResult[];
  skippedDuplicates: number;
  rejectedResults: ChatEvidenceApplicationResult[];
  entries: KnowledgeEntry[];
}

const STOP_WORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen',
  'und', 'oder', 'aber', 'weil', 'dass', 'wenn', 'dann', 'doch', 'noch', 'schon',
  'auch', 'nur', 'sehr', 'mehr', 'mal', 'mir', 'mich', 'dir', 'dich', 'sich', 'wir',
  'ihr', 'sie', 'uns', 'ist', 'sind', 'war', 'wird', 'kann', 'muss', 'soll', 'hat',
  'haben', 'mit', 'von', 'für', 'auf', 'aus', 'bei', 'nach', 'über', 'unter', 'wie',
  'was', 'wer', 'wo', 'wann', 'warum', 'wieso', 'kannst', 'weißt', 'gibt', 'man',
  'echt', 'wirklich', 'halt', 'einfach', 'bitte', 'sag', 'erklär', 'erkläre',
  'leonie', 'genau', 'eigentlich', 'funktioniert', 'funktionieren', 'bedeutet',
  'nein', 'falsch', 'richtig', 'stimmt', 'nicht', 'sondern', 'thema', 'frage',
]);

function tokenizeTechnical(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-zäöüß0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds valid KnowledgeEntry IDs explicitly referenced in chat text (e.g. `seed_tech_gps`).
 */
export function extractExplicitEntryIds(
  text: string,
  knowledge: KnowledgeEntry[]
): string[] {
  const found: string[] = [];
  for (const entry of knowledge) {
    if (!entry.id || entry.id.length < 4) continue;
    const re = new RegExp(`\\b${escapeRegExp(entry.id)}\\b`);
    if (re.test(text)) {
      found.push(entry.id);
    }
  }
  return found;
}

/**
 * Checks whether a chat turn warrants scientific/competence evidence inspection.
 * Casual smalltalk always returns false (0 latency, 0 API overhead).
 */
export function shouldInspectChatTurnForEvidence(
  userMessage: string,
  assistantReply: string
): boolean {
  const u = userMessage.trim();
  const a = assistantReply.trim();
  // Content-based guard replaces rigid 10/25 character cutoffs:
  // only ignore empty fragments or greetings.
  if (u.length < 4 || a.length < 6) return false;

  const isSmalltalk =
    /^(hi|hey|hallo|moin|servus|danke|danke dir|ok|okay|alles klar|wie geht|guten morgen|gute nacht|tschüss)[!?. ]*$/i.test(
      u
    );
  if (isSmalltalk) return false;

  if (hasSubstantiveCalculation(a)) return true;

  const combined = `${u}\n${a}`;
  return /(warum|wieso|weshalb|mechanismus|ursache|wirkung|weil|dadurch|deshalb|deswegen|somit|aufgrund|kausal|zusammenhang|energie|kraft|orbit|satellit|gps|relativit|quanten|atom|molekül|wasser|dipol|zell|atp|mitochondr|dna|rna|ribozym|enzym|kinetik|michaelis|katalys|reaktion|halbwertszeit|abiogenese|stoffwechsel|membran|selektion|evolution|primzahl|algorithm|komplexität|verschlüssel|rsa|wirkungsgrad|thermodynamik|perpetuum|phlogiston|massenerhaltung|drehimpuls|perigäum|apogäum|kepler|ellipse|planet|geoid|scheibe|dunkle materie|falsch|stimmt nicht|korrigier|korrektur|richtigstell|fehler|verwechs|irrtum|widerleg|zentrifugal|zentripetal|gravitation|übertrag|anwend|beispiel|berechn|formel|gleichung|beweis|\bmol\b|szenario|analog|mars|mond|hypothese|forschungsfrage|forschungsplan|beleg|falsifizier|wissenseintrag|seed_|evidenz)/i.test(
    combined
  );
}

/**
 * Sanitizes abstracted technical summaries so no private conversational filler leaks into competence history.
 */
export function sanitizeTechnicalSummary(text: string, maxLen = 140): string {
  return text
    .replace(/\b(ich|du|mein|meine|meiner|meinen|mir|dir|dich|mich)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Strictly matches a topic hint / query to at most ONE KnowledgeEntry if and only if
 * the match score and uniqueness margin exceed clear thresholds.
 * Ambiguous or missing matches NEVER touch competence state.
 */
export function disambiguateKnowledgeEntry(
  topicOrQuery: string,
  knowledge: KnowledgeEntry[],
  explicitEntryId?: string
): DisambiguationResult {
  if (explicitEntryId) {
    const exact = knowledge.find((e) => e.id === explicitEntryId);
    if (exact) {
      return {
        status: 'matched',
        entry: exact,
        score: 100,
        secondScore: 0,
        reasonDe: `Eindeutige ID-Zuordnung (${exact.id}).`,
      };
    }
  }

  const explicitInText = extractExplicitEntryIds(topicOrQuery, knowledge);
  if (explicitInText.length === 1) {
    const exact = knowledge.find((e) => e.id === explicitInText[0]);
    if (exact) {
      return {
        status: 'matched',
        entry: exact,
        score: 95,
        secondScore: 0,
        reasonDe: `Eindeutige Eintrags-ID im Fachkontext erkannt (${exact.id}).`,
      };
    }
  }

  const tokens = tokenizeTechnical(topicOrQuery);
  const lowerQuery = topicOrQuery.toLowerCase();
  if (tokens.length === 0) {
    return {
      status: 'unassigned',
      score: 0,
      secondScore: 0,
      reasonDe: 'Zu wenig fachliche Stichworte für eine eindeutige Zuordnung.',
    };
  }

  const scored = knowledge
    .map((entry) => {
      const titleLower = entry.title.toLowerCase();
      const bodyLower = entry.content.toLowerCase();
      const domainLower = entry.domain.toLowerCase();
      let score = 0;

      if (titleLower.length >= 5 && lowerQuery.includes(titleLower)) {
        score += 18;
      }
      if (lowerQuery.includes(domainLower)) {
        score += 2;
      }

      const uniqueTokens = Array.from(new Set(tokens));
      for (const tok of uniqueTokens) {
        const stem = tok.length >= 7 ? tok.slice(0, tok.length - 2) : null;
        if (titleLower.includes(tok)) {
          score += 7;
        } else if (stem && stem.length >= 5 && titleLower.includes(stem)) {
          score += 4;
        } else if (bodyLower.includes(tok)) {
          score += 3;
        } else if (stem && stem.length >= 5 && bodyLower.includes(stem)) {
          score += 1.5;
        }
      }

      return { entry, score };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];
  const topScore = top?.score ?? 0;
  const secondScore = second?.score ?? 0;

  if (!top || topScore < 10) {
    return {
      status: 'unassigned',
      score: topScore,
      secondScore,
      reasonDe: 'Kein Wissenseintrag erreicht die erforderliche Relevanzschwelle.',
    };
  }

  const margin = topScore - secondScore;
  if (secondScore > 0 && margin < 4 && topScore < secondScore * 1.35) {
    // Safe domain-only tie-breaker: ONLY when non-domain technical scores tie identically (margin === 2 from domain bonus)
    // and one entry's domain is explicitly mentioned while the other's is not.
    const topDomainHit = lowerQuery.includes(top.entry.domain.toLowerCase());
    const secondDomainHit = lowerQuery.includes(second.entry.domain.toLowerCase());
    if (topScore >= 12 && margin === 2 && topDomainHit && !secondDomainHit) {
      return {
        status: 'matched',
        entry: top.entry,
        score: topScore,
        secondScore,
        reasonDe: `Eindeutig per Fachbereich zugeordnet zu „${top.entry.title}“ (Score ${topScore}, Fachbereich ${top.entry.domain}).`,
      };
    }
    return {
      status: 'ambiguous',
      score: topScore,
      secondScore,
      reasonDe: `Mehrdeutig zwischen „${top.entry.title}“ (${topScore}) und „${second.entry.title}“ (${secondScore}).`,
    };
  }

  return {
    status: 'matched',
    entry: top.entry,
    score: topScore,
    secondScore,
    reasonDe: `Eindeutig zugeordnet zu „${top.entry.title}“ (Score ${topScore}, Abstand ${margin}).`,
  };
}

export interface TransferEvaluationResult {
  detected: boolean;
  verdict: EvidenceValidationVerdict;
  errorOrigin?: EvidenceErrorOrigin;
  checks: ValidationCheckDetail[];
  relation?: TransferRelationCheck;
  mistakeDe?: string;
  correctionDe?: string;
  reasonDe: string;
}

const KNOWN_PRINCIPLES: Array<{ label: string; re: RegExp; key: string }> = [
  { key: 'zentripetal', label: 'Gravitation / Zentripetalkraft', re: /(zentripetalkraft|gravitation(?:skraft)?)/i },
  { key: 'drehimpuls', label: 'Drehimpulserhaltung', re: /(drehimpuls(?:erhaltung)?|kepler)/i },
  { key: 'kinetik1', label: 'Reaktionskinetik 1. Ordnung', re: /(reaktionskinetik|1\.\s*ordnung|halbwertszeit)/i },
  { key: 'energie', label: 'Energieerhaltung / Thermodynamik', re: /(energieerhaltung|thermodynamik|perpetuum mobile|hauptsatz)/i },
  { key: 'katalyse', label: 'Katalyse / Ribozym-Aktivität', re: /(katalys|ribozym|enzym|michaelis)/i },
  { key: 'relativitaet', label: 'Relativistische Zeitdilatation', re: /(zeitdilatation|relativit)/i },
  { key: 'primzahlen', label: 'Primzahlen / Zahlentheorie', re: /(primzahl|rsa|faktorisier)/i },
];

const KNOWN_TARGET_SYSTEMS: Array<{ label: string; re: RegExp; key: string }> = [
  { key: 'mars', label: 'Mars-Orbit', re: /(mars[- ]?orbit|auf dem mars|mars\b|marsmasse)/i },
  { key: 'mond', label: 'Mond-Orbit', re: /(mond[- ]?orbit|auf dem mond|mond\b)/i },
  { key: 'galileo', label: 'Galileo-Satellitensystem', re: /\bgalileo\b/i },
  { key: 'eiskunst', label: 'Eiskunstläufer', re: /eiskunstläufer/i },
  { key: 'planet', label: 'Planeten-/Ellipsenbahn', re: /(perigäum|apogäum|planetenbahn|ellipse)/i },
  { key: 'kernzerfall', label: 'Radioaktiver Zerfall', re: /(radioaktiv|kernzerfall|isotop)/i },
  { key: 'enzym', label: 'Enzymkinetik', re: /\benzym\w*/i },
  { key: 'wasser_sieden', label: 'Sieden von Wasser', re: /(verdampft wasser|wasser.*sied|siedepunkt.*wasser)/i },
  { key: 'rover', label: 'Mars-Rover / Antrieb', re: /(mars[- ]?rover|rover)/i },
  { key: 'satellit', label: 'Satellitenorbit', re: /\bsatellit\w*/i },
];

/**
 * Evaluates whether a chat reply demonstrates a genuine, non-contradictory transfer
 * from an identifiable source principle to a distinct target system with explicit mapping.
 * Keywords alone NEVER suffice for a valid transfer.
 */
export function evaluateTransferRelation(
  userMessage: string,
  assistantReply: string,
  knowledge: KnowledgeEntry[]
): TransferEvaluationResult {
  const combined = `${userMessage}\n${assistantReply}`;
  const a = assistantReply.trim();
  const hasTransferKeyword =
    /(übertragen|überträgt|analogie|\banalog\b|selbes prinzip|anderes szenario|anderes system|neues beispiel|anwendung auf|vergleichbar mit|genauso wie|genauso bei|ebenso bei|auf dem mars|mars-orbit|mond-orbit|galileo|eiskunstläufer)/i.test(
      combined
    );
  if (!hasTransferKeyword) {
    return {
      detected: false,
      verdict: 'unverifiable',
      checks: [],
      reasonDe: 'Kein Transferbezug erkannt.',
    };
  }

  // 1. Detect explicit contradictions / false transfer claims in Leonie's reply
  const isRefuting =
    /(unmöglich|widerlegt|existiert nicht|scheinkraft|keine reale kraft|falsch|irrtum|nicht so)/i.test(a);
  const invertedAngularMomentum =
    /(drehimpuls|eiskunstläufer|perigäum|apogäum)/i.test(a) &&
    ((/(perigäum|kleinerem radius|näher|arme anzieht)/i.test(a) &&
      /\b(langsamer|geringere geschwindigkeit|nimmt ab)\b/i.test(a)) ||
      (/(apogäum|größerem radius|weiter weg|arme ausstreckt)/i.test(a) &&
        /\b(schneller|höhere geschwindigkeit|nimmt zu)\b/i.test(a))) &&
    !isRefuting;
  const centrifugalFalseTransfer =
    /zentrifugalkraft/i.test(a) &&
    /(hält|zieht|balanciert|gleichgewicht|reale kraft|drückt nach außen)/i.test(a) &&
    !isRefuting;
  const perpetualFalseTransfer =
    /perpetuum mobile/i.test(a) &&
    /(funktioniert|gilt auch|möglich|ohne energiezufuhr.*läuft)/i.test(a) &&
    !isRefuting;

  const replyTrace = analyzeProblemLocally(a, knowledge);
  const hasGeneralContradiction = replyTrace.contradictions.length > 0 && !isRefuting;

  // Detect source principle
  const matchedPrinciple = KNOWN_PRINCIPLES.find((p) => p.re.test(combined));
  const fallbackKnowledgeHit = knowledge.find(
    (k) => k.title.length >= 5 && combined.toLowerCase().includes(k.title.toLowerCase())
  );
  const sourcePrinciple =
    matchedPrinciple?.label ?? fallbackKnowledgeHit?.title ?? '';

  // Detect target system distinct from source principle!
  const targetMatches = KNOWN_TARGET_SYSTEMS.filter((t) => t.re.test(combined));
  const distinctTarget = targetMatches.find((t) => {
    const srcLower = sourcePrinciple.toLowerCase();
    return !srcLower.includes(t.key) && !srcLower.includes(t.label.toLowerCase());
  });

  // Check if reply merely repeats the same concept with "analog" ("Reaktion 1. Ordnung analog wie Reaktion 1. Ordnung")
  const sameSystemMatch = a.match(
    /([a-zäöüß0-9.\s-]{6,45})\s+(?:funktioniert|wirkt|gilt)\s+(?:analog|genauso)\s+(?:wie|als)\s+(?:eine?\s+)?([a-zäöüß0-9.\s-]{6,45})/i
  );
  const stripArticle = (s: string) =>
    s
      .toLowerCase()
      .trim()
      .replace(/^(?:die|der|das|ein|eine|einer|einem|einen)\s+/i, '')
      .trim();
  const isSelfParaphrase =
    Boolean(
      sameSystemMatch &&
        stripArticle(sameSystemMatch[1]).slice(0, 14) ===
          stripArticle(sameSystemMatch[2]).slice(0, 14)
    ) && !distinctTarget;

  // Explicit causal / structural mapping clause required
  const mappingMatch = a.match(
    /([^.!?\n]{10,160}\b(?:hängt(?:\s+\w+){0,5}\s+ab|wirkt(?:\s+\w+){0,4}\s+als|entspricht(?:\s+\w+){0,4}|führt(?:\s+\w+){0,4}\s+dazu|bleibt(?:\s+\w+){0,4}\s+(?:konstant|erhalten)|steigt|sinkt|proportional|umgekehrt|genauso.*?(?:weil|indem|dadurch)|übertragen auf[^.!?\n]{4,60}(?:gilt|ist|hängt|steigt|sinkt|bleibt|wirkt))\b[^.!?\n]{0,120})/i
  );
  const mappingClause = mappingMatch ? mappingMatch[1].trim().slice(0, 180) : '';

  // Cross-domain non-analogical jump check (e.g., prime numbers -> boiling water)
  const crossDomainAbsurd =
    /primzahl/i.test(combined) &&
    /verdampft wasser|siedepunkt/i.test(combined) &&
    !isRefuting;

  const checks: ValidationCheckDetail[] = [
    {
      criterion: 'source_principle',
      status: sourcePrinciple ? 'pass' : 'missing',
      detailDe: sourcePrinciple
        ? `Quellprinzip erkannt: ${sourcePrinciple}.`
        : 'Kein konkretes Quellprinzip eindeutig benannt.',
    },
    {
      criterion: 'target_system',
      status: isSelfParaphrase ? 'fail' : distinctTarget ? 'pass' : 'missing',
      detailDe: isSelfParaphrase
        ? 'Schein-Transfer: Zielsystem entspricht dem Quellsystem.'
        : distinctTarget
          ? `Abgrenzbares Zielsystem erkannt: ${distinctTarget.label}.`
          : 'Kein deutlich verschiedenes Zielsystem nachweisbar.',
    },
    {
      criterion: 'mapping',
      status: crossDomainAbsurd ? 'fail' : mappingClause ? 'pass' : 'missing',
      detailDe: crossDomainAbsurd
        ? 'Kein fachlicher Wirkungszusammenhang zwischen Quellprinzip und Zielsystem.'
        : mappingClause
          ? 'Strukturelle/kausale Wirkungsabbildung vorhanden.'
          : 'Schlüsselwort allein reicht nicht: explizite Wirkungsabbildung fehlt.',
    },
    {
      criterion: 'consistency',
      status:
        invertedAngularMomentum ||
        centrifugalFalseTransfer ||
        perpetualFalseTransfer ||
        hasGeneralContradiction
          ? 'fail'
          : crossDomainAbsurd
            ? 'fail'
            : 'pass',
      detailDe:
        invertedAngularMomentum
          ? 'Physikalischer Widerspruch: Drehimpulserhaltung umgekehrt dargestellt.'
          : centrifugalFalseTransfer
            ? 'Physikalischer Widerspruch: Zentrifugalkraft fälschlich als reale Haltekraft im Inertialsystem.'
            : perpetualFalseTransfer
              ? 'Physikalischer Widerspruch: Perpetuum mobile fälschlich als möglich behauptet.'
              : hasGeneralContradiction
                ? `Widerspruch zu gespeichertem Wissen: ${replyTrace.contradictions[0].slice(0, 100)}`
                : crossDomainAbsurd
                  ? 'Fachfremde Schein-Analogie ohne physikalische/logische Grundlage.'
                  : 'Kein Widerspruch zu gespeicherten Gesetzen festgestellt.',
    },
  ];

  const mistakeReason = invertedAngularMomentum
    ? 'Falsche Transferbehauptung: Drehimpulserhaltung im Perigäum/Apogäum umgekehrt dargestellt.'
    : centrifugalFalseTransfer
      ? 'Falsche Transferbehauptung: Zentrifugalkraft als reale Haltekraft im Orbit dargestellt.'
      : perpetualFalseTransfer
        ? 'Falsche Transferbehauptung: Perpetuum mobile fälschlich als übertragbar/möglich bezeichnet.'
        : hasGeneralContradiction
          ? sanitizeTechnicalSummary(replyTrace.contradictions[0], 160)
          : undefined;

  if (mistakeReason) {
    return {
      detected: true,
      verdict: 'invalid',
      errorOrigin: 'leonie-error',
      checks,
      relation: {
        sourcePrinciple: sourcePrinciple || 'unbekannt',
        targetSystem: distinctTarget?.label || 'unbekannt',
        mappingClause,
        consistencyVerdict: 'fail',
        reasonDe: mistakeReason,
      },
      mistakeDe: mistakeReason,
      correctionDe: 'Übertragenes Prinzip anhand der geltenden Erhaltungs- und Kraftgesetze korrigieren.',
      reasonDe: mistakeReason,
    };
  }

  if (isSelfParaphrase || crossDomainAbsurd) {
    return {
      detected: true,
      verdict: 'invalid',
      errorOrigin: crossDomainAbsurd ? 'leonie-error' : 'insufficient-data',
      checks,
      relation: {
        sourcePrinciple: sourcePrinciple || 'unbekannt',
        targetSystem: distinctTarget?.label || sourcePrinciple || 'identisch',
        mappingClause,
        consistencyVerdict: 'fail',
        reasonDe: crossDomainAbsurd
          ? 'Fachfremde Schein-Analogie ohne belastbaren Wirkmechanismus.'
          : 'Gleiches System umformuliert — kein echter Transfer.',
      },
      ...(crossDomainAbsurd
        ? {
            mistakeDe: 'Unbegründete Schein-Analogie zwischen fachfremden Prinzipien.',
            correctionDe: 'Nur Prinzipien mit tatsächlich gemeinsamem Wirkmechanismus übertragen.',
          }
        : {}),
      reasonDe: crossDomainAbsurd
        ? 'Fachfremde Schein-Analogie ohne fachliche Grundlage.'
        : 'Kein echter Transfer: Quell- und Zielsystem sind identisch.',
    };
  }

  if (!sourcePrinciple || !distinctTarget || !mappingClause) {
    return {
      detected: true,
      verdict: 'incomplete',
      errorOrigin: 'insufficient-data',
      checks,
      relation: {
        sourcePrinciple: sourcePrinciple || 'fehlt',
        targetSystem: distinctTarget?.label || 'fehlt',
        mappingClause,
        consistencyVerdict: 'unverifiable',
        reasonDe: 'Unvollständige Transferrelation (Quelle, Ziel oder Wirkungsabbildung fehlt).',
      },
      reasonDe: 'Transfer-Schlüsselwort erkannt, aber Beziehung zwischen Quellprinzip und Zielsystem unvollständig.',
    };
  }

  return {
    detected: true,
    verdict: 'valid',
    checks,
    relation: {
      sourcePrinciple,
      targetSystem: distinctTarget.label,
      mappingClause,
      consistencyVerdict: 'pass',
      reasonDe: `Nachvollziehbarer Transfer von „${sourcePrinciple}“ auf „${distinctTarget.label}“ (ohne Widerspruch).`,
    },
    reasonDe: `Transferrelation geprüft (${sourcePrinciple} → ${distinctTarget.label}); lokale Erkennung vergibt keinen künstlichen Score.`,
  };
}

/**
 * Deterministic local/offline Chat-to-Brain multi-evidence extraction (LEONIE 4.3.2).
 * Strictly enforces:
 * - Content-based detection (NO rigid 25/60/80 char gates).
 * - NO hardcoded scores (80/82) for unvalidated explanations or transfers.
 * - Calculations validated across all 5 SI dimensions (1 L = 10^-3 m³).
 * - Transfer requires source principle -> distinct target system -> causal mapping -> consistency.
 * - Error origin strictly isolates 'leonie-error' from 'task-error', 'user-misconception',
 *   'interpretation-error', and 'insufficient-data'.
 */
export function extractLocalChatEvidences(
  userMessage: string,
  assistantReply: string,
  knowledge: KnowledgeEntry[],
  opts?: { explicitEntryId?: string; turnId?: string }
): ChatEvidenceCandidate[] {
  const u = userMessage.trim();
  const a = assistantReply.trim();
  const combined = `${u}\n${a}`;

  if (!shouldInspectChatTurnForEvidence(u, a)) {
    return [];
  }

  const explicitIds = extractExplicitEntryIds(combined, knowledge);
  const resolvedExplicitId =
    opts?.explicitEntryId ?? (explicitIds.length === 1 ? explicitIds[0] : undefined);

  // 1. User correction (user corrects Leonie's previous mistake/claim)
  const isUserCorrection =
    /(\bdas stimmt nicht\b|\bstimmt so nicht\b|\bdas ist falsch\b|\bfehler:|\bkorrektur:|\bnicht die zentrifugalkraft\b|\beigentlich gilt\b|\bdu hast verwechselt\b|\brichtig ist\b|\bich korrigiere\b)/i.test(
      u
    );

  // 2. Check technical mistake ONLY in LEONIE's own reply (`a`), never in user prompt (`u`)!
  const isLeonieRefutingMyth =
    /(unmöglich|widerlegt|existiert nicht|nicht existiert|nicht möglich|widerspricht|scheinkraft|keine reale kraft|kompletter quatsch|falsch|irrtum|kein fehler)/i.test(
      a
    );
  const mentionsCentrifugalAsReal =
    /zentrifugalkraft/i.test(a) &&
    /(hält|zieht|balanciert|gleichgewicht|inertialsystem|reale kraft|drückt nach außen)/i.test(a) &&
    !/(scheinkraft|bezugssystem|nicht im inertialsystem|existiert.*nicht|nur.*zentripetal|quatsch)/i.test(
      a
    );
  const centrifugalMistake =
    mentionsCentrifugalAsReal ||
    (/ohne.*zeitkorrektur.*kein fehler/i.test(a) && !/falsch|doch/i.test(a));

  const replyTrace = analyzeProblemLocally(a, knowledge);
  const unrefutedContradiction =
    replyTrace.contradictions.length > 0 && !isLeonieRefutingMyth;

  if ((centrifugalMistake || unrefutedContradiction) && !isUserCorrection) {
    const mistakeText = centrifugalMistake
      ? 'Zentrifugalkraft fälschlich als reale Haltekraft im Inertialsystem dargestellt'
      : sanitizeTechnicalSummary(replyTrace.contradictions[0], 130);
    return [
      {
        detected: true,
        eventType: 'mistake',
        topicHint: combined,
        fallbackContext: combined,
        summaryDe: `Fachlicher Fehler erkannt: ${mistakeText}`.slice(0, 140),
        mistake: mistakeText,
        correction: 'Physikalischen Mechanismus anhand belegter Gesetze korrigieren.',
        explicitEntryId: resolvedExplicitId,
        turnId: opts?.turnId,
        stage: 'validated',
        validationVerdict: 'invalid',
        validationMethod: 'causal-heuristic',
        errorOrigin: 'leonie-error',
      },
    ];
  }

  const results: ChatEvidenceCandidate[] = [];

  if (isUserCorrection) {
    const cleanCorrection =
      sanitizeTechnicalSummary(u, 135) || 'Fachliche Richtigstellung im Dialog';
    results.push({
      detected: true,
      eventType: 'correction',
      topicHint: combined,
      fallbackContext: combined,
      summaryDe: `Nutzerkorrektur: ${cleanCorrection}`.slice(0, 140),
      correction: cleanCorrection,
      explicitEntryId: resolvedExplicitId,
      turnId: opts?.turnId,
      stage: 'validated',
      validationVerdict: 'valid',
      validationMethod: 'causal-heuristic',
    });
  }

  // 3. Deterministic Calculation Validation -> Apply (ONLY valid calc gets deterministic score!)
  if (!isUserCorrection) {
    const calcRes = validateCalculation(u, a);
    if (calcRes.detected) {
      if (calcRes.verdict === 'invalid' && calcRes.errorOrigin === 'leonie-error') {
        results.push({
          detected: true,
          eventType: 'mistake',
          topicHint: combined,
          fallbackContext: combined,
          summaryDe: `Rechen-/Einheitenfehler: ${sanitizeTechnicalSummary(calcRes.mistakeDe || calcRes.reasonDe, 110)}`.slice(0, 140),
          mistake: calcRes.mistakeDe || calcRes.reasonDe,
          correction: calcRes.correctionDe || 'Formel, Einsetzung, SI-Einheiten und Ergebnis prüfen.',
          explicitEntryId: resolvedExplicitId,
          turnId: opts?.turnId,
          stage: 'validated',
          validationVerdict: 'invalid',
          validationMethod: 'deterministic-calc',
          errorOrigin: 'leonie-error',
          validationChecks: calcRes.checks,
        });
      } else {
        results.push({
          detected: true,
          eventType: 'apply',
          topicHint: combined,
          fallbackContext: combined,
          summaryDe:
            calcRes.verdict === 'valid'
              ? `Geprüfte Berechnung (${calcRes.modelName || 'SI'}): ${sanitizeTechnicalSummary(a, 95)}`.slice(0, 140)
              : `Erkannte Berechnung (${calcRes.verdict}): ${sanitizeTechnicalSummary(a, 100)}`.slice(0, 140),
          ...(calcRes.verdict === 'valid' && typeof calcRes.validatedScore === 'number'
            ? { score: calcRes.validatedScore }
            : {}),
          explicitEntryId: resolvedExplicitId,
          turnId: opts?.turnId,
          stage: calcRes.verdict === 'unverifiable' ? 'detected' : 'validated',
          validationVerdict: calcRes.verdict,
          validationMethod: 'deterministic-calc',
          ...(calcRes.errorOrigin ? { errorOrigin: calcRes.errorOrigin } : {}),
          validationChecks: calcRes.checks,
        });
      }
    }
  }

  // 4. Causal Explanation -> Explain (content-based, NO char cutoff, NO hardcoded score!)
  const hasCausalConnector =
    /(weil|dadurch|deshalb|deswegen|somit|aufgrund|ursache|mechanismus|führt dazu|sorgt dafür|\bdenn\b|widerspricht)/i.test(
      a
    );
  const techTokensInReply = tokenizeTechnical(a);
  if (hasCausalConnector && techTokensInReply.length >= 2 && !isUserCorrection) {
    results.push({
      detected: true,
      eventType: 'comprehension',
      topicHint: combined,
      fallbackContext: combined,
      summaryDe: `Erkannte kausale Erklärung: ${sanitizeTechnicalSummary(a, 105)}`.slice(0, 140),
      explicitEntryId: resolvedExplicitId,
      turnId: opts?.turnId,
      stage: 'detected',
      validationVerdict: 'unverifiable',
      validationMethod: 'causal-heuristic',
      errorOrigin: 'insufficient-data',
    });
  }

  // 5. Structured Transfer Evaluation -> Transfer (NO keyword-only pass, NO hardcoded score!)
  if (!isUserCorrection) {
    const tr = evaluateTransferRelation(u, a, knowledge);
    if (tr.detected) {
      if (tr.verdict === 'invalid' && tr.errorOrigin === 'leonie-error') {
        results.push({
          detected: true,
          eventType: 'mistake',
          topicHint: combined,
          fallbackContext: combined,
          summaryDe: `Fehlerhafter Transfer: ${sanitizeTechnicalSummary(tr.mistakeDe || tr.reasonDe, 110)}`.slice(0, 140),
          mistake: tr.mistakeDe || tr.reasonDe,
          correction: tr.correctionDe || 'Übertragung auf das Zielsystem fachlich prüfen.',
          explicitEntryId: resolvedExplicitId,
          turnId: opts?.turnId,
          stage: 'validated',
          validationVerdict: 'invalid',
          validationMethod: 'transfer-relation',
          errorOrigin: 'leonie-error',
          validationChecks: tr.checks,
          transferRelation: tr.relation,
        });
      } else {
        results.push({
          detected: true,
          eventType: 'transfer',
          topicHint: combined,
          fallbackContext: combined,
          summaryDe: `Transfer-Bezug (${tr.verdict}): ${sanitizeTechnicalSummary(a, 105)}`.slice(0, 140),
          explicitEntryId: resolvedExplicitId,
          turnId: opts?.turnId,
          stage: tr.verdict === 'incomplete' ? 'detected' : 'validated',
          validationVerdict: tr.verdict,
          validationMethod: 'transfer-relation',
          ...(tr.errorOrigin ? { errorOrigin: tr.errorOrigin } : {}),
          validationChecks: tr.checks,
          transferRelation: tr.relation,
        });
      }
    }
  }

  return results;
}

/**
 * Backward-compatible single-candidate extractor (returns priority-ordered primary candidate).
 */
export function extractLocalChatEvidence(
  userMessage: string,
  assistantReply: string,
  knowledge: KnowledgeEntry[],
  opts?: { explicitEntryId?: string; turnId?: string }
): ChatEvidenceCandidate {
  const all = extractLocalChatEvidences(userMessage, assistantReply, knowledge, opts);
  if (all.length === 0) {
    return { detected: false, topicHint: '', summaryDe: '' };
  }
  const priorityOrder: Array<ChatEvidenceCandidate['eventType']> = [
    'correction',
    'mistake',
    'transfer',
    'apply',
    'comprehension',
  ];
  for (const t of priorityOrder) {
    const match = all.find((c) => c.eventType === t);
    if (match) return match;
  }
  return all[0];
}

/**
 * Applies a validated ChatEvidenceCandidate to the matching KnowledgeEntry via CompetenceEngine,
 * enforcing uniqueness, idempotency (dedupKey), and privacy-minimal summaries.
 */
export function applyChatEvidenceToKnowledge(
  knowledge: KnowledgeEntry[],
  candidate: ChatEvidenceCandidate
): ChatEvidenceApplicationResult {
  if (!candidate.detected || !candidate.eventType) {
    return {
      applied: false,
      duplicateSkipped: false,
      assignmentStatus: 'unassigned',
      reasonDe: 'Kein fachliches Evidenzereignis erkannt.',
      entries: knowledge,
    };
  }

  let disambig = disambiguateKnowledgeEntry(
    candidate.topicHint,
    knowledge,
    candidate.explicitEntryId
  );

  // If online topicHint was too brief/generic (e.g. just "Biologie") but full context is unambiguous, verify full context
  if (
    disambig.status === 'unassigned' &&
    candidate.fallbackContext &&
    candidate.fallbackContext !== candidate.topicHint
  ) {
    disambig = disambiguateKnowledgeEntry(
      candidate.fallbackContext,
      knowledge,
      candidate.explicitEntryId
    );
  }

  const isScoredType =
    candidate.eventType === 'comprehension' ||
    candidate.eventType === 'apply' ||
    candidate.eventType === 'transfer';

  const buildPending = (
    assignmentStatus: 'unassigned' | 'ambiguous',
    reasonDe: string,
    stage: 'detected' | 'validated'
  ): PendingChatEvidence => {
    const dedupBase = candidate.turnId
      ? `${candidate.turnId}::${candidate.eventType}::${candidate.summaryDe}`
      : candidate.mistake || candidate.correction || candidate.summaryDe;
    const pendingKey = buildEvidenceDedupKey(
      'pending',
      candidate.eventType!,
      'chat',
      dedupBase
    );
    return {
      id: `pev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      assignmentStatus,
      eventType: candidate.eventType!,
      topicHint: candidate.topicHint.slice(0, 200),
      summaryDe: candidate.summaryDe.slice(0, 140),
      ...(isScoredType && typeof candidate.score === 'number' && Number.isFinite(candidate.score)
        ? { score: Math.max(0, Math.min(100, Math.round(candidate.score))) }
        : {}),
      ...(candidate.mistake ? { mistake: candidate.mistake.slice(0, 200) } : {}),
      ...(candidate.correction ? { correction: candidate.correction.slice(0, 200) } : {}),
      reasonDe: reasonDe.slice(0, 220),
      dedupKey: pendingKey,
      stage,
      ...(candidate.validationVerdict ? { validationVerdict: candidate.validationVerdict } : {}),
      ...(candidate.validationMethod ? { validationMethod: candidate.validationMethod } : {}),
      ...(candidate.errorOrigin ? { errorOrigin: candidate.errorOrigin } : {}),
      ...(candidate.validationChecks ? { validationChecks: candidate.validationChecks } : {}),
      ...(candidate.transferRelation ? { transferRelation: candidate.transferRelation } : {}),
    };
  };

  // Gate 1: Strict errorOrigin isolation — ONLY explicit 'leonie-error' may enter mistakesLogged!
  if (
    candidate.eventType === 'mistake' &&
    candidate.errorOrigin !== 'leonie-error'
  ) {
    const hasOrigin = candidate.errorOrigin !== undefined && candidate.errorOrigin !== null && candidate.errorOrigin !== ('' as typeof candidate.errorOrigin);
    const reason = hasOrigin
      ? `Fehlerursache „${String(candidate.errorOrigin)}“ wird nicht als Leonies eigener Kompetenzfehler gespeichert.`
      : 'Fehlende Fehlerursache (errorOrigin muss ausdrücklich „leonie-error“ sein) — wird nicht als Leonies eigener Kompetenzfehler gespeichert.';
    return {
      applied: false,
      duplicateSkipped: false,
      assignmentStatus: disambig.status === 'ambiguous' ? 'ambiguous' : 'unassigned',
      eventType: candidate.eventType,
      reasonDe: reason,
      pendingCandidate: buildPending(
        disambig.status === 'ambiguous' ? 'ambiguous' : 'unassigned',
        reason,
        hasOrigin ? 'validated' : 'detected'
      ),
      entries: knowledge,
    };
  }

  // Gate 2: Scored events require BOTH valid domain verdict AND explicit finite score (Stage B -> Stage C)!
  if (isScoredType) {
    const hasValidVerdict =
      !candidate.validationVerdict || candidate.validationVerdict === 'valid';
    const hasFiniteScore =
      typeof candidate.score === 'number' && Number.isFinite(candidate.score);
    const hasValidTransferProof =
      candidate.eventType !== 'transfer' ||
      Boolean(
        candidate.transferRelation &&
          candidate.transferRelation.sourcePrinciple.trim() &&
          candidate.transferRelation.targetSystem.trim() &&
          candidate.transferRelation.sourcePrinciple.trim().toLowerCase() !==
            candidate.transferRelation.targetSystem.trim().toLowerCase() &&
          candidate.transferRelation.mappingClause.trim() &&
          candidate.transferRelation.consistencyVerdict === 'pass'
      );

    if (!hasValidVerdict || !hasFiniteScore || !hasValidTransferProof) {
      const reason = !hasValidVerdict
        ? `Fachliche Validierung nicht bestanden (${candidate.validationVerdict}). Als offene Evidenz gespeichert.`
        : !hasValidTransferProof
          ? 'Transfer-Nachweis unvollständig (Quellprinzip, verschiedenes Zielsystem, Mapping oder Konsistenz fehlt).'
          : 'Kein validierter numerischer Score vorhanden — als erkannte Evidenz (Pending) gespeichert.';
      return {
        applied: false,
        duplicateSkipped: false,
        assignmentStatus: disambig.status === 'ambiguous' ? 'ambiguous' : 'unassigned',
        eventType: candidate.eventType,
        reasonDe: reason,
        pendingCandidate: buildPending(
          disambig.status === 'ambiguous' ? 'ambiguous' : 'unassigned',
          reason,
          candidate.stage ?? (candidate.validationVerdict === 'unverifiable' ? 'detected' : 'validated')
        ),
        entries: knowledge,
      };
    }
  }

  // Gate 3: Unambiguous KnowledgeEntry match required for Stage C!
  if (disambig.status !== 'matched' || !disambig.entry) {
    return {
      applied: false,
      duplicateSkipped: false,
      assignmentStatus: disambig.status,
      eventType: candidate.eventType,
      reasonDe: disambig.reasonDe,
      pendingCandidate: buildPending(
        disambig.status === 'ambiguous' ? 'ambiguous' : 'unassigned',
        disambig.reasonDe,
        candidate.stage ?? 'validated'
      ),
      entries: knowledge,
    };
  }

  const target = disambig.entry;
  const beforeComp = ensureCompetenceRecord(target);
  const beforeLen = beforeComp.evidenceHistory?.length ?? 0;

  const dedupBase = candidate.turnId
    ? `${candidate.turnId}::${candidate.eventType}::${candidate.summaryDe}`
    : candidate.mistake || candidate.correction || candidate.summaryDe;
  const dedupKey = buildEvidenceDedupKey(
    target.id,
    candidate.eventType,
    'chat',
    dedupBase
  );

  const updated = advanceCompetenceOnEvent(target, candidate.eventType, {
    channel: 'chat',
    summaryDe: candidate.summaryDe,
    score: isScoredType ? candidate.score : undefined,
    transferScore: candidate.eventType === 'transfer' ? candidate.score : undefined,
    mistake: candidate.mistake,
    correction: candidate.correction,
    notes: candidate.summaryDe,
    dedupKey,
    validationMethod: candidate.validationMethod,
    validationSummaryDe: candidate.transferRelation?.reasonDe,
  });

  const afterComp = ensureCompetenceRecord(updated);
  const afterLen = afterComp.evidenceHistory?.length ?? 0;
  const duplicateSkipped = afterLen === beforeLen;

  if (duplicateSkipped) {
    return {
      applied: false,
      duplicateSkipped: true,
      assignmentStatus: 'matched',
      entryId: target.id,
      entryTitle: target.title,
      eventType: candidate.eventType,
      levelBefore: beforeComp.level,
      levelAfter: beforeComp.level,
      reasonDe: 'Doppeltes Evidenzereignis erkannt und verworfen (idempotent).',
      entries: knowledge,
    };
  }

  const nextEntries = knowledge.map((e) => (e.id === target.id ? updated : e));
  const createdEvidenceId = afterComp.evidenceHistory?.[0]?.id;
  return {
    applied: true,
    duplicateSkipped: false,
    assignmentStatus: 'matched',
    entryId: target.id,
    entryTitle: target.title,
    eventType: candidate.eventType,
    evidenceId: createdEvidenceId,
    levelBefore: beforeComp.level,
    levelAfter: afterComp.level,
    reasonDe: `Evidenz (${candidate.eventType}, ${createdEvidenceId || 'ohne ID'}) gespeichert für „${target.title}“ (${target.id}).`,
    entries: nextEntries,
  };
}

/**
 * Applies a batch of distinct ChatEvidenceCandidates sequentially on the same knowledge array.
 */
export function applyChatEvidenceBatchToKnowledge(
  knowledge: KnowledgeEntry[],
  candidates: ChatEvidenceCandidate[]
): ChatEvidenceBatchResult {
  let current = knowledge;
  const appliedResults: ChatEvidenceApplicationResult[] = [];
  const rejectedResults: ChatEvidenceApplicationResult[] = [];
  let skippedDuplicates = 0;

  for (const cand of candidates) {
    const res = applyChatEvidenceToKnowledge(current, cand);
    if (res.applied) {
      current = res.entries;
      appliedResults.push(res);
    } else if (res.duplicateSkipped) {
      skippedDuplicates++;
    } else {
      rejectedResults.push(res);
    }
  }

  return {
    appliedResults,
    skippedDuplicates,
    rejectedResults,
    entries: current,
  };
}

/**
 * Leonie 4.3.2: Appends unassigned/ambiguous chat evidences idempotently (by dedupKey),
 * capped at 40 entries, newest first. Never fabricates scores or assigns to wrong entries.
 * Leonie 4.3.2-E: Optional blockedDedupKeys prevents dismissed/resolved items from silently reappearing.
 */
export function appendPendingChatEvidences(
  existing: PendingChatEvidence[] | undefined,
  incoming: PendingChatEvidence[],
  maxItems = 40,
  blockedDedupKeys?: Set<string>
): { items: PendingChatEvidence[]; added: PendingChatEvidence[] } {
  const base = Array.isArray(existing) ? existing : [];
  const seen = new Set(base.map((p) => p.dedupKey));
  const added: PendingChatEvidence[] = [];
  for (const cand of incoming) {
    if (!cand.dedupKey || seen.has(cand.dedupKey) || blockedDedupKeys?.has(cand.dedupKey)) {
      continue;
    }
    seen.add(cand.dedupKey);
    added.push(cand);
  }
  if (added.length === 0) {
    return { items: base, added: [] };
  }
  return {
    items: [...added, ...base].slice(0, maxItems),
    added,
  };
}

export function buildBlockedPendingDedupKeys(
  resolutions: PendingEvidenceResolution[] | undefined
): Set<string> {
  const blocked = new Set<string>();
  if (!Array.isArray(resolutions)) return blocked;
  for (const r of resolutions) {
    if (r?.dedupKey) blocked.add(r.dedupKey);
  }
  return blocked;
}

export type PendingCompatibilityStatus = 'compatible' | 'weak' | 'blocked';

export interface PendingCompatibilityResult {
  status: PendingCompatibilityStatus;
  score: number;
  reasonDe: string;
}

/**
 * Evaluates whether a pending chat evidence may be assigned to a target KnowledgeEntry.
 * Refuted knowledge is strictly blocked as a target for positive evidence types.
 */
export function evaluatePendingAssignmentCompatibility(
  pending: PendingChatEvidence,
  entry: KnowledgeEntry
): PendingCompatibilityResult {
  const isRefuted = entry.status === 'refuted' || entry.category === 'refuted';
  if (isRefuted && pending.eventType !== 'mistake') {
    return {
      status: 'blocked',
      score: 0,
      reasonDe: `Widerlegter Eintrag („${entry.title}“) darf nicht als positives Ziel für „${pending.eventType}“ verwendet werden.`,
    };
  }

  const queryText = `${pending.topicHint} ${pending.summaryDe}`.trim();
  const queryLower = queryText.toLowerCase();
  const titleLower = entry.title.toLowerCase();
  const bodyLower = entry.content.toLowerCase();
  const domainLower = entry.domain.toLowerCase();

  let score = 0;
  if (titleLower.length >= 4 && queryLower.includes(titleLower)) {
    score += 18;
  }
  if (domainLower.length >= 4 && queryLower.includes(domainLower)) {
    score += 4;
  }

  const tokens = Array.from(new Set(tokenizeTechnical(queryText)));
  for (const tok of tokens) {
    const stem = tok.length >= 7 ? tok.slice(0, tok.length - 2) : null;
    if (titleLower.includes(tok)) {
      score += 7;
    } else if (stem && stem.length >= 5 && titleLower.includes(stem)) {
      score += 4;
    } else if (bodyLower.includes(tok)) {
      score += 3;
    } else if (stem && stem.length >= 5 && bodyLower.includes(stem)) {
      score += 1.5;
    }
  }

  if (score >= 10) {
    return {
      status: 'compatible',
      score,
      reasonDe: `Fachlich passender Eintrag „${entry.title}“ (${entry.domain}).`,
    };
  }

  return {
    status: 'weak',
    score,
    reasonDe:
      score > 0
        ? `Nur schwache Themenübereinstimmung mit „${entry.title}“ (${entry.domain}) — ausdrückliche Bestätigung erforderlich.`
        : `Keine erkennbare Themen- oder Fachbereichsübereinstimmung mit „${entry.title}“ (${entry.domain}) — ausdrückliche Bestätigung erforderlich.`,
  };
}

/**
 * Checks whether a pending evidence strictly satisfies all competence gates.
 * - `mistake`: requires explicit `errorOrigin === 'leonie-error'` (Gate 1).
 * - `correction`: NEVER auto-applied from pending resolution without validated proof.
 * - `comprehension` / `apply` / `transfer`: requires `validationVerdict === 'valid'`,
 *   finite score, and (for transfer) a valid non-duplicate passing transferRelation (Gate 2).
 */
export function evaluatePendingCompetenceEligibility(
  pending: PendingChatEvidence
): { canApply: boolean; reasonDe: string } {
  if (pending.eventType === 'mistake') {
    if (pending.errorOrigin === 'leonie-error') {
      return {
        canApply: true,
        reasonDe: 'Gate 1 erfüllt (errorOrigin: leonie-error).',
      };
    }
    return {
      canApply: false,
      reasonDe:
        'Fehlerursache ist nicht ausdrücklich „leonie-error“ — nur als Verknüpfung ohne Kompetenzänderung zulässig.',
    };
  }

  if (pending.eventType === 'correction') {
    return {
      canApply: false,
      reasonDe:
        'Manuelle Zuordnung einer ungeprüften Korrektur darf keine Kompetenzsteigerung oder Fehlerauflösung auslösen (nur Verknüpfung).',
    };
  }

  const hasValidVerdict = pending.validationVerdict === 'valid';
  const hasFiniteScore = typeof pending.score === 'number' && Number.isFinite(pending.score);
  const hasValidTransferProof =
    pending.eventType !== 'transfer' ||
    Boolean(
      pending.transferRelation &&
        pending.transferRelation.sourcePrinciple.trim() &&
        pending.transferRelation.targetSystem.trim() &&
        pending.transferRelation.sourcePrinciple.trim().toLowerCase() !==
          pending.transferRelation.targetSystem.trim().toLowerCase() &&
        pending.transferRelation.mappingClause.trim() &&
        pending.transferRelation.consistencyVerdict === 'pass'
    );

  if (hasValidVerdict && hasFiniteScore && hasValidTransferProof) {
    return {
      canApply: true,
      reasonDe: 'Alle Validierungsregeln (Gate 2) und numerischer Score erfüllt.',
    };
  }

  if (!hasValidVerdict) {
    return {
      canApply: false,
      reasonDe: `Validierungsstatus „${pending.validationVerdict ?? 'fehlt'}“ — nur Verknüpfung ohne Kompetenzänderung zulässig.`,
    };
  }
  if (!hasValidTransferProof) {
    return {
      canApply: false,
      reasonDe:
        'Transfer-Nachweis unvollständig oder nicht bestätigt — nur Verknüpfung ohne Kompetenzänderung zulässig.',
    };
  }
  return {
    canApply: false,
    reasonDe:
      'Kein validierter numerischer Score vorhanden — nur Verknüpfung ohne Kompetenzänderung zulässig.',
  };
}

export interface ResolvePendingResult {
  ok: boolean;
  duplicate?: boolean;
  requiresConfirmation?: boolean;
  compatibility?: PendingCompatibilityResult;
  outcome?: PendingEvidenceResolution['outcome'];
  reasonDe: string;
  entries: KnowledgeEntry[];
  pendingChatEvidences: PendingChatEvidence[];
  pendingEvidenceResolutions: PendingEvidenceResolution[];
  resolution?: PendingEvidenceResolution;
}

const MAX_PENDING_RESOLUTIONS = 80;

export function resolvePendingEvidenceAssignment(input: {
  knowledge: KnowledgeEntry[];
  pendingId: string;
  targetEntryId: string;
  pendingList: PendingChatEvidence[] | undefined;
  resolutions: PendingEvidenceResolution[] | undefined;
  allowWeakMatch?: boolean;
}): ResolvePendingResult {
  const pendingList = Array.isArray(input.pendingList) ? input.pendingList : [];
  const resolutions = Array.isArray(input.resolutions) ? input.resolutions : [];
  const pending = pendingList.find((p) => p.id === input.pendingId);

  if (!pending) {
    return {
      ok: false,
      reasonDe: 'Die ausgewählte offene Evidenz wurde nicht mehr gefunden.',
      entries: input.knowledge,
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  const alreadyAssigned = resolutions.some(
    (r) =>
      r.status === 'assigned' &&
      (r.pendingId === pending.id || r.dedupKey === pending.dedupKey)
  );
  if (alreadyAssigned) {
    return {
      ok: false,
      duplicate: true,
      reasonDe: 'Diese Evidenz wurde bereits einem Wissenseintrag zugeordnet (Duplikatschutz).',
      entries: input.knowledge,
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  const target = input.knowledge.find((e) => e.id === input.targetEntryId);
  if (!target) {
    return {
      ok: false,
      reasonDe: 'Der ausgewählte Wissenseintrag existiert nicht.',
      entries: input.knowledge,
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  const compatibility = evaluatePendingAssignmentCompatibility(pending, target);
  if (compatibility.status === 'blocked') {
    return {
      ok: false,
      compatibility,
      reasonDe: compatibility.reasonDe,
      entries: input.knowledge,
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  if (compatibility.status === 'weak' && !input.allowWeakMatch) {
    return {
      ok: false,
      requiresConfirmation: true,
      compatibility,
      reasonDe: compatibility.reasonDe,
      entries: input.knowledge,
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  // Duplicate check against target entry's existing evidenceHistory
  const targetComp = ensureCompetenceRecord(target);
  const existingDedupKeys = new Set(
    (targetComp.evidenceHistory ?? []).map((ev) => ev.dedupKey)
  );
  if (existingDedupKeys.has(pending.dedupKey)) {
    return {
      ok: false,
      duplicate: true,
      reasonDe: `Identische Evidenz ist bereits in „${target.title}“ hinterlegt (Duplikatschutz).`,
      entries: input.knowledge,
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  const eligibility = evaluatePendingCompetenceEligibility(pending);
  let nextEntries = input.knowledge;
  let outcome: PendingEvidenceResolution['outcome'] = 'linked-only';
  let evidenceId: string | undefined;
  let reasonDe = '';

  if (eligibility.canApply) {
    const candidate: ChatEvidenceCandidate = {
      detected: true,
      eventType: pending.eventType,
      topicHint: pending.topicHint,
      summaryDe: pending.summaryDe,
      score: pending.score,
      mistake: pending.mistake,
      correction: pending.correction,
      explicitEntryId: target.id,
      stage: pending.stage,
      validationVerdict: pending.validationVerdict,
      validationMethod: pending.validationMethod,
      errorOrigin: pending.errorOrigin,
      validationChecks: pending.validationChecks,
      transferRelation: pending.transferRelation,
    };
    const appRes = applyChatEvidenceToKnowledge(input.knowledge, candidate);
    if (appRes.duplicateSkipped) {
      return {
        ok: false,
        duplicate: true,
        reasonDe: appRes.reasonDe,
        entries: input.knowledge,
        pendingChatEvidences: pendingList,
        pendingEvidenceResolutions: resolutions,
      };
    }
    if (appRes.applied) {
      nextEntries = appRes.entries;
      outcome = 'validated-applied';
      evidenceId = appRes.evidenceId;
      reasonDe = `Validiert zugeordnet zu „${target.title}“ (${appRes.levelBefore}→${appRes.levelAfter}). ${eligibility.reasonDe}`;
    } else {
      // Conservative fallback: NEVER mutate competence if any gate rejected
      nextEntries = input.knowledge;
      outcome = 'linked-only';
      reasonDe = `Nur verknüpft (keine Kompetenzänderung): ${appRes.reasonDe}`;
    }
  } else {
    reasonDe = `Nur verknüpft (keine Kompetenzänderung): ${eligibility.reasonDe}`;
  }

  const resolution: PendingEvidenceResolution = {
    id: `per_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    pendingId: pending.id,
    dedupKey: pending.dedupKey,
    status: 'assigned',
    outcome,
    resolvedAt: new Date().toISOString(),
    eventType: pending.eventType,
    topicHint: pending.topicHint,
    summaryDe: pending.summaryDe,
    reasonDe: reasonDe.slice(0, 240),
    targetEntryId: target.id,
    targetEntryTitle: target.title.slice(0, 140),
    ...(evidenceId ? { evidenceId } : {}),
    original: pending,
  };

  const nextPending = pendingList.filter((p) => p.id !== pending.id);
  const nextResolutions = [resolution, ...resolutions].slice(0, MAX_PENDING_RESOLUTIONS);

  return {
    ok: true,
    compatibility,
    outcome,
    reasonDe: resolution.reasonDe,
    entries: nextEntries,
    pendingChatEvidences: nextPending,
    pendingEvidenceResolutions: nextResolutions,
    resolution,
  };
}

export function dismissPendingEvidence(input: {
  pendingId: string;
  pendingList: PendingChatEvidence[] | undefined;
  resolutions: PendingEvidenceResolution[] | undefined;
  reasonDe?: string;
}): {
  ok: boolean;
  reasonDe: string;
  pendingChatEvidences: PendingChatEvidence[];
  pendingEvidenceResolutions: PendingEvidenceResolution[];
  resolution?: PendingEvidenceResolution;
} {
  const pendingList = Array.isArray(input.pendingList) ? input.pendingList : [];
  const resolutions = Array.isArray(input.resolutions) ? input.resolutions : [];
  const pending = pendingList.find((p) => p.id === input.pendingId);

  if (!pending) {
    return {
      ok: false,
      reasonDe: 'Die ausgewählte offene Evidenz wurde nicht mehr gefunden.',
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  const cleanReason =
    (input.reasonDe?.trim() || 'Manuell verworfen (nicht relevant oder unzutreffend).').slice(
      0,
      240
    );

  const resolution: PendingEvidenceResolution = {
    id: `per_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    pendingId: pending.id,
    dedupKey: pending.dedupKey,
    status: 'dismissed',
    outcome: 'dismissed',
    resolvedAt: new Date().toISOString(),
    eventType: pending.eventType,
    topicHint: pending.topicHint,
    summaryDe: pending.summaryDe,
    reasonDe: cleanReason,
    original: pending,
  };

  return {
    ok: true,
    reasonDe: cleanReason,
    pendingChatEvidences: pendingList.filter((p) => p.id !== pending.id),
    pendingEvidenceResolutions: [resolution, ...resolutions].slice(0, MAX_PENDING_RESOLUTIONS),
    resolution,
  };
}

export function restorePendingEvidence(input: {
  resolutionId: string;
  pendingList: PendingChatEvidence[] | undefined;
  resolutions: PendingEvidenceResolution[] | undefined;
}): {
  ok: boolean;
  reasonDe: string;
  pendingChatEvidences: PendingChatEvidence[];
  pendingEvidenceResolutions: PendingEvidenceResolution[];
} {
  const pendingList = Array.isArray(input.pendingList) ? input.pendingList : [];
  const resolutions = Array.isArray(input.resolutions) ? input.resolutions : [];
  const targetRes = resolutions.find((r) => r.id === input.resolutionId);

  if (!targetRes) {
    return {
      ok: false,
      reasonDe: 'Entscheidungseintrag nicht gefunden.',
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  if (targetRes.outcome === 'validated-applied') {
    return {
      ok: false,
      reasonDe:
        'Validierte Kompetenzänderungen dürfen nicht direkt zurückgesetzt werden — bitte nutze einen Brain-Schnappschuss.',
      pendingChatEvidences: pendingList,
      pendingEvidenceResolutions: resolutions,
    };
  }

  const nextResolutions = resolutions.filter((r) => r.id !== targetRes.id);
  const restored = appendPendingChatEvidences(pendingList, [targetRes.original], 40);

  return {
    ok: true,
    reasonDe: `Evidenz „${targetRes.summaryDe || targetRes.pendingId}“ wieder als offen hergestellt.`,
    pendingChatEvidences: restored.items,
    pendingEvidenceResolutions: nextResolutions,
  };
}
