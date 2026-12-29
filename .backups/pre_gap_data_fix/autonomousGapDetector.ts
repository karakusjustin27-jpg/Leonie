import type {
  KnowledgeDomain,
  KnowledgeEntry,
} from '../../types/brain';
import { KNOWLEDGE_DOMAINS } from '../../types/brain';
import type { BrainMetaState } from './learningEngine';
import { computeDecayScore, ensureCompetenceRecord } from './competenceEngine';

export interface IdentifiedKnowledgeGap {
  id: string;
  topic: string;
  domain: KnowledgeDomain;
  urgencyScore: number; // 0 to 100
  reasonDe: string;
  category: 'decay' | 'mistake' | 'unverified' | 'domain-deficit' | 'persistent-gap';
  existingEntryId?: string;
  suggestedAction: 'review' | 'transfer-test' | 'remedial-learn' | 'deep-learn';
}

export interface GapAnalysisReport {
  timestamp: string;
  topGaps: IdentifiedKnowledgeGap[];
  selectedGoal: IdentifiedKnowledgeGap | null;
  justificationDe: string;
  domainDistribution: Record<KnowledgeDomain, { total: number; verified: number; mastered: number }>;
}

/**
 * Analyzes the entire knowledge store and brain metadata to identify and prioritize real knowledge gaps.
 */
export function analyzeKnowledgeGaps(
  knowledge: KnowledgeEntry[],
  brainMeta?: Partial<BrainMetaState>
): GapAnalysisReport {
  const gaps: IdentifiedKnowledgeGap[] = [];
  const domainDistribution = {} as Record<KnowledgeDomain, { total: number; verified: number; mastered: number }>;

  for (const d of KNOWLEDGE_DOMAINS) {
    domainDistribution[d] = { total: 0, verified: 0, mastered: 0 };
  }

  // 1. Analyze existing knowledge entries
  for (const entry of knowledge) {
    const comp = ensureCompetenceRecord(entry);
    const decay = computeDecayScore(comp.lastReviewedAt);
    const mistakeCount = comp.mistakesLogged.length;

    // Track domain distribution
    if (domainDistribution[entry.domain]) {
      domainDistribution[entry.domain].total++;
      if (comp.level === 'verified') domainDistribution[entry.domain].verified++;
      if (comp.level === 'mastered') domainDistribution[entry.domain].mastered++;
    }

    // Check for serious mistake accumulation
    if (mistakeCount > 0) {
      const urgency = Math.min(100, Math.round(50 + mistakeCount * 20 + decay * 20));
      gaps.push({
        id: `gap_err_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: urgency,
        category: 'mistake',
        reasonDe: `${mistakeCount} ungelöste(r) oder wiederholte(r) Fehler protokolliert. Zuletzt korrigiert: „${comp.mistakesLogged[0]?.mistake || 'Korrektur offen'}“.`,
        existingEntryId: entry.id,
        suggestedAction: 'remedial-learn',
      });
    }

    // Check for high decay (spaced repetition due / 48h rule)
    if (decay > 0.45) {
      const urgency = Math.min(100, Math.round(decay * 80 + (comp.level === 'mastered' ? 10 : 20)));
      gaps.push({
        id: `gap_decay_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: urgency,
        category: 'decay',
        reasonDe: `Hoher Wissenszerfall (Decay-Score: ${(decay * 100).toFixed(0)}%). Seit ${Math.round((Date.now() - new Date(comp.lastReviewedAt).getTime()) / (1000 * 3600 * 24))} Tagen nicht mehr überprüft.`,
        existingEntryId: entry.id,
        suggestedAction: comp.level === 'verified' || comp.level === 'mastered' ? 'transfer-test' : 'review',
      });
    }

    // Check for lack of practical evidence
    if (comp.level === 'learned' && comp.appliedTasks.length === 0 && comp.verifiedQuizzes.length === 0) {
      gaps.push({
        id: `gap_evidence_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: 45,
        category: 'unverified',
        reasonDe: 'Theoretisches Wissen vorhanden, jedoch fehlen praktische Nachweise und Tests.',
        existingEntryId: entry.id,
        suggestedAction: 'transfer-test',
      });
    }
  }

  // 2. Check queued tasks and persistent gaps from brainMeta
  if (brainMeta?.tasks) {
    for (const t of brainMeta.tasks) {
      if (t.persistentGap) {
        gaps.push({
          id: `gap_task_${t.id}`,
          topic: t.question,
          domain: t.domain,
          urgencyScore: 88,
          category: 'persistent-gap',
          reasonDe: `Hartnäckige Wissenslücke mit ${t.attempts || 2} Fehlversuchen in der Aufgabenbearbeitung.`,
          suggestedAction: 'remedial-learn',
        });
      }
    }
  }

  // 3. Check for domain imbalances (scientific domains with no or very low coverage)
  const sortedDomains = KNOWLEDGE_DOMAINS.map((d) => ({
    domain: d,
    verified: domainDistribution[d]?.verified || 0,
    total: domainDistribution[d]?.total || 0,
  })).sort((a, b) => a.verified - b.verified || a.total - b.total);

  if (sortedDomains[0] && sortedDomains[0].total < 2) {
    const weakest = sortedDomains[0].domain;
    gaps.push({
      id: `gap_domain_${weakest}`,
      topic: `Grundlagenaufbau im Fachbereich ${weakest}`,
      domain: weakest,
      urgencyScore: 50,
      category: 'domain-deficit',
      reasonDe: `Fachbereich ${weakest} weist ein strukturelles Defizit auf (${sortedDomains[0].total} Einträge, ${sortedDomains[0].verified} verifiziert).`,
      suggestedAction: 'deep-learn',
    });
  }

  // Sort gaps by urgency score descending
  const sortedGaps = gaps.sort((a, b) => b.urgencyScore - a.urgencyScore);
  const topGaps = sortedGaps.slice(0, 3);
  const selectedGoal = topGaps[0] || null;

  // Build transparent justification
  let justificationDe = 'Die Wissensbasis befindet sich in einem ausgewogenen und stabilen Zustand.';
  if (selectedGoal) {
    if (selectedGoal.category === 'mistake') {
      justificationDe = `Priorität 1: Korrektur vor Neuwissen. Für „${selectedGoal.topic}“ wurden dokumentierte Fehler festgestellt, die ein gezieltes Nachlernen erfordern (Dringlichkeit: ${selectedGoal.urgencyScore}/100).`;
    } else if (selectedGoal.category === 'persistent-gap') {
      justificationDe = `Priorität 1: Lösung der hartnäckigen Lücke „${selectedGoal.topic}“ (Dringlichkeit: ${selectedGoal.urgencyScore}/100) zur Sicherung fundamentaler Logik.`;
    } else if (selectedGoal.category === 'decay') {
      justificationDe = `Priorität 1: Reaktivierung von veraltetem Wissen für „${selectedGoal.topic}“ (Dringlichkeit: ${selectedGoal.urgencyScore}/100), um Wissenszerfall und Regression zu stoppen.`;
    } else if (selectedGoal.category === 'domain-deficit') {
      justificationDe = `Priorität 1: Schließen des Fachbereichsdefizits in „${selectedGoal.domain}“ (Dringlichkeit: ${selectedGoal.urgencyScore}/100) zur Ausbalancierung der kognitiven Fähigkeiten.`;
    } else {
      justificationDe = `Priorität 1: Praktische Überprüfung für „${selectedGoal.topic}“ (Dringlichkeit: ${selectedGoal.urgencyScore}/100), um theoretische Thesen evidenzbasiert zu untermauern.`;
    }
  }

  return {
    timestamp: new Date().toISOString(),
    topGaps,
    selectedGoal,
    justificationDe,
    domainDistribution,
  };
}
