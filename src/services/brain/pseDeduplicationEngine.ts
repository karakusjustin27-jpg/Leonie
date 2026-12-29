import type { ResearchCase, ResearchCaseStage } from '../../types/pse';
import type { LearningGoal, LearningTask, KnowledgeEntry, KnowledgeDomain } from '../../types/brain';

export type DuplicationVerdict =
  | 'exact-match'       // Identical ID or exact normalized title/question match with active/recent case
  | 'active-overlap'    // Active research case or goal already covers this domain & question topic
  | 'refuted-historical'// Previous case was refuted or rejected; allowed only if parameters/question are distinct
  | 'independent-novel' // Truly new research case or question
  | 'uncertain';        // Ambiguous similarity; do not suppress automatically (safe fallback)

export interface DuplicationCheckResult {
  verdict: DuplicationVerdict;
  matchedCaseId?: string;
  matchedGoalId?: string;
  matchedTaskId?: string;
  reasonDe: string;
}

/**
 * Normalizes text for robust comparison: lowercase, strip punctuation and extra spaces.
 */
export function normalizeResearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Determines whether two normalized questions share core intent vs distinct focus.
 */
export function shareCoreResearchIntent(q1: string, q2: string): boolean {
  const n1 = normalizeResearchText(q1);
  const n2 = normalizeResearchText(q2);
  if (n1 === n2) return true;
  if (n1.includes(n2) || n2.includes(n1)) return true;

  const words1 = new Set(n1.split(' ').filter((w) => w.length > 3));
  const words2 = new Set(n2.split(' ').filter((w) => w.length > 3));
  if (words1.size === 0 || words2.size === 0) return false;

  let intersection = 0;
  for (const w of words1) {
    if (words2.has(w)) intersection++;
  }
  const union = new Set([...words1, ...words2]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  return jaccard >= 0.25;
}

function isHistoricalOrRefutedStage(stage: ResearchCaseStage): boolean {
  return ['validated', 'integrated', 'review-scheduled', 'parked-insufficient', 'rejected'].includes(stage);
}

/**
 * Central Research Deduplication Engine.
 * Evaluates candidate questions or research cases against existing records across
 * KnowledgeStore, LearningGoals, LearningTasks, and ResearchCases.
 */
export function evaluateResearchDuplication(candidate: {
  id?: string;
  question: string;
  domain: KnowledgeDomain | string;
  derivedFromGapId?: string;
}, options: {
  existingCases?: ResearchCase[];
  existingGoals?: LearningGoal[];
  existingTasks?: LearningTask[];
  existingKnowledge?: KnowledgeEntry[];
}): DuplicationCheckResult {
  const cases = options.existingCases ?? [];
  const goals = options.existingGoals ?? [];
  const tasks = options.existingTasks ?? [];
  const knowledge = options.existingKnowledge ?? [];

  const normCandidateQ = normalizeResearchText(candidate.question);

  // 1. Check exact ID or derivedFromGapId matches
  if (candidate.id) {
    const exactCase = cases.find((c) => c.id === candidate.id);
    if (exactCase) {
      if (isHistoricalOrRefutedStage(exactCase.stage)) {
        return {
          verdict: 'refuted-historical',
          matchedCaseId: exactCase.id,
          reasonDe: `Exakter ResearchCase ${exactCase.id} existiert bereits im Status '${exactCase.stage}'.`,
        };
      }
      return {
        verdict: 'exact-match',
        matchedCaseId: exactCase.id,
        reasonDe: `Aktiver ResearchCase ${exactCase.id} mit gleicher ID gefunden.`,
      };
    }
  }

  if (candidate.derivedFromGapId) {
    const caseByGap = cases.find((c) => c.derivedFromGapId === candidate.derivedFromGapId);
    if (caseByGap) {
      if (isHistoricalOrRefutedStage(caseByGap.stage)) {
        return {
          verdict: 'refuted-historical',
          matchedCaseId: caseByGap.id,
          reasonDe: `Case aus Gap ${candidate.derivedFromGapId} hat Status '${caseByGap.stage}'.`,
        };
      }
      return {
        verdict: 'exact-match',
        matchedCaseId: caseByGap.id,
        reasonDe: `Aktiver ResearchCase ist bereits aus Gap ${candidate.derivedFromGapId} entstanden.`,
      };
    }
  }

  // 2. Check active ResearchCases for domain & core intent overlap
  for (const c of cases) {
    if (c.domain === candidate.domain || c.relatedDomains.includes(candidate.domain as KnowledgeDomain)) {
      const normCaseQ = normalizeResearchText(c.researchQuestion || c.title);
      if (normCaseQ === normCandidateQ) {
        if (isHistoricalOrRefutedStage(c.stage)) {
          return {
            verdict: 'refuted-historical',
            matchedCaseId: c.id,
            reasonDe: `Historischer ResearchCase ${c.id} hat identischen Fragetitel (Status: ${c.stage}).`,
          };
        }
        return {
          verdict: 'exact-match',
          matchedCaseId: c.id,
          reasonDe: `Aktiver ResearchCase ${c.id} hat exakt denselben Fragetitel.`,
        };
      }

      if (shareCoreResearchIntent(candidate.question, c.researchQuestion || c.title)) {
        if (isHistoricalOrRefutedStage(c.stage)) {
          return {
            verdict: 'refuted-historical',
            matchedCaseId: c.id,
            reasonDe: `Ähnlicher historischer ResearchCase ${c.id} (Status: ${c.stage}).`,
          };
        }
        return {
          verdict: 'active-overlap',
          matchedCaseId: c.id,
          reasonDe: `Aktiver ResearchCase ${c.id} deckt denselben Kernforschritt ab.`,
        };
      }
    }
  }

  // 3. Check LearningGoals & Tasks
  for (const g of goals) {
    if (g.domain === candidate.domain && shareCoreResearchIntent(candidate.question, g.title)) {
      if (g.status === 'completed') {
        return {
          verdict: 'refuted-historical',
          matchedGoalId: g.id,
          reasonDe: `LearningGoal '${g.title}' ist bereits abgeschlossen.`,
        };
      }
      return {
        verdict: 'active-overlap',
        matchedGoalId: g.id,
        reasonDe: `Aktives LearningGoal '${g.title}' existiert bereits.`,
      };
    }
  }

  for (const t of tasks) {
    if (t.domain === candidate.domain && shareCoreResearchIntent(candidate.question, t.question)) {
      if (t.status === 'done') {
        return {
          verdict: 'refuted-historical',
          matchedTaskId: t.id,
          reasonDe: `LearningTask '${t.question}' ist bereits erledigt.`,
        };
      }
      return {
        verdict: 'active-overlap',
        matchedTaskId: t.id,
        reasonDe: `Aktive LearningTask '${t.question}' existiert bereits.`,
      };
    }
  }

  // 4. Check Knowledge store titles
  for (const k of knowledge) {
    if (k.domain === candidate.domain && shareCoreResearchIntent(candidate.question, k.title)) {
      if (k.status === 'refuted') {
        return {
          verdict: 'refuted-historical',
          reasonDe: `Widerlegter Wissenseintrag '${k.title}' existiert.`,
        };
      }
      return {
        verdict: 'active-overlap',
        reasonDe: `Wissenseintrag '${k.title}' deckt diesen Gegenstand ab.`,
      };
    }
  }

  // 5. Default fallback: uncertain if question text is very short, otherwise independent-novel
  if (candidate.question.trim().length < 8) {
    return {
      verdict: 'uncertain',
      reasonDe: 'Fragetext zu kurz für sichere Duplikaterkennung. Als ungeklärt eingestuft.',
    };
  }

  return {
    verdict: 'independent-novel',
    reasonDe: 'Keine signifikanten Überschneidungen mit aktiven Fällen oder Zielen gefunden.',
  };
}
