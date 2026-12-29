import type { KnowledgeEntry } from '../../types/brain';
import type {
  CompetenceEventType,
  CompetenceLevel,
} from '../../types/competence';
import {
  advanceCompetenceOnEvent,
  buildEvidenceDedupKey,
  ensureCompetenceRecord,
} from './competenceEngine';
import { analyzeProblemLocally } from './reasoningEngine';

export type EvidenceAssignmentStatus = 'matched' | 'unassigned' | 'ambiguous';

export interface ChatEvidenceCandidate {
  detected: boolean;
  eventType?: Extract<
    CompetenceEventType,
    'mistake' | 'correction' | 'comprehension' | 'apply' | 'transfer'
  >;
  topicHint: string;
  summaryDe: string;
  score?: number;
  mistake?: string;
  correction?: string;
  explicitEntryId?: string;
  turnId?: string;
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
  levelBefore?: CompetenceLevel;
  levelAfter?: CompetenceLevel;
  reasonDe: string;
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
  if (u.length < 15 || a.length < 25) return false;

  const combined = `${u}\n${a}`;
  const isSmalltalk =
    /^(hi|hey|hallo|moin|servus|danke|ok|okay|alles klar|wie geht|guten morgen|gute nacht|tschüss)[!?. ]*$/i.test(
      u
    );
  if (isSmalltalk) return false;

  return /(warum|wieso|weshalb|mechanismus|ursache|wirkung|weil|dadurch|energie|kraft|orbit|satellit|gps|relativit|quanten|atom|molekül|zelle|dna|primzahl|algorithm|komplexität|wirkungsgrad|thermodynamik|perpetuum|falsch|stimmt nicht|korrektur|fehler|verwechs|zentrifugal|zentripetal|gravitation|übertrag|anwend|beispiel|berechn|hypothese|beleg)/i.test(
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

/**
 * Deterministic local/offline Chat-to-Brain evidence extraction.
 * Recognizes corrections, factual mistakes/contradictions, causal explanations, applications, and transfers.
 */
export function extractLocalChatEvidence(
  userMessage: string,
  assistantReply: string,
  knowledge: KnowledgeEntry[],
  opts?: { explicitEntryId?: string; turnId?: string }
): ChatEvidenceCandidate {
  const u = userMessage.trim();
  const a = assistantReply.trim();
  const combined = `${u}\n${a}`;

  if (!shouldInspectChatTurnForEvidence(u, a)) {
    return { detected: false, topicHint: '', summaryDe: '' };
  }

  // 1. Check user correction first (e.g. "Das stimmt nicht, Zentripetalkraft hält den Satelliten...")
  const isUserCorrection =
    /(\bdas stimmt nicht\b|\bstimmt so nicht\b|\bdas ist falsch\b|\bfehler:|\bkorrektur:|\bnicht die zentrifugalkraft\b|\beigentlich gilt\b|\bdu hast verwechselt\b|\brichtig ist\b)/i.test(
      u
    );
  if (isUserCorrection) {
    const cleanCorrection = sanitizeTechnicalSummary(u, 135) || 'Fachliche Richtigstellung im Dialog';
    return {
      detected: true,
      eventType: 'correction',
      topicHint: combined,
      summaryDe: `Nutzerkorrektur: ${cleanCorrection}`.slice(0, 140),
      correction: cleanCorrection,
      score: 78,
      explicitEntryId: opts?.explicitEntryId,
      turnId: opts?.turnId,
    };
  }

  // 2. Check technical mistake / contradiction in reasoning
  const trace = analyzeProblemLocally(combined, knowledge);
  const mentionsCentrifugalAsReal =
    /zentrifugalkraft/i.test(a) &&
    /(hält|zieht|balanciert|gleichgewicht|inertialsystem|reale kraft|drückt nach außen)/i.test(a) &&
    !/(scheinkraft|bezugssystem|nicht im inertialsystem)/i.test(a);
  const centrifugalMistake =
    mentionsCentrifugalAsReal || /ohne.*zeitkorrektur.*kein fehler/i.test(a);
  if (trace.contradictions.length > 0 || centrifugalMistake) {
    const mistakeText = centrifugalMistake
      ? 'Zentrifugalkraft fälschlich als reale Haltekraft im Inertialsystem dargestellt'
      : sanitizeTechnicalSummary(trace.contradictions[0], 130);
    return {
      detected: true,
      eventType: 'mistake',
      topicHint: combined,
      summaryDe: `Fachlicher Fehler erkannt: ${mistakeText}`.slice(0, 140),
      mistake: mistakeText,
      correction: 'Physikalischen Mechanismus anhand belegter Gesetze korrigieren.',
      explicitEntryId: opts?.explicitEntryId,
      turnId: opts?.turnId,
    };
  }

  // 3. Check Transfer in reply/prompt (transferring principle to a distinct scenario/domain)
  const isTransfer =
    /(übertragen|überträgt|analogie|anderes szenario|neues beispiel|anwendung auf|vergleichbar mit)/i.test(
      combined
    ) && a.length >= 100;
  if (isTransfer) {
    return {
      detected: true,
      eventType: 'transfer',
      topicHint: combined,
      summaryDe: `Transfer-Erklärung im Chat: ${sanitizeTechnicalSummary(a, 105)}`.slice(0, 140),
      score: 82,
      explicitEntryId: opts?.explicitEntryId,
      turnId: opts?.turnId,
    };
  }

  // 4. Check concrete Application (calculation / practical example)
  const isApply =
    /(berechnet|berechnung|formel|beispiel|konkret ergibt|schritt \d|millisekunden|kilometer|prozent)/i.test(
      a
    ) && a.length >= 90;
  if (isApply) {
    return {
      detected: true,
      eventType: 'apply',
      topicHint: combined,
      summaryDe: `Praktische Anwendung: ${sanitizeTechnicalSummary(a, 110)}`.slice(0, 140),
      score: 80,
      explicitEntryId: opts?.explicitEntryId,
      turnId: opts?.turnId,
    };
  }

  // 5. Check Causal Explanation (Warum & Wie)
  const isExplain =
    /(weil|dadurch|ursache|mechanismus|führt dazu|deshalb|aufgrund)/i.test(a) && a.length >= 90;
  if (isExplain) {
    return {
      detected: true,
      eventType: 'comprehension',
      topicHint: combined,
      summaryDe: `Kausale Erklärung: ${sanitizeTechnicalSummary(a, 115)}`.slice(0, 140),
      score: 80,
      explicitEntryId: opts?.explicitEntryId,
      turnId: opts?.turnId,
    };
  }

  return { detected: false, topicHint: '', summaryDe: '' };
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

  const disambig = disambiguateKnowledgeEntry(
    candidate.topicHint,
    knowledge,
    candidate.explicitEntryId
  );

  if (disambig.status !== 'matched' || !disambig.entry) {
    return {
      applied: false,
      duplicateSkipped: false,
      assignmentStatus: disambig.status,
      reasonDe: disambig.reasonDe,
      entries: knowledge,
    };
  }

  const target = disambig.entry;
  const beforeComp = ensureCompetenceRecord(target);
  const beforeLen = beforeComp.evidenceHistory?.length ?? 0;

  const dedupBase = candidate.turnId
    ? `${candidate.turnId}::${candidate.summaryDe}`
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
    score: candidate.score,
    transferScore: candidate.eventType === 'transfer' ? candidate.score : undefined,
    mistake: candidate.mistake,
    correction: candidate.correction,
    notes: candidate.summaryDe,
    dedupKey,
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
  return {
    applied: true,
    duplicateSkipped: false,
    assignmentStatus: 'matched',
    entryId: target.id,
    entryTitle: target.title,
    eventType: candidate.eventType,
    levelBefore: beforeComp.level,
    levelAfter: afterComp.level,
    reasonDe: `Evidenz (${candidate.eventType}) gespeichert für „${target.title}“ (${target.id}).`,
    entries: nextEntries,
  };
}
