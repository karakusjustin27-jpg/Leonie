import {
  CORE_SCIENCE_DOMAINS,
  RELATION_LABELS_DE,
  SCIENTIFIC_TIER_LABELS_DE,
  type KnowledgeDomain,
  type KnowledgeEntry,
  type LearningGoal,
  type ScientificEpistemicTier,
  type ScientificEvidenceRef,
} from '../../types/brain';
import { createBrainId, findRelevantKnowledge } from './knowledgeStore';
import {
  findCrossDomainPath,
  getEntryRelations,
  type CrossDomainPath,
} from './knowledgeGraph';
import { analyzeProblemLocally, detectDomains } from './reasoningEngine';
import { analyzeKnowledgeGaps, type IdentifiedKnowledgeGap } from './autonomousGapDetector';
import { createLearningGoal } from './goalPlanner';
import { advanceCompetenceOnEvent, ensureCompetenceRecord } from './competenceEngine';
import type { BrainMetaState } from './learningEngine';

export interface CrossDomainSynthesisItem {
  fromDomain: KnowledgeDomain;
  toDomain: KnowledgeDomain;
  path: CrossDomainPath;
  causalExplanationDe: string;
  evidenceIds: string[];
  verifiedCount: number;
}

export interface ScientificAuditResult {
  verdict: 'consistent' | 'needs-evidence' | 'contradicted';
  contradictions: string[];
  missingEvidence: string[];
  supportingEntries: Array<{
    id: string;
    title: string;
    domain: KnowledgeDomain;
    source: string;
    tier: ScientificEpistemicTier;
  }>;
}

export interface DerivedResearchQuestion {
  id: string;
  question: string;
  domain: KnowledgeDomain;
  relatedDomains: KnowledgeDomain[];
  derivedFromGapId: string;
  rationaleDe: string;
  urgencyScore: number;
  goalProposal: LearningGoal;
}

/**
 * Classifies a knowledge entry into the 4 epistemic tiers of Leonie 4.2.
 */
export function classifyScientificTier(entry: KnowledgeEntry): ScientificEpistemicTier {
  if (entry.scientificMeta?.epistemicTier) {
    return entry.scientificMeta.epistemicTier;
  }
  const hasRealSource = Boolean(entry.source && entry.source.trim() && entry.source.trim() !== 'unbekannt');
  if (entry.category === 'fact' && entry.status === 'verified' && hasRealSource) {
    return 'verified-fact';
  }
  if (entry.category === 'open-question') {
    return 'open-research-question';
  }
  if (entry.category === 'hypothesis') {
    return 'hypothesis';
  }
  return 'supported-theory';
}

/**
 * Discovers real cross-domain causal chains across the 7 core science domains
 * using existing KnowledgeGraph relations without fabricating links.
 */
export function discoverCrossDomainSynthesis(
  knowledge: KnowledgeEntry[],
  focusDomains?: KnowledgeDomain[]
): CrossDomainSynthesisItem[] {
  const byId = new Map(knowledge.map((e) => [e.id, e]));
  const domains =
    focusDomains && focusDomains.length >= 2
      ? focusDomains.filter((d) => CORE_SCIENCE_DOMAINS.includes(d))
      : CORE_SCIENCE_DOMAINS;

  const seenPairs = new Set<string>();
  const results: CrossDomainSynthesisItem[] = [];

  for (let i = 0; i < domains.length; i++) {
    for (let j = i + 1; j < domains.length; j++) {
      const a = domains[i];
      const b = domains[j];
      const key = [a, b].sort().join('::');
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);

      const path = findCrossDomainPath(knowledge, a, b);
      if (!path || path.steps.length < 2) continue;

      const evidenceIds = path.steps.map((s) => s.entryId);
      const verifiedCount = evidenceIds.filter((id) => byId.get(id)?.status === 'verified').length;

      const mechanismParts: string[] = [];
      for (let k = 0; k < path.steps.length - 1; k++) {
        const cur = path.steps[k];
        const nxt = path.steps[k + 1];
        const curEntry = byId.get(cur.entryId);
        const rel = curEntry
          ? getEntryRelations(curEntry, knowledge).find((r) => r.toId === nxt.entryId)
          : undefined;
        const verb = nxt.viaRelation ? RELATION_LABELS_DE[nxt.viaRelation] : 'verknüpft mit';
        mechanismParts.push(
          `${cur.title} (${cur.domain}) ${verb} ${nxt.title} (${nxt.domain})${rel?.note ? `: ${rel.note}` : ''}`
        );
      }

      results.push({
        fromDomain: a,
        toDomain: b,
        path,
        causalExplanationDe: mechanismParts.join(' → '),
        evidenceIds,
        verifiedCount,
      });
    }
  }

  return results.sort((x, y) => y.verifiedCount - x.verifiedCount).slice(0, 8);
}

/**
 * Builds a causal "Why & How" explanation strictly grounded in stored KnowledgeEntries and graph relations.
 */
export function buildCausalExplanation(
  topicQuery: string,
  knowledge: KnowledgeEntry[]
): {
  found: boolean;
  explanationDe: string;
  evidenceIds: string[];
  tiersUsed: ScientificEpistemicTier[];
} {
  const relevant = findRelevantKnowledge(topicQuery, knowledge, 4);
  if (relevant.length === 0) {
    return {
      found: false,
      explanationDe: 'Kein passender Eintrag im lokalen Wissensspeicher vorhanden, um den Wirkmechanismus belegt zu erklären.',
      evidenceIds: [],
      tiersUsed: [],
    };
  }

  const lines: string[] = [];
  const tiers: ScientificEpistemicTier[] = [];
  const evidenceIds: string[] = [];

  for (const entry of relevant) {
    const tier = classifyScientificTier(entry);
    tiers.push(tier);
    evidenceIds.push(entry.id);
    const rels = getEntryRelations(entry, knowledge).filter(
      (r) => r.type === 'explains' || r.type === 'depends-on' || r.type === 'applied-in'
    );
    const mechanism = entry.scientificMeta?.causalMechanismDe || entry.content;
    const relNote = rels.length > 0 ? ` | Vernetzung: ${rels[0].labelDe} „${rels[0].targetTitle}“ (${rels[0].targetDomain})` : '';
    lines.push(
      `[${SCIENTIFIC_TIER_LABELS_DE[tier]} | ID: ${entry.id} | Quelle: ${entry.source || 'keine'}]: ${entry.title} — ${mechanism}${relNote}`
    );
  }

  return {
    found: true,
    explanationDe: lines.join('\n'),
    evidenceIds,
    tiersUsed: Array.from(new Set(tiers)),
  };
}

/**
 * Formulates a testable, falsifiable scientific hypothesis strictly grounded in existing entries.
 * Never fabricates external sources.
 */
export function formulateHypothesisFromContext(params: {
  title: string;
  claimDe: string;
  domain: KnowledgeDomain;
  falsificationCriteria: string;
  supportingEntryIds: string[];
  knowledge: KnowledgeEntry[];
  derivedFromGapId?: string;
}): KnowledgeEntry {
  const now = new Date().toISOString();
  const byId = new Map(params.knowledge.map((e) => [e.id, e]));

  const evidenceSources: ScientificEvidenceRef[] = params.supportingEntryIds
    .map((id) => byId.get(id))
    .filter((e): e is KnowledgeEntry => Boolean(e))
    .map((e) => ({
      entryId: e.id,
      title: `${e.title} (${e.source || 'Lokal'})`,
      url: e.sourceUrl,
      verified: e.status === 'verified',
    }));

  return {
    id: createBrainId('hyp'),
    domain: params.domain,
    title: params.title.trim().slice(0, 120),
    content: params.claimDe.trim().slice(0, 900),
    category: 'hypothesis',
    confidence: evidenceSources.some((s) => s.verified) ? 55 : 40,
    status: 'provisional',
    source:
      evidenceSources.length > 0
        ? `Abgeleitet aus: ${evidenceSources.map((s) => s.entryId).join(', ')}`
        : 'Eigenständige Hypothese (noch ungeprüft)',
    relatedIds: evidenceSources.map((s) => s.entryId).filter((x): x is string => Boolean(x)),
    origin: 'learned',
    createdAt: now,
    updatedAt: now,
    lastReviewedAt: now,
    competence: {
      level: 'learned',
      explainedAt: now,
      appliedTasks: [],
      verifiedQuizzes: [],
      transferEvaluations: [],
      lastReviewedAt: now,
      reviewCount: 0,
      decayScore: 0.0,
      confidenceGrade: 45,
      mistakesLogged: [],
    },
    scientificMeta: {
      epistemicTier: 'hypothesis',
      causalMechanismDe: params.claimDe.trim().slice(0, 500),
      falsificationCriteria: params.falsificationCriteria.trim().slice(0, 320),
      derivedFromGapId: params.derivedFromGapId,
      hypothesisTestStatus: 'untested',
      evidenceSources,
    },
  };
}

function isRefutedEntry(entry: KnowledgeEntry): boolean {
  return entry.category === 'refuted' || entry.status === 'refuted';
}

/**
 * Audits a scientific claim or hypothesis against stored KnowledgeEntries,
 * graph contradiction edges, logged mistakes, and missing sources.
 */
export function auditScientificContradictionsAndEvidence(
  claimText: string,
  knowledge: KnowledgeEntry[]
): ScientificAuditResult {
  const trace = analyzeProblemLocally(claimText, knowledge);
  const contradictions: string[] = [...trace.contradictions];
  const missingEvidence: string[] = [];

  // Check explicit graph contradiction edges affecting relevant entries without
  // treating already-refuted seed theories as contradictions against valid principles.
  const byId = new Map(knowledge.map((e) => [e.id, e]));
  const relevantIds = new Set(trace.relevantKnowledge.map((e) => e.id));
  const seenPairs = new Set<string>();

  for (const entry of knowledge) {
    const rels = Array.isArray(entry.relations) ? entry.relations : [];
    for (const rel of rels) {
      if (rel.type !== 'contradicts') continue;
      const fromEntry = byId.get(rel.fromId) ?? entry;
      const toEntry = byId.get(rel.toId);
      if (!toEntry || fromEntry.id === toEntry.id) continue;

      const pairKey = [fromEntry.id, toEntry.id].sort().join('::');
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const fromRelevant = relevantIds.has(fromEntry.id);
      const toRelevant = relevantIds.has(toEntry.id);
      if (!fromRelevant && !toRelevant) continue;

      const fromRefuted = isRefutedEntry(fromEntry);
      const toRefuted = isRefutedEntry(toEntry);

      if (!fromRefuted && !toRefuted) {
        // Genuine active contradiction between two non-refuted statements/principles
        const msg = `Graph-Widerspruch (${fromEntry.title} ↔ ${toEntry.title}): ${rel.note || 'Explizit als Widerspruch im Wissensgraph markiert.'}`;
        if (!contradictions.includes(msg)) {
          contradictions.push(msg);
        }
        continue;
      }

      if (fromRefuted !== toRefuted) {
        // Edge documents that a valid principle refutes a scientifically refuted theory.
        // Only treat as contradicted if the claim exclusively matched the refuted entry
        // and no contradiction was already recorded by analyzeProblemLocally.
        const refutedEntry = fromRefuted ? fromEntry : toEntry;
        const validEntry = fromRefuted ? toEntry : fromEntry;
        if (
          relevantIds.has(refutedEntry.id) &&
          !relevantIds.has(validEntry.id) &&
          contradictions.length === 0
        ) {
          const msg = `Widerlegte Theorie (${refutedEntry.title} ↔ ${validEntry.title}): ${rel.note || 'Im Wissensgraph durch ein Gegenprinzip widerlegt.'}`;
          contradictions.push(msg);
        }
      }
    }
  }

  // Check missing evidence / unresolved mistake logs on supporting entries
  const supportingEntries = trace.relevantKnowledge.map((e) => {
    const tier = classifyScientificTier(e);
    const hasSource = Boolean(e.source && e.source.trim() && e.source.trim() !== 'unbekannt');
    if (!hasSource && e.category !== 'refuted') {
      missingEvidence.push(`Eintrag „${e.title}“ (ID: ${e.id}) besitzt keinen belastbaren Quellennachweis.`);
    }
    const comp = ensureCompetenceRecord(e);
    if (comp.mistakesLogged.length > 0 && relevantIds.has(e.id)) {
      missingEvidence.push(
        `Für „${e.title}“ (ID: ${e.id}) liegt ein früherer Korrekturhinweis vor: „${comp.mistakesLogged[0].mistake}“.`
      );
    }
    return {
      id: e.id,
      title: e.title,
      domain: e.domain,
      source: e.source || 'ohne Quelle',
      tier,
    };
  });

  if (supportingEntries.length === 0) {
    missingEvidence.push('Keine passenden belegten Referenz-Einträge im lokalen Wissensspeicher gefunden.');
  }

  const verdict: ScientificAuditResult['verdict'] =
    contradictions.length > 0
      ? 'contradicted'
      : missingEvidence.length > 0 || supportingEntries.every((s) => s.tier !== 'verified-fact')
        ? 'needs-evidence'
        : 'consistent';

  return {
    verdict,
    contradictions,
    missingEvidence,
    supportingEntries,
  };
}

/**
 * Verifies a hypothesis entry locally against KnowledgeGraph & CompetenceEngine.
 * Updates hypothesisTestStatus and logs mistakes if contradicted.
 */
export function verifyHypothesisLocally(
  hypothesisEntry: KnowledgeEntry,
  knowledge: KnowledgeEntry[]
): { updatedHypothesis: KnowledgeEntry; audit: ScientificAuditResult } {
  const others = knowledge.filter((e) => e.id !== hypothesisEntry.id);
  const audit = auditScientificContradictionsAndEvidence(
    `${hypothesisEntry.title}. ${hypothesisEntry.content}`,
    others
  );

  const now = new Date().toISOString();
  const prevMeta = hypothesisEntry.scientificMeta ?? {
    epistemicTier: 'hypothesis' as const,
    evidenceSources: [],
  };

  let nextEntry: KnowledgeEntry = {
    ...hypothesisEntry,
    updatedAt: now,
    scientificMeta: {
      ...prevMeta,
      hypothesisTestStatus:
        audit.verdict === 'contradicted'
          ? 'contradicted'
          : audit.verdict === 'consistent'
            ? 'supported'
            : 'untested',
      evidenceSources:
        audit.supportingEntries.length > 0
          ? audit.supportingEntries.map((s) => ({
              entryId: s.id,
              title: `${s.title} (${s.source})`,
              verified: s.tier === 'verified-fact',
            }))
          : prevMeta.evidenceSources,
    },
  };

  if (audit.verdict === 'contradicted') {
    nextEntry = advanceCompetenceOnEvent(nextEntry, 'mistake', {
      mistake: audit.contradictions[0] || 'Widerspruch zu gesicherten Erkenntnissen',
      correction: 'Hypothese anhand der widersprechenden Belege anpassen oder verwerfen.',
    });
    nextEntry = {
      ...nextEntry,
      status: 'needs-review',
      confidence: Math.min(nextEntry.confidence, 30),
    };
  } else if (audit.verdict === 'consistent') {
    // LEONIE 4.3.2 (Phase 2.0): Local graph consistency is NOT a graded comprehension exam.
    // Do NOT fabricate a score (previously hardcoded 80) or artificially boost confidence.
    nextEntry = {
      ...nextEntry,
      scientificMeta: {
        ...nextEntry.scientificMeta!,
        hypothesisTestStatus: 'supported',
      },
    };
  }

  return { updatedHypothesis: nextEntry, audit };
}

import { evaluateResearchDuplication } from './pseDeduplicationEngine';
import { loadResearchCases } from './pseStore';

/**
 * Derives concrete, non-duplicate scientific research questions & LearningGoals
 * strictly from real detected knowledge gaps (4.1) and missing cross-domain links.
 */
export function deriveResearchQuestionsFromGaps(
  knowledge: KnowledgeEntry[],
  brainMeta?: Partial<BrainMetaState>
): DerivedResearchQuestion[] {
  const report = analyzeKnowledgeGaps(knowledge, brainMeta);
  if (!report.hasSufficientData || report.topGaps.length === 0) {
    return [];
  }

  const existingCases = loadResearchCases();
  const existingGoals = brainMeta?.goals ?? [];

  const questions: DerivedResearchQuestion[] = [];
  for (const gap of report.topGaps) {
    const synthesis = discoverCrossDomainSynthesis(knowledge, [gap.domain, 'Physik', 'Mathematik', 'Informatik']);
    const relatedDomains = Array.from(
      new Set(
        synthesis
          .filter((s) => s.fromDomain === gap.domain || s.toDomain === gap.domain)
          .flatMap((s) => [s.fromDomain, s.toDomain])
          .filter((d) => d !== gap.domain)
      )
    ).slice(0, 2);

    const questionText = buildResearchQuestionText(gap, relatedDomains);

    const dupCheck = evaluateResearchDuplication(
      { question: questionText, domain: gap.domain, derivedFromGapId: gap.existingEntryId || gap.id },
      { existingCases, existingGoals, existingKnowledge: knowledge }
    );

    if (dupCheck.verdict === 'exact-match') {
      continue;
    }

    const goal = createLearningGoal({
      title: questionText.slice(0, 120),
      domain: gap.domain,
      relatedDomains,
      rationale: `${gap.reasonDe} (${gap.formulaBreakdownDe})`,
      importanceScore: Math.min(100, Math.max(50, gap.urgencyScore)),
      urgencyScore: gap.urgencyScore,
      estimatedApiCalls: 2,
      targetMastery: 75,
    });

    questions.push({
      id: createBrainId('rq'),
      question: questionText,
      domain: gap.domain,
      relatedDomains,
      derivedFromGapId: gap.existingEntryId || gap.id,
      rationaleDe: gap.reasonDe,
      urgencyScore: gap.urgencyScore,
      goalProposal: goal,
    });
  }

  return questions;
}

function buildResearchQuestionText(
  gap: IdentifiedKnowledgeGap,
  relatedDomains: KnowledgeDomain[]
): string {
  const bridgeHint = relatedDomains.length > 0 ? ` im Zusammenhang mit ${relatedDomains[0]}` : '';
  if (gap.category === 'mistake') {
    return `Warum traten bei „${gap.topic}“ Fehler auf und wie lässt sich der Mechanismus${bridgeHint} widerspruchsfrei herleiten?`;
  }
  if (gap.category === 'decay') {
    return `Lässt sich das Prinzip „${gap.topic}“ auf ein neues Anwendungsproblem${bridgeHint} fehlerfrei übertragen?`;
  }
  return `Welche kausalen Zusammenhänge verbinden „${gap.topic}“${bridgeHint} mit belegten Naturgesetzen?`;
}

/**
 * Checks whether a candidate transfer prompt is genuinely novel (not identical or near-duplicate
 * to previously solved tasks/quizzes/verifications for the entry).
 */
export function isNovelTransferPrompt(
  candidatePrompt: string,
  previousPrompts: string[]
): boolean {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-zäöüß0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4);

  const candTokens = new Set(normalize(candidatePrompt));
  if (candTokens.size === 0) return false;

  for (const prev of previousPrompts) {
    const prevTokens = new Set(normalize(prev));
    if (prevTokens.size === 0) continue;
    let overlap = 0;
    for (const tok of candTokens) {
      if (prevTokens.has(tok)) overlap++;
    }
    const jaccard = overlap / Math.max(1, candTokens.size + prevTokens.size - overlap);
    if (jaccard >= 0.55) {
      return false;
    }
  }
  return true;
}

/**
 * Formats cross-domain causal synthesis, epistemic status, and contradiction checks
 * for injection into the chat prompt context without touching Leonie's personality.
 */
export function formatScientificContextForPrompt(
  query: string,
  knowledge: KnowledgeEntry[]
): string {
  const domains = detectDomains(query);
  const synthesis = domains.length >= 1 ? discoverCrossDomainSynthesis(knowledge, domains.length >= 2 ? domains : undefined) : [];
  const audit = auditScientificContradictionsAndEvidence(query, knowledge);

  const lines: string[] = [];

  if (synthesis.length > 0) {
    lines.push('WISSENSCHAFTLICHE QUERVERBINDUNGEN (Kausalketten aus Wissensgraph):');
    for (const s of synthesis.slice(0, 2)) {
      lines.push(`- [${s.fromDomain} ↔ ${s.toDomain}]: ${s.causalExplanationDe}`);
    }
  }

  if (audit.supportingEntries.length > 0) {
    lines.push('EPISTEMISCHER STATUS DER BETEILIGTEN EINTRÄGE:');
    for (const e of audit.supportingEntries.slice(0, 4)) {
      lines.push(
        `- ID ${e.id} | ${e.title}: ${SCIENTIFIC_TIER_LABELS_DE[e.tier]} (Quelle: ${e.source})`
      );
    }
  }

  if (audit.contradictions.length > 0) {
    lines.push('ERKANNTE WISSENSCHAFTLICHE WIDERSPRÜCHE:');
    for (const c of audit.contradictions.slice(0, 3)) {
      lines.push(`- ${c}`);
    }
  }

  if (audit.missingEvidence.length > 0 && audit.supportingEntries.length > 0) {
    lines.push('BELEG-HINWEISE:');
    for (const m of audit.missingEvidence.slice(0, 2)) {
      lines.push(`- ${m}`);
    }
  }

  if (lines.length === 0) return '';

  lines.push(
    'WISSENSCHAFTLICHE REGEL: Erkläre nicht nur Fakten, sondern das Warum & Wie. Trenne gesicherte Erkenntnisse, Theorien, Hypothesen und offene Forschungsfragen sauber. Erfinde niemals Quellen oder Belege.'
  );

  return lines.join('\n').slice(0, 1200);
}
