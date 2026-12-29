import type { KnowledgeEntry } from '../../types/brain';
import type {
  CompetenceEventType,
  CompetenceLevel,
  PendingChatEvidence,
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
  fallbackContext?: string;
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
  if (u.length < 10 || a.length < 25) return false;

  const isSmalltalk =
    /^(hi|hey|hallo|moin|servus|danke|ok|okay|alles klar|wie geht|guten morgen|gute nacht|tschüss)[!?. ]*$/i.test(
      u
    );
  if (isSmalltalk) return false;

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

/**
 * Deterministic local/offline Chat-to-Brain multi-evidence extraction.
 * Strictly enforces:
 * - User misconceptions are NEVER logged as Leonie's mistake.
 * - User corrections, Leonie's own errors, causal explanations (Explain), applications (Apply),
 *   and cross-scenario transfers (Transfer) are separated strictly.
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
    });
  }

  // 3. Causal Explanation -> ExplainScore ONLY (never triggers TransferScore)
  const isExplain =
    /(weil|dadurch|deshalb|deswegen|somit|aufgrund|ursache|mechanismus|führt dazu|sorgt dafür|\bdenn\b)/i.test(
      a
    ) && a.length >= 80;
  if (isExplain && !isUserCorrection) {
    results.push({
      detected: true,
      eventType: 'comprehension',
      topicHint: combined,
      fallbackContext: combined,
      summaryDe: `Kausale Erklärung: ${sanitizeTechnicalSummary(a, 115)}`.slice(0, 140),
      score: 80,
      explicitEntryId: resolvedExplicitId,
      turnId: opts?.turnId,
    });
  }

  // 4. Concrete Application / Calculation -> ApplyScore ONLY
  const isApply =
    /(berechnet|berechnung|formel|gleichung|ergebnis|konkret ergibt|schritt \d|nanosekunden|millisekunden|mikrosekunden|kilometer|prozent|\bmol\b|mol\/|halbwertszeit|vmax|k\s*\*|\d+\s*=\s*[\d,.]+|≈\s*[\d,.]+|[\d,.]+\s*%)/i.test(
      a
    ) &&
    /\d/.test(a) &&
    a.length >= 60 &&
    !isUserCorrection;
  if (isApply) {
    results.push({
      detected: true,
      eventType: 'apply',
      topicHint: combined,
      fallbackContext: combined,
      summaryDe: `Praktische Anwendung: ${sanitizeTechnicalSummary(a, 110)}`.slice(0, 140),
      score: 80,
      explicitEntryId: resolvedExplicitId,
      turnId: opts?.turnId,
    });
  }

  // 5. Explicit Transfer to a distinct scenario/domain -> TransferScore ONLY
  const isTransfer =
    /(übertragen|überträgt|analogie|\banalog\b|selbes prinzip|anderes szenario|anderes system|neues beispiel|anwendung auf|vergleichbar mit|auf dem mars|mars-orbit|mond-orbit|galileo|ohne sauerstoff|genauso bei|eiskunstläufer)/i.test(
      combined
    ) &&
    a.length >= 80 &&
    !isUserCorrection;
  if (isTransfer) {
    results.push({
      detected: true,
      eventType: 'transfer',
      topicHint: combined,
      fallbackContext: combined,
      summaryDe: `Transfer-Erklärung im Chat: ${sanitizeTechnicalSummary(a, 105)}`.slice(0, 140),
      score: 82,
      explicitEntryId: resolvedExplicitId,
      turnId: opts?.turnId,
    });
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

  if (disambig.status !== 'matched' || !disambig.entry) {
    const dedupBase = candidate.turnId
      ? `${candidate.turnId}::${candidate.eventType}::${candidate.summaryDe}`
      : candidate.mistake || candidate.correction || candidate.summaryDe;
    const pendingKey = buildEvidenceDedupKey(
      'pending',
      candidate.eventType,
      'chat',
      dedupBase
    );
    const isScoredType =
      candidate.eventType === 'comprehension' ||
      candidate.eventType === 'apply' ||
      candidate.eventType === 'transfer';
    const pendingCandidate: PendingChatEvidence = {
      id: `pev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      assignmentStatus: disambig.status === 'ambiguous' ? 'ambiguous' : 'unassigned',
      eventType: candidate.eventType,
      topicHint: candidate.topicHint.slice(0, 200),
      summaryDe: candidate.summaryDe.slice(0, 140),
      ...(isScoredType && typeof candidate.score === 'number' && Number.isFinite(candidate.score)
        ? { score: Math.max(0, Math.min(100, Math.round(candidate.score))) }
        : {}),
      ...(candidate.mistake ? { mistake: candidate.mistake.slice(0, 200) } : {}),
      ...(candidate.correction ? { correction: candidate.correction.slice(0, 200) } : {}),
      reasonDe: disambig.reasonDe.slice(0, 220),
      dedupKey: pendingKey,
    };
    return {
      applied: false,
      duplicateSkipped: false,
      assignmentStatus: disambig.status,
      eventType: candidate.eventType,
      reasonDe: disambig.reasonDe,
      pendingCandidate,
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

  const isScoredType =
    candidate.eventType === 'comprehension' ||
    candidate.eventType === 'apply' ||
    candidate.eventType === 'transfer';

  const updated = advanceCompetenceOnEvent(target, candidate.eventType, {
    channel: 'chat',
    summaryDe: candidate.summaryDe,
    score: isScoredType ? candidate.score : undefined,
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
 */
export function appendPendingChatEvidences(
  existing: PendingChatEvidence[] | undefined,
  incoming: PendingChatEvidence[],
  maxItems = 40
): { items: PendingChatEvidence[]; added: PendingChatEvidence[] } {
  const base = Array.isArray(existing) ? existing : [];
  const seen = new Set(base.map((p) => p.dedupKey));
  const added: PendingChatEvidence[] = [];
  for (const cand of incoming) {
    if (!cand.dedupKey || seen.has(cand.dedupKey)) continue;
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
