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
  sourceTaskId?: string;
  rawLastReviewedAt?: string;
  rawDecayScore?: number;
  rawMistakeCount?: number;
  formulaBreakdownDe: string;
  suggestedAction: 'review' | 'transfer-test' | 'remedial-learn' | 'deep-learn';
  semanticKind?:
    | 'mistake-remediation'
    | 'decay-review'
    | 'transfer-gap'
    | 'open-research-question'
    | 'assumption-check'
    | 'needs-review-check'
    | 'persistent-gap'
    | 'domain-deficit';
}

export interface GapAnalysisReport {
  timestamp: string;
  hasSufficientData: boolean;
  statusReasonDe: string;
  totalEntriesAnalyzed: number;
  totalMistakesFound: number;
  totalDueReviewsFound: number;
  topGaps: IdentifiedKnowledgeGap[];
  selectedGoal: IdentifiedKnowledgeGap | null;
  justificationDe: string;
  domainDistribution: Record<KnowledgeDomain, { total: number; verified: number; mastered: number }>;
}

/**
 * Mathematically evaluates the real knowledge store and brain metadata.
 * Strikt evidenzbasiert: Erfindet niemals Lücken, IDs oder Tests ohne reale Datenbankbasis.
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

  let totalMistakesFound = 0;
  let totalDueReviewsFound = 0;

  // 1. Analyze existing knowledge entries (refuted entries are completely excluded)
  for (const entry of knowledge) {
    if (entry.category === 'refuted' || entry.status === 'refuted') {
      continue;
    }

    const comp = ensureCompetenceRecord(entry);
    const decay = computeDecayScore(comp.lastReviewedAt);
    const unresolvedMistakes = comp.mistakesLogged.filter((m) => !m.resolvedAt);
    const mistakeCount = unresolvedMistakes.length;

    const isOpenQuestion = entry.category === 'open-question';
    const isAssumption = entry.category === 'assumption';
    const isNeedsReview = entry.status === 'needs-review';

    totalMistakesFound += mistakeCount;
    if (decay > 0.45) totalDueReviewsFound++;

    // Track domain distribution
    if (domainDistribution[entry.domain]) {
      domainDistribution[entry.domain].total++;
      if (comp.level === 'verified') domainDistribution[entry.domain].verified++;
      if (comp.level === 'mastered') domainDistribution[entry.domain].mastered++;
    }

    // A. Priority 1: Unresolved mistake accumulation
    if (mistakeCount > 0) {
      const decayPoints = Math.round(decay * 20);
      const urgency = Math.min(100, Math.round(50 + mistakeCount * 20 + decay * 20));
      gaps.push({
        id: `gap_err_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: urgency,
        category: 'mistake',
        semanticKind: 'mistake-remediation',
        reasonDe: `${mistakeCount} ungelöste(r) Fehler protokolliert. Aktuell offen: „${unresolvedMistakes[0]?.mistake || 'Korrektur offen'}“.`,
        existingEntryId: entry.id,
        rawLastReviewedAt: comp.lastReviewedAt,
        rawDecayScore: decay,
        rawMistakeCount: mistakeCount,
        formulaBreakdownDe: `Basis: 50 Punkte + Fehler-Anteil: ${mistakeCount * 20} Punkte + Decay-Anteil in Dringlichkeitspunkten: ${decayPoints} Punkte = ${urgency}/100`,
        suggestedAction: 'remedial-learn',
      });
    }

    // B. Priority 2: High decay (spaced repetition due / 48h rule)
    if (decay > 0.45) {
      const levelBonus = comp.level === 'mastered' ? 10 : 20;
      const decayPoints = Math.round(decay * 70);
      const urgency = Math.min(100, Math.round(decay * 70 + levelBonus));
      const daysSince = Math.round((Date.now() - new Date(comp.lastReviewedAt).getTime()) / (1000 * 3600 * 24));
      const decayPctDe = (decay * 100).toFixed(1).replace('.', ',');

      let decayAction: IdentifiedKnowledgeGap['suggestedAction'] =
        comp.level === 'verified' || comp.level === 'mastered' ? 'transfer-test' : 'review';
      let decayReason = `Hoher Wissenszerfall (Roh-Decay: ${decay} = ${decayPctDe} %). Seit ${daysSince} Tagen (${comp.lastReviewedAt.slice(0, 10)}) nicht mehr überprüft.`;
      let decaySemantic: IdentifiedKnowledgeGap['semanticKind'] = 'decay-review';

      if (isOpenQuestion) {
        decayAction = 'deep-learn';
        decaySemantic = 'open-research-question';
        decayReason = `Offene Forschungsfrage mit hohem Wissenszerfall (Roh-Decay: ${decay} = ${decayPctDe} %). Seit ${daysSince} Tagen (${comp.lastReviewedAt.slice(0, 10)}) nicht weiter erforscht.`;
      } else if (isAssumption || isNeedsReview) {
        decayAction = 'review';
        decaySemantic = isNeedsReview ? 'needs-review-check' : 'assumption-check';
        decayReason = `${isAssumption ? 'Vorläufige Annahme' : 'Prüfbedürftiger Wissenseintrag'} mit hohem Wissenszerfall (Roh-Decay: ${decay} = ${decayPctDe} %). Seit ${daysSince} Tagen (${comp.lastReviewedAt.slice(0, 10)}) nicht überprüft.`;
      }

      gaps.push({
        id: `gap_decay_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: urgency,
        category: 'decay',
        semanticKind: decaySemantic,
        reasonDe: decayReason,
        existingEntryId: entry.id,
        rawLastReviewedAt: comp.lastReviewedAt,
        rawDecayScore: decay,
        rawMistakeCount: mistakeCount,
        formulaBreakdownDe: `Decay-Anteil in Dringlichkeitspunkten: ${decayPoints} Punkte + Level-Bonus: ${levelBonus} Punkte = ${urgency}/100`,
        suggestedAction: decayAction,
      });
    }

    // C. Priority 3: Epistemic / verification gap classification
    if (isOpenQuestion && comp.appliedTasks.length === 0 && comp.verifiedQuizzes.length === 0) {
      const qUrgency = isNeedsReview ? 54 : 52;
      gaps.push({
        id: `gap_evidence_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: qUrgency,
        category: 'unverified',
        semanticKind: 'open-research-question',
        reasonDe: 'Offene wissenschaftliche Forschungsfrage — erfordert gezielte Quellenrecherche und Hypothesenbildung statt Transfertest.',
        existingEntryId: entry.id,
        rawLastReviewedAt: comp.lastReviewedAt,
        rawDecayScore: decay,
        rawMistakeCount: mistakeCount,
        formulaBreakdownDe: `Offene Forschungsfrage (Quellen- und Hypothesenprüfung) = ${qUrgency}/100`,
        suggestedAction: 'deep-learn',
      });
    } else if (
      (isAssumption || isNeedsReview) &&
      ((comp.appliedTasks.length === 0 && comp.verifiedQuizzes.length === 0) || isNeedsReview)
    ) {
      const aUrgency = isNeedsReview ? 50 : 48;
      const aSemantic: IdentifiedKnowledgeGap['semanticKind'] = isNeedsReview
        ? 'needs-review-check'
        : 'assumption-check';
      const aReason =
        isAssumption && isNeedsReview
          ? 'Vorläufige und prüfbedürftige Annahme — erfordert Beleg- und Konsistenzprüfung statt Transfertest.'
          : isAssumption
            ? 'Vorläufige Annahme ohne abschließende Bestätigung — erfordert Evidenz- und Plausibilitätsprüfung statt Transfertest.'
            : 'Als prüfbedürftig markierter Wissenseintrag (needs-review) — erfordert fachliche Überprüfung statt bloßem Transfertest.';
      gaps.push({
        id: `gap_evidence_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: aUrgency,
        category: 'unverified',
        semanticKind: aSemantic,
        reasonDe: aReason,
        existingEntryId: entry.id,
        rawLastReviewedAt: comp.lastReviewedAt,
        rawDecayScore: decay,
        rawMistakeCount: mistakeCount,
        formulaBreakdownDe: `${isNeedsReview ? 'Prüfbedürftiger Eintrag (needs-review)' : 'Vorläufige Annahme (Evidenzprüfung)'} = ${aUrgency}/100`,
        suggestedAction: 'review',
      });
    } else if (
      !isOpenQuestion &&
      !isAssumption &&
      !isNeedsReview &&
      comp.level === 'learned' &&
      comp.appliedTasks.length === 0 &&
      comp.verifiedQuizzes.length === 0
    ) {
      gaps.push({
        id: `gap_evidence_${entry.id}`,
        topic: entry.title,
        domain: entry.domain,
        urgencyScore: 45,
        category: 'unverified',
        semanticKind: 'transfer-gap',
        reasonDe: 'Theoretisches Grundwissen vorhanden, jedoch fehlen praktische Nachweise und Tests.',
        existingEntryId: entry.id,
        rawLastReviewedAt: comp.lastReviewedAt,
        rawDecayScore: decay,
        rawMistakeCount: mistakeCount,
        formulaBreakdownDe: 'Konstante Einstufung für ungeprüfte Theoriemodule = 45/100',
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
          sourceTaskId: t.id,
          rawMistakeCount: t.attempts || 2,
          formulaBreakdownDe: `Hartnäckige Lücke (${t.attempts || 2} Fehlversuche) = 88/100`,
          suggestedAction: 'remedial-learn',
        });
      }
    }
  }

  // 3. Structural domain deficit: Only if total knowledge is non-empty and one domain has zero entries while others have knowledge
  const totalEntries = knowledge.length;
  if (totalEntries >= 4) {
    const emptyDomains = KNOWLEDGE_DOMAINS.filter((d) => (domainDistribution[d]?.total || 0) === 0);
    if (emptyDomains.length > 0) {
      const weakest = emptyDomains[0];
      gaps.push({
        id: `gap_domain_${weakest}`,
        topic: `Grundlagenaufbau im Fachbereich ${weakest}`,
        domain: weakest,
        urgencyScore: 40,
        category: 'domain-deficit',
        reasonDe: `Fachbereich ${weakest} weist 0 Einträge auf, während andere Gebiete bereits erschlossen sind.`,
        formulaBreakdownDe: 'Strukturelles Fachbereichsdefizit = 40/100',
        suggestedAction: 'deep-learn',
      });
    }
  }

  // Sort gaps strictly by urgency descending
  const sortedGaps = gaps.sort((a, b) => b.urgencyScore - a.urgencyScore);

  // Determine if sufficient data exists for an evidence-based gap analysis
  const hasSubstantialIssues = totalMistakesFound > 0 || totalDueReviewsFound > 0 || sortedGaps.some((g) => g.urgencyScore >= 60);
  const hasSufficientData = totalEntries >= 1 && hasSubstantialIssues;

  // Only expose gaps if sufficient evidence/issues justify them
  const topGaps = hasSufficientData ? sortedGaps.slice(0, 3) : [];
  const selectedGoal = topGaps[0] || null;

  let statusReasonDe = '';
  let justificationDe = '';

  if (totalEntries === 0) {
    statusReasonDe = 'Wissensspeicher ist vollkommen leer (0 Einträge). Keine fundierte mathematische Analyse möglich.';
    justificationDe = 'Keine Einträge im Speicher vorhanden.';
  } else if (!hasSubstantialIssues) {
    statusReasonDe = `Aktuell liegen keine ausreichenden Daten für eine fundierte Lückenanalyse vor: Es gibt 0 dokumentierte Fehler und 0 fällige Reviews unter den ${totalEntries} gespeicherten Einträgen.`;
    justificationDe = `Alle ${totalEntries} vorhandenen Wissenseinträge sind stabil, frisch überprüft oder weisen keine Fehlversuche auf.`;
  } else if (selectedGoal) {
    statusReasonDe = `${topGaps.length} konkrete Lücke(n) mit mathematischem Handlungsbedarf identifiziert.`;
    if (selectedGoal.category === 'mistake') {
      justificationDe = `Priorität 1: Korrektur vor Neuwissen. Für „${selectedGoal.topic}“ (ID: ${selectedGoal.existingEntryId || 'N/A'}) wurden dokumentierte Fehler festgestellt (Dringlichkeit: ${selectedGoal.urgencyScore}/100, ${selectedGoal.formulaBreakdownDe}).`;
    } else if (selectedGoal.category === 'persistent-gap') {
      justificationDe = `Priorität 1: Lösung der hartnäckigen Lücke „${selectedGoal.topic}“${selectedGoal.sourceTaskId ? ` (Task-ID: ${selectedGoal.sourceTaskId})` : ''} (Dringlichkeit: ${selectedGoal.urgencyScore}/100) zur Absicherung des Logikfundaments.`;
    } else if (selectedGoal.category === 'decay') {
      justificationDe = `Priorität 1: Reaktivierung von veraltetem Wissen für „${selectedGoal.topic}“ (ID: ${selectedGoal.existingEntryId || 'N/A'}, Dringlichkeit: ${selectedGoal.urgencyScore}/100, ${selectedGoal.formulaBreakdownDe}).`;
    } else if (selectedGoal.category === 'domain-deficit') {
      justificationDe = `Priorität 1: Schließen des Fachbereichsdefizits in „${selectedGoal.domain}“ (Dringlichkeit: ${selectedGoal.urgencyScore}/100).`;
    } else if (selectedGoal.semanticKind === 'open-research-question') {
      justificationDe = `Priorität 1: Wissenschaftliche Klärung der offenen Forschungsfrage „${selectedGoal.topic}“ (ID: ${selectedGoal.existingEntryId || 'N/A'}, Dringlichkeit: ${selectedGoal.urgencyScore}/100).`;
    } else if (
      selectedGoal.semanticKind === 'assumption-check' ||
      selectedGoal.semanticKind === 'needs-review-check'
    ) {
      justificationDe = `Priorität 1: Evidenz- und Konsistenzprüfung für „${selectedGoal.topic}“ (ID: ${selectedGoal.existingEntryId || 'N/A'}, Dringlichkeit: ${selectedGoal.urgencyScore}/100).`;
    } else {
      justificationDe = `Priorität 1: Praktische Überprüfung für „${selectedGoal.topic}“ (ID: ${selectedGoal.existingEntryId || 'N/A'}, Dringlichkeit: ${selectedGoal.urgencyScore}/100).`;
    }
  }

  return {
    timestamp: new Date().toISOString(),
    hasSufficientData,
    statusReasonDe,
    totalEntriesAnalyzed: totalEntries,
    totalMistakesFound,
    totalDueReviewsFound,
    topGaps,
    selectedGoal,
    justificationDe,
    domainDistribution,
  };
}
