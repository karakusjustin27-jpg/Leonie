import type {
  KnowledgeDomain,
  KnowledgeEntry,
  LearningBudgetState,
  LearningLogEntry,
  LearningLogType,
  LearningTask,
  QuizOutcome,
  TaskPriority,
  TaskSource,
} from '../../types/brain';
import { KNOWLEDGE_DOMAINS } from '../../types/brain';
import { createBrainId, linkKnowledgeEntries } from './knowledgeStore';
import {
  computeDecayScore,
  ensureCompetenceRecord,
  synchronizeCompetenceFields,
} from './competenceEngine';

export const DEFAULT_DAILY_LEARNING_LIMIT = 6;
export const MAX_DAILY_LEARNING_LIMIT = 10;
export const MAX_STEPS_PER_CONTROLLED_CYCLE = 2;
export const MAX_AUDIT_LOG_ENTRIES = 120;
export const REVIEW_INTERVAL_STEPS_DAYS = [1, 3, 7, 14, 30, 60] as const;

const FINGERPRINT_STOPWORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen',
  'und', 'oder', 'aber', 'weil', 'dass', 'wenn', 'dann', 'doch', 'noch', 'schon',
  'wie', 'was', 'wer', 'wo', 'wann', 'warum', 'wieso', 'kann', 'kannst', 'ist', 'sind',
  'war', 'wird', 'mit', 'von', 'für', 'auf', 'aus', 'bei', 'nach', 'über', 'unter',
  'funktioniert', 'funktionieren', 'erklär', 'erkläre', 'erklären', 'bitte', 'mir',
  'genau', 'eigentlich', 'unterschied', 'zwischen', 'bedeutet', 'einfach', 'gibt',
  'eine', 'eines', 'dies', 'diese', 'dieser', 'dieses', 'zum', 'zur', 'vom', 'beim',
]);

export function getTodayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createInitialBudget(dailyLimit = DEFAULT_DAILY_LEARNING_LIMIT): LearningBudgetState {
  return {
    date: getTodayKey(),
    callsUsedToday: 0,
    dailyLimit: Math.max(1, Math.min(MAX_DAILY_LEARNING_LIMIT, Math.round(dailyLimit))),
  };
}

export function normalizeBudgetForToday(
  raw: LearningBudgetState | undefined,
  defaultLimit = DEFAULT_DAILY_LEARNING_LIMIT
): LearningBudgetState {
  const today = getTodayKey();
  if (!raw || typeof raw !== 'object' || raw.date !== today) {
    return createInitialBudget(raw?.dailyLimit ?? defaultLimit);
  }
  const limit =
    typeof raw.dailyLimit === 'number' && Number.isFinite(raw.dailyLimit)
      ? Math.max(1, Math.min(MAX_DAILY_LEARNING_LIMIT, Math.round(raw.dailyLimit)))
      : defaultLimit;
  const used =
    typeof raw.callsUsedToday === 'number' && Number.isFinite(raw.callsUsedToday)
      ? Math.max(0, Math.round(raw.callsUsedToday))
      : 0;
  return {
    date: today,
    callsUsedToday: used,
    dailyLimit: limit,
    lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : undefined,
  };
}

export function canSpendBudget(budget: LearningBudgetState, cost = 1): boolean {
  const cur = normalizeBudgetForToday(budget);
  return cur.callsUsedToday + cost <= cur.dailyLimit;
}

export function spendBudget(budget: LearningBudgetState, cost = 1): LearningBudgetState {
  const cur = normalizeBudgetForToday(budget);
  return {
    ...cur,
    callsUsedToday: cur.callsUsedToday + Math.max(0, Math.round(cost)),
    lastRunAt: new Date().toISOString(),
  };
}

function extractFingerprintTokens(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[^a-zäöüß0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !FINGERPRINT_STOPWORDS.has(w));
  return Array.from(new Set(raw)).sort();
}

export function computeTopicFingerprint(domain: KnowledgeDomain, question: string): string {
  const tokens = extractFingerprintTokens(question);
  return `${domain.toLowerCase()}::${tokens.slice(0, 6).join('|')}`;
}

export function isDuplicateLearningTask(
  tasks: LearningTask[],
  domain: KnowledgeDomain,
  question: string
): LearningTask | null {
  const cleanQ = question.trim().toLowerCase().replace(/\s+/g, ' ');
  const candidateTokens = new Set(extractFingerprintTokens(question));
  const candidateFp = computeTopicFingerprint(domain, question);

  for (const task of tasks) {
    if (task.question.trim().toLowerCase().replace(/\s+/g, ' ') === cleanQ) {
      return task;
    }
    if (task.domain !== domain) continue;
    if (task.fingerprint && task.fingerprint === candidateFp && candidateTokens.size > 0) {
      return task;
    }
    if (candidateTokens.size >= 2) {
      const existingTokens = extractFingerprintTokens(task.question);
      if (existingTokens.length >= 2) {
        const overlap = existingTokens.filter((t) => candidateTokens.has(t)).length;
        const union = new Set([...existingTokens, ...candidateTokens]).size;
        const jaccard = union > 0 ? overlap / union : 0;
        if (jaccard >= 0.72) {
          return task;
        }
      }
    }
  }
  return null;
}

export function computeTaskPriority(
  domain: KnowledgeDomain,
  source: TaskSource,
  knowledge: KnowledgeEntry[],
  attempts = 0
): { priority: TaskPriority; priorityReason: string } {
  const domainEntries = knowledge.filter((e) => e.domain === domain);
  const verifiedInDomain = domainEntries.filter((e) => e.status === 'verified').length;

  if (attempts >= 2) {
    return {
      priority: 'high',
      priorityReason: `Hartnäckige Wissenslücke (${attempts} erfolglose Versuche) — gezielt nacharbeiten.`,
    };
  }
  if (source === 'review') {
    return {
      priority: 'high',
      priorityReason: 'Fällige Wiederholung oder offene Frage aus dem Langzeitspeicher.',
    };
  }
  if (source === 'chat-gap' && verifiedInDomain <= 2) {
    return {
      priority: 'high',
      priorityReason: `Aus echtem Gespräch erkannt; ${domain} hat erst ${verifiedInDomain} verifizierte Einträge.`,
    };
  }
  if (source === 'chat-gap') {
    return {
      priority: 'medium',
      priorityReason: 'Aus einem Gespräch erkannt und als offene Frage vorgemerkt.',
    };
  }
  if (source === 'capability-analysis') {
    return {
      priority: 'medium',
      priorityReason: `Durch Fähigkeitsanalyse identifizierter Aufbau-Bereich (${domain}).`,
    };
  }
  if (source === 'followup') {
    return {
      priority: 'low',
      priorityReason: 'Sinnvolles Aufbauthema nach abgeschlossenem Lernen.',
    };
  }
  return {
    priority: verifiedInDomain <= 2 ? 'high' : 'medium',
    priorityReason:
      verifiedInDomain <= 2
        ? `${domain} ist noch dünn abgedeckt (${verifiedInDomain} verifizierte Einträge).`
        : 'Manuell oder regulär eingeplante Lernaufgabe.',
  };
}

export function sortTasksByPriority(tasks: LearningTask[]): LearningTask[] {
  const weight: Record<TaskPriority, number> = { high: 3, medium: 2, low: 1 };
  const statusWeight: Record<LearningTask['status'], number> = {
    queued: 3,
    failed: 2,
    done: 1,
  };
  return [...tasks].sort((a, b) => {
    const sw = (statusWeight[b.status] ?? 0) - (statusWeight[a.status] ?? 0);
    if (sw !== 0) return sw;
    const pg = Number(Boolean(b.persistentGap)) - Number(Boolean(a.persistentGap));
    if (pg !== 0) return pg;
    const pw = (weight[b.priority ?? 'medium'] ?? 2) - (weight[a.priority ?? 'medium'] ?? 2);
    if (pw !== 0) return pw;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

export function markTaskAttemptFailure(task: LearningTask, errorMessage: string): LearningTask {
  const nextAttempts = (task.attempts ?? 0) + 1;
  return {
    ...task,
    status: 'failed',
    attempts: nextAttempts,
    lastAttemptAt: new Date().toISOString(),
    persistentGap: nextAttempts >= 2,
    errorNote: errorMessage.trim().slice(0, 320),
  };
}

export function scheduleNextReview(
  entry: KnowledgeEntry,
  outcome: QuizOutcome | 'manual-review',
  nowDate: Date = new Date(),
  options?: { deferCountToEvent?: boolean }
): KnowledgeEntry {
  const currentInterval = entry.reviewIntervalDays ?? 1;
  const idx = REVIEW_INTERVAL_STEPS_DAYS.findIndex((d) => d >= currentInterval);
  const currentIdx = idx === -1 ? REVIEW_INTERVAL_STEPS_DAYS.length - 1 : idx;

  let nextInterval: number;
  if (outcome === 'failed') {
    nextInterval = REVIEW_INTERVAL_STEPS_DAYS[0]; // reset to 1 day
  } else if (outcome === 'partial') {
    nextInterval = REVIEW_INTERVAL_STEPS_DAYS[Math.max(0, currentIdx)];
  } else if (outcome === 'passed') {
    const nextIdx = Math.min(REVIEW_INTERVAL_STEPS_DAYS.length - 1, currentIdx + 1);
    nextInterval = REVIEW_INTERVAL_STEPS_DAYS[nextIdx];
  } else {
    // manual review confirms recall slightly without pretending a graded quiz was passed
    const nextIdx = Math.min(REVIEW_INTERVAL_STEPS_DAYS.length - 1, currentIdx);
    nextInterval = REVIEW_INTERVAL_STEPS_DAYS[nextIdx];
  }

  const nextReview = new Date(nowDate.getTime() + nextInterval * 24 * 60 * 60 * 1000);
  const nowIso = nowDate.toISOString();

  if (options?.deferCountToEvent) {
    return {
      ...entry,
      reviewIntervalDays: nextInterval,
      nextReviewAt: nextReview.toISOString(),
      lastReviewedAt: nowIso,
      updatedAt: nowIso,
      ...(outcome !== 'manual-review' ? { lastQuizAt: nowIso } : {}),
    };
  }

  const comp = ensureCompetenceRecord(entry);
  return synchronizeCompetenceFields({
    ...entry,
    reviewIntervalDays: nextInterval,
    nextReviewAt: nextReview.toISOString(),
    lastReviewedAt: nowIso,
    updatedAt: nowIso,
    ...(outcome !== 'manual-review' ? { lastQuizAt: nowIso } : {}),
    competence: {
      ...comp,
      reviewCount: comp.reviewCount + 1,
      lastReviewedAt: nowIso,
      decayScore: computeDecayScore(nowIso),
    },
  });
}

export function getDueReviewEntries(entries: KnowledgeEntry[], nowMs = Date.now()): KnowledgeEntry[] {
  const cutoff30Days = nowMs - 30 * 24 * 60 * 60 * 1000;
  return entries
    .filter((entry) => {
      if (entry.category === 'refuted' || entry.status === 'refuted') {
        return false;
      }
      if (entry.nextReviewAt) {
        const due = Date.parse(entry.nextReviewAt);
        if (!Number.isNaN(due) && due <= nowMs) return true;
      }
      if (entry.category === 'open-question' || entry.status === 'needs-review') {
        return true;
      }
      if (entry.category === 'assumption' || entry.status === 'provisional') {
        const ref = entry.lastReviewedAt || entry.updatedAt || entry.createdAt;
        const ts = Date.parse(ref);
        return Number.isNaN(ts) || ts < cutoff30Days;
      }
      return false;
    })
    .sort((a, b) => {
      const aDue = a.nextReviewAt ? Date.parse(a.nextReviewAt) : 0;
      const bDue = b.nextReviewAt ? Date.parse(b.nextReviewAt) : 0;
      return aDue - bDue;
    })
    .slice(0, 14);
}

export function autoLinkKnowledgeEntry(
  entries: KnowledgeEntry[],
  targetId: string,
  relatedHints: string[] = []
): { entries: KnowledgeEntry[]; linkedIds: string[]; linkedTitles: string[] } {
  const target = entries.find((e) => e.id === targetId);
  if (!target) return { entries, linkedIds: [], linkedTitles: [] };

  const targetTokens = new Set([
    ...extractFingerprintTokens(target.title),
    ...extractFingerprintTokens(target.content).slice(0, 14),
    ...relatedHints.flatMap((h) => extractFingerprintTokens(h)),
  ]);
  const lowerHints = relatedHints.map((h) => h.trim().toLowerCase()).filter((h) => h.length >= 4);

  const candidates = entries
    .filter((e) => e.id !== targetId)
    .map((e) => {
      let score = 0;
      const hay = `${e.title} ${e.content}`.toLowerCase();
      if (e.domain === target.domain) score += 2;
      for (const hint of lowerHints) {
        if (e.title.toLowerCase().includes(hint) || hint.includes(e.title.toLowerCase())) {
          score += 5;
        } else if (hay.includes(hint)) {
          score += 2;
        }
      }
      const otherTokens = extractFingerprintTokens(`${e.title} ${e.content}`);
      for (const tok of otherTokens) {
        if (targetTokens.has(tok)) {
          score += e.title.toLowerCase().includes(tok) ? 3 : 1;
        }
      }
      return { entry: e, score };
    })
    .filter((x) => x.score >= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  let nextEntries = entries;
  const linkedIds: string[] = [];
  const linkedTitles: string[] = [];
  for (const c of candidates) {
    if (!target.relatedIds.includes(c.entry.id)) {
      nextEntries = linkKnowledgeEntries(nextEntries, targetId, c.entry.id);
      linkedIds.push(c.entry.id);
      linkedTitles.push(c.entry.title);
    }
  }
  return { entries: nextEntries, linkedIds, linkedTitles };
}

export interface NextLearningStepSuggestion {
  domain: KnowledgeDomain;
  question: string;
  reason: string;
  source: TaskSource;
  priority: TaskPriority;
  existingEntryId?: string;
}

export function suggestNextLearningStep(
  knowledge: KnowledgeEntry[],
  tasks: LearningTask[]
): NextLearningStepSuggestion {
  // 1. Prioritize persistent gaps or queued high-priority tasks first
  const sorted = sortTasksByPriority(tasks);
  const queued = sorted.find((t) => t.status === 'queued' || t.persistentGap);
  if (queued) {
    return {
      domain: queued.domain,
      question: queued.question,
      reason: queued.persistentGap
        ? `Hartnäckige Lücke erneut prüfen (${queued.attempts ?? 2} Fehlversuche bisher).`
        : queued.priorityReason || 'Höchstpriorisierte offene Lernaufgabe im Plan.',
      source: queued.source ?? 'manual',
      priority: queued.priority ?? 'high',
    };
  }

  // 2. Next check due reviews / open questions
  const due = getDueReviewEntries(knowledge);
  if (due.length > 0) {
    const entry = due[0];
    return {
      domain: entry.domain,
      question: `Überprüfe und vertiefe das Thema: ${entry.title}`,
      reason: `Fällige Überprüfung/Wiederholung für „${entry.title}“ (Status: ${entry.status}).`,
      source: 'review',
      priority: 'high',
      existingEntryId: entry.id,
    };
  }

  // 3. Otherwise suggest strengthening the least-covered scientific domain
  const domainCounts = KNOWLEDGE_DOMAINS.map((domain) => ({
    domain,
    count: knowledge.filter((e) => e.domain === domain).length,
    verified: knowledge.filter((e) => e.domain === domain && e.status === 'verified').length,
  })).sort((a, b) => a.verified - b.verified || a.count - b.count);

  const weakest = domainCounts[0]?.domain ?? 'Physik';
  const starterTopics: Record<KnowledgeDomain, string> = {
    Mathematik: 'Was ist der Unterschied zwischen Korrelation und statistischer Signifikanz?',
    Physik: 'Wie funktioniert Supraleitung und warum hat sie keinen elektrischen Widerstand?',
    Chemie: 'Wie wirken Katalysatoren auf die Aktivierungsenergie chemischer Reaktionen?',
    Biologie: 'Wie funktioniert die Genregulation in Zellen über Epigenetik?',
    Astronomie: 'Wie erkennen Astronomen Exoplaneten mithilfe der Transitmethode?',
    Informatik: 'Wie funktioniert asymmetrische Public-Key-Verschlüsselung im Prinzip?',
    Naturwissenschaften: 'Was macht eine wissenschaftliche Hypothese falsifizierbar?',
    Technik: 'Wie funktioniert eine Wärmepumpe physikalisch und was sagt die Jahresarbeitszahl aus?',
  };

  return {
    domain: weakest,
    question: starterTopics[weakest],
    reason: `${weakest} hat aktuell die geringste Abdeckung an verifiziertem Wissen (${domainCounts[0]?.verified ?? 0} Einträge).`,
    source: 'capability-analysis',
    priority: 'medium',
  };
}

export function createLearningLogEntry(
  type: LearningLogType,
  message: string,
  ok: boolean,
  domain?: KnowledgeDomain,
  refId?: string
): LearningLogEntry {
  return {
    id: createBrainId('log'),
    timestamp: new Date().toISOString(),
    type,
    domain,
    message: message.trim().slice(0, 320),
    ok,
    refId,
  };
}

export function appendLearningLog(
  logs: LearningLogEntry[],
  type: LearningLogType,
  message: string,
  ok: boolean,
  domain?: KnowledgeDomain,
  refId?: string
): LearningLogEntry[] {
  const entry = createLearningLogEntry(type, message, ok, domain, refId);
  return [entry, ...logs].slice(0, MAX_AUDIT_LOG_ENTRIES);
}
