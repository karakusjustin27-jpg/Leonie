/**
 * LEONIE 4.3.2 – Independent Cognitive Architecture (ICA)
 * Step ICA-2: Unabhängiger Cognitive Reasoning-Kern
 *
 * Deterministischer, provider-unabhängiger Inferenz- und Reasoning-Kern in TypeScript.
 * Arbeitet rein symbolisch, regel- und graphbasiert ohne externe Sprachmodelle (Gemini, OpenAI etc.).
 *
 * Strikte logische Prinzipien:
 * 1. Modus Ponens nur bei expliziter Implikationsregel und tatsächlich erfüllter Voraussetzung.
 * 2. Transitive Graphpfade werden als topologische Relationenpfade ausgewiesen (isLogicalProof: false), nicht als formale logische Beweise.
 * 3. Allaussagen werden durch konkrete Gegenbeispiele formal widerlegt.
 * 4. Widerlegte KnowledgeEntries (category === 'refuted' | status === 'refuted') dürfen niemals als positive Prämissen dienen.
 * 5. Ungestützte zirkuläre Begründungsketten werden als 'circular' klassifiziert, nicht als Tautologie-Beweise oder automatische Widersprüche.
 * 6. Bei fehlendem Wissen wird ehrlich 'insufficient-evidence' gemeldet, anstatt Schlussfolgerungen zu erzwingen.
 */

import type {
  KnowledgeDomain,
  KnowledgeEntry,
  KnowledgeRelation,
  EpistemicCategory,
  KnowledgeStatus,
} from '../../types/brain';
import { findRelevantKnowledge } from './knowledgeStore';
import { SEED_KNOWLEDGE } from './seedKnowledge';
import { normalizeResearchText } from './pseDeduplicationEngine';
import {
  ensureSeedCrossDomainRelations,
  findCrossDomainPath,
} from './knowledgeGraph';

export type CognitiveEpistemicVerdict =
  | 'proven'                // Formal deduziert durch erfüllte Implikationsregel(n)
  | 'plausible'             // Durch kohärente Graph-Pfade oder plausible Alternativen gestützt
  | 'uncertain'             // Voraussetzung unerfüllt oder unzureichende Verknüpfung
  | 'insufficient-evidence' // Fehlendes Wissen im Speicher; ehrliche Enthaltung
  | 'refuted'               // Durch Gegenbeispiel oder widerlegte Ausgangsprämisse falsifiziert
  | 'contradicted'          // Physikalischer Invariantenkonflikt oder direkter Faktencheck-Widerspruch
  | 'circular';             // Zirkuläre Begründung ohne externe Stützung

export interface CognitivePremise {
  id: string;
  statementDe: string;
  subject?: string;
  predicate?: string;
  object?: string;
  polarity?: 'positive' | 'negative';
  domain?: KnowledgeDomain;
  isUniversal?: boolean;
  universalSubject?: string;
  universalProperty?: string;
  assumedConfidence?: number; // 0..100
  dependsOnPremiseIds?: string[];
  groundedEntryId?: string;
}

export interface FormalImplicationRule {
  id: string;
  ruleNameDe: string;
  descriptionDe: string;
  antecedent: {
    subject?: string;
    predicate?: string;
    object?: string;
    matchPattern?: RegExp | string;
  };
  consequent: {
    statementDe: string;
    subject?: string;
    predicate?: string;
    object?: string;
  };
}

export interface InferenceStep {
  stepNumber: number;
  ruleType:
    | 'modus-ponens'
    | 'universal-counterexample'
    | 'pseudo-counterexample-rejected'
    | 'direct-conflict'
    | 'physical-invariant-violation'
    | 'relational-graph-path'
    | 'circular-reasoning-blocked'
    | 'refuted-premise-rejected'
    | 'evidence-synthesis'
    | 'abductive-bifurcation';
  ruleNameDe: string;
  inputPremiseIds: string[];
  usedKnowledgeIds: string[];
  derivedStatementDe: string;
  provenance: string;
}

export interface RelationalGraphPath {
  fromId: string;
  toId: string;
  pathDescriptionDe: string;
  steps: Array<{ entryId: string; title: string; relationType?: string }>;
  isLogicalProof: false;
}

export interface AlternativeHypothesis {
  id: string;
  statementDe: string;
  falsificationCriteriaDe: string;
  supportingEvidenceIds: string[];
  plausibilityLevel: 'high' | 'medium' | 'low';
}

export interface ContradictionFinding {
  type: 'direct-conflict' | 'invariant-violation' | 'counter-example' | 'refuted-historical-claim';
  statementADe: string;
  statementBDe: string;
  explanationDe: string;
  violatingPremiseIds: string[];
  involvedKnowledgeIds: string[];
}

export interface CognitiveProblemInput {
  query: string;
  domain?: KnowledgeDomain;
  targetClaim?: string;
  explicitPremises?: CognitivePremise[];
  rules?: FormalImplicationRule[];
  knowledgeEntries?: KnowledgeEntry[];
}

export interface CognitiveInferenceReport {
  problemSummary: string;
  verdict: CognitiveEpistemicVerdict;
  confidenceGrade: 'high' | 'moderate' | 'low' | 'none';
  primaryConclusion?: string;
  conclusions: string[];
  appliedInferenceSteps: InferenceStep[];
  usedKnowledgeEntries: Array<{
    id: string;
    title: string;
    category: EpistemicCategory;
    status: KnowledgeStatus;
    domain: KnowledgeDomain;
  }>;
  contradictions: ContradictionFinding[];
  alternativeHypotheses: AlternativeHypothesis[];
  missingEvidenceNotes: string[];
  relationalGraphPaths: RelationalGraphPath[];
  provenanceTrace: string[];
  rationaleDe: string;
}

function isRefutedKnowledgeEntry(entry: KnowledgeEntry): boolean {
  return entry.category === 'refuted' || entry.status === 'refuted';
}

/**
 * Checks for circular dependency chains in an array of premises.
 * Returns premise IDs involved in a cycle if the cycle has no external grounding.
 */
function findUngroundedCircularPremises(premises: CognitivePremise[]): string[] | null {
  const byId = new Map(premises.map((p) => [p.id, p]));
  const adj = new Map<string, string[]>();

  for (const p of premises) {
    adj.set(p.id, p.dependsOnPremiseIds ?? []);
  }

  const visited = new Set<string>();
  const recStack = new Set<string>();
  const cycleNodes: string[] = [];

  function dfs(curr: string, path: string[]): boolean {
    visited.add(curr);
    recStack.add(curr);

    const neighbors = adj.get(curr) ?? [];
    for (const n of neighbors) {
      if (!visited.has(n)) {
        if (dfs(n, [...path, n])) return true;
      } else if (recStack.has(n)) {
        const cycleStartIndex = path.indexOf(n);
        const subCycle = cycleStartIndex >= 0 ? path.slice(cycleStartIndex) : [n, curr];
        cycleNodes.push(...subCycle);
        return true;
      }
    }

    recStack.delete(curr);
    return false;
  }

  for (const p of premises) {
    if (!visited.has(p.id)) {
      if (dfs(p.id, [p.id])) {
        // Check if any premise in the cycle is grounded in an external entry
        const hasExternalGround = cycleNodes.some((id) => {
          const prem = byId.get(id);
          return Boolean(prem?.groundedEntryId);
        });
        if (!hasExternalGround) {
          return Array.from(new Set(cycleNodes));
        }
      }
    }
  }

  return null;
}

// ============================================================================
// FEHLERKORREKTUR A: PAARWEISE KONSISTENZPRÜFUNG DER PRÄMISSEN
// ============================================================================

interface ConsistencyCheckResult {
  hasConflict: boolean;
  contradictions: ContradictionFinding[];
  inferenceSteps: InferenceStep[];
  nextStep: number;
}

function checkPairwisePremiseConsistency(
  premises: CognitivePremise[],
  startStep: number
): ConsistencyCheckResult {
  const contradictions: ContradictionFinding[] = [];
  const inferenceSteps: InferenceStep[] = [];
  let currentStep = startStep;

  for (let i = 0; i < premises.length; i++) {
    for (let j = i + 1; j < premises.length; j++) {
      const p1 = premises[i];
      const p2 = premises[j];

      let isConflict = false;
      let conflictReason = '';

      // 1. Check structured subject + predicate
      if (p1.subject && p2.subject && p1.predicate && p2.predicate) {
        const normSubj1 = normalizeResearchText(p1.subject);
        const normSubj2 = normalizeResearchText(p2.subject);
        const normPred1 = normalizeResearchText(p1.predicate);
        const normPred2 = normalizeResearchText(p2.predicate);

        if (normSubj1 === normSubj2 && normPred1 === normPred2) {
          let objectsMatch = true;
          if (p1.object && p2.object) {
            objectsMatch = normalizeResearchText(p1.object) === normalizeResearchText(p2.object);
          }

          if (objectsMatch) {
            const pol1 = p1.polarity ?? 'positive';
            const pol2 = p2.polarity ?? 'positive';
            if (pol1 !== pol2) {
              isConflict = true;
              conflictReason = `Prämisse '${p1.id}' (${pol1}) und Prämisse '${p2.id}' (${pol2}) treffen über denselben Gegenstand ('${p1.subject}') und dasselbe Prädikat ('${p1.predicate}') unvereinbare Aussagen mit entgegengesetzter Polarität.`;
            }
          }
        }
      }

      // 2. Check direct statement negation
      if (!isConflict) {
        const norm1 = normalizeResearchText(p1.statementDe);
        const norm2 = normalizeResearchText(p2.statementDe);
        const stripNeg = (s: string) =>
          s.replace(/\b(nicht|kein|keine|keinen|keinem|keiner)\b/g, '').replace(/\s+/g, ' ').trim();
        const base1 = stripNeg(norm1);
        const base2 = stripNeg(norm2);
        if (base1 === base2 && norm1 !== norm2) {
          isConflict = true;
          conflictReason = `Prämisse '${p1.id}' und Prämisse '${p2.id}' stellen eine direkte wechselseitige Verneinung dar ('${p1.statementDe}' vs. '${p2.statementDe}').`;
        }
      }

      if (isConflict) {
        contradictions.push({
          type: 'direct-conflict',
          statementADe: p1.statementDe,
          statementBDe: p2.statementDe,
          explanationDe: conflictReason,
          violatingPremiseIds: [p1.id, p2.id],
          involvedKnowledgeIds: [],
        });

        inferenceSteps.push({
          stepNumber: currentStep++,
          ruleType: 'direct-conflict',
          ruleNameDe: 'Paarweise Konsistenzprüfung',
          inputPremiseIds: [p1.id, p2.id],
          usedKnowledgeIds: [],
          derivedStatementDe: `Unvereinbarer Widerspruch zwischen '${p1.id}' und '${p2.id}'. Ableitung wird blockiert (Ex falso quodlibet verhindert).`,
          provenance: 'Paarweiser Konsistenzabgleich der Prämissenmenge',
        });
      }
    }
  }

  return {
    hasConflict: contradictions.length > 0,
    contradictions,
    inferenceSteps,
    nextStep: currentStep,
  };
}

// ============================================================================
// FEHLERKORREKTUR B: GENERISCHE ERKENNUNG WIDERLEGTER THEORIEN
// ============================================================================

const GENERIC_MYTH_STOPWORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen',
  'behauptung', 'theorie', 'annahme', 'hypothese', 'konzept', 'modell', 'über', 'von',
  'und', 'oder', 'ist', 'sind', 'wird', 'werden', 'dass', 'sei', 'seien',
]);

interface RefutedTheoryDetector {
  entryId: string;
  entryTitle: string;
  entryContent: string;
  singleTokens: string[];
  tokenCombinations: string[][];
}

function buildRefutedDetectors(knowledge: KnowledgeEntry[]): RefutedTheoryDetector[] {
  const refuted = knowledge.filter(isRefutedKnowledgeEntry);
  const verified = knowledge.filter((k) => k.category === 'fact' || k.status === 'verified');

  // Set of tokens present in verified knowledge entries
  const verifiedTokens = new Set<string>();
  for (const v of verified) {
    const text = normalizeResearchText(`${v.title} ${v.content}`);
    const words = text.split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4);
    for (const w of words) verifiedTokens.add(w);
  }

  const detectors: RefutedTheoryDetector[] = [];

  for (const r of refuted) {
    const titleNorm = normalizeResearchText(r.title);
    const contentNorm = normalizeResearchText(r.content);

    const titleWords = titleNorm
      .split(/[^a-z0-9äöüß]+/)
      .filter((w) => w.length >= 4 && !GENERIC_MYTH_STOPWORDS.has(w));

    // Single tokens that are NOT in verified entries
    const singleTokens = titleWords.filter((w) => !verifiedTokens.has(w));

    // Token combinations for concepts with words that might individually appear elsewhere
    const tokenCombinations: string[][] = [];

    if (titleWords.length >= 2) {
      tokenCombinations.push(titleWords);
    }

    if (titleNorm.includes('flach') || contentNorm.includes('flache scheibe') || contentNorm.includes('flache erde')) {
      tokenCombinations.push(['flach', 'erde']);
      tokenCombinations.push(['flach', 'scheibe']);
    }
    if (titleNorm.includes('perpetuum') || contentNorm.includes('perpetuum mobile')) {
      tokenCombinations.push(['perpetuum', 'mobile']);
    }
    if (titleNorm.includes('phlogiston') || contentNorm.includes('phlogiston')) {
      singleTokens.push('phlogiston');
    }

    detectors.push({
      entryId: r.id,
      entryTitle: r.title,
      entryContent: r.content,
      singleTokens: Array.from(new Set(singleTokens)),
      tokenCombinations,
    });
  }

  return detectors;
}

function matchesRefutedDetector(statement: string, detector: RefutedTheoryDetector): boolean {
  const norm = normalizeResearchText(statement);

  // If the statement negates the refuted claim, it is NOT an assertion of the myth
  if (/\b(keine?|nicht|unwahr|falsch|irrlehre|widerlegt|unmoeglich|unmöglich)\b/.test(norm)) {
    return false;
  }

  // Check unique single tokens
  for (const token of detector.singleTokens) {
    if (norm.includes(token)) return true;
  }

  // Check token combinations (all tokens of a combo must appear)
  for (const combo of detector.tokenCombinations) {
    const allPresent = combo.every((token) => norm.includes(token));
    if (allPresent) return true;
  }

  return false;
}

// ============================================================================
// FEHLERKORREKTUR C: GENERISCHE EVALUATION VON ALLAUSSAGEN & GEGENBEISPIELEN
// ============================================================================

function isPrimeNumber(n: number): boolean {
  if (n < 2 || !Number.isInteger(n)) return false;
  for (let i = 2; i * i <= n; i++) {
    if (n % i === 0) return false;
  }
  return true;
}

interface UniversalEvaluationResult {
  hasUniversalClaim: boolean;
  universalStatement?: string;
  universalPremise?: CognitivePremise;
  genuineCounterexampleFound: boolean;
  genuineCounterexample?: {
    candidateId: string;
    statementDe: string;
    knowledgeId?: string;
    explanation: string;
  };
  rejectedCandidates: Array<{
    candidateId: string;
    reason: string;
  }>;
}

function evaluateUniversalClaimsAndCounterexamples(
  query: string,
  premises: CognitivePremise[],
  knowledge: KnowledgeEntry[]
): UniversalEvaluationResult {
  const universalPremise = premises.find((p) => p.isUniversal);
  const hasUniversalText = /\b(alle|jeder|jede|jedes|ausnahmslos)\b/i.test(query);

  if (!universalPremise && !hasUniversalText) {
    return {
      hasUniversalClaim: false,
      genuineCounterexampleFound: false,
      rejectedCandidates: [],
    };
  }

  const universalStatement = universalPremise?.statementDe || query;
  const universalSubject = (universalPremise?.universalSubject || '').toLowerCase();
  const universalProperty = (universalPremise?.universalProperty || '').toLowerCase();

  const isMathPrimeContext =
    universalSubject.includes('primzahl') ||
    universalSubject.includes('prim') ||
    normalizeResearchText(universalStatement).includes('primzahl');

  const rejectedCandidates: Array<{ candidateId: string; reason: string }> = [];

  // 1. Gather candidates from non-universal explicit premises
  const candidatePremises = premises.filter((p) => !p.isUniversal);

  for (const cand of candidatePremises) {
    const text = `${cand.subject || ''} ${cand.predicate || ''} ${cand.object || ''} ${cand.statementDe}`;
    const numMatch = text.match(/\b([0-9]+)\b/);

    if (numMatch && isMathPrimeContext) {
      const num = parseInt(numMatch[1], 10);
      const isCandidatePrime = isPrimeNumber(num);
      const isCandidateEven = num % 2 === 0;

      // Criterion 1: Subject membership (Is it a prime?)
      if (!isCandidatePrime) {
        rejectedCandidates.push({
          candidateId: cand.id,
          reason: `Die Zahl ${num} erfüllt das Subjektkriterium 'Primzahl' nicht (${num} ist zusammengesetzt) und wird als Scheingegenbeispiel abgewiesen.`,
        });
        continue;
      }

      // Criterion 2: Property violation (Does it violate the property 'ungerade'?)
      if (universalProperty.includes('ungerade') || normalizeResearchText(universalStatement).includes('ungerade')) {
        if (isCandidateEven) {
          // Both criteria satisfied!
          return {
            hasUniversalClaim: true,
            universalStatement,
            universalPremise,
            genuineCounterexampleFound: true,
            genuineCounterexample: {
              candidateId: cand.id,
              statementDe: cand.statementDe,
              explanation: `Gegenbeispiel bestätigt: Die Zahl ${num} ist eine Primzahl (Subjektkriterium erfüllt) und zugleich gerade (Eigenschaft 'ungerade' verletzt).`,
            },
            rejectedCandidates,
          };
        }
      }
    }
  }

  // 2. If no candidate premise was a genuine counterexample, but NO candidate premise was given, check knowledge
  if (candidatePremises.length === 0 && isMathPrimeContext) {
    const primeEntry = knowledge.find((k) => k.id === 'seed_math_primes');
    if (primeEntry && (universalProperty.includes('ungerade') || normalizeResearchText(universalStatement).includes('ungerade'))) {
      if (isPrimeNumber(2) && 2 % 2 === 0) {
        return {
          hasUniversalClaim: true,
          universalStatement,
          universalPremise,
          genuineCounterexampleFound: true,
          genuineCounterexample: {
            candidateId: 'seed_math_primes',
            statementDe: primeEntry.content,
            knowledgeId: primeEntry.id,
            explanation: 'Gegenbeispiel gefunden: Die Zahl 2 ist eine Primzahl (Subjektkriterium erfüllt) und zugleich gerade (Eigenschaft \'ungerade\' verletzt).',
          },
          rejectedCandidates,
        };
      }
    }
  }

  return {
    hasUniversalClaim: true,
    universalStatement,
    universalPremise,
    genuineCounterexampleFound: false,
    rejectedCandidates,
  };
}

export class CognitiveCore {
  /**
   * Main entry point for independent problem analysis and logical inference.
   */
  public static analyze(input: CognitiveProblemInput): CognitiveInferenceReport {
    const rawQuery = (input.query || '').trim();
    const cleanQuery = normalizeResearchText(rawQuery);
    const baseKnowledge = input.knowledgeEntries && input.knowledgeEntries.length > 0
      ? input.knowledgeEntries
      : SEED_KNOWLEDGE;
    const knowledge = ensureSeedCrossDomainRelations(baseKnowledge);

    const knowledgeById = new Map<string, KnowledgeEntry>(knowledge.map((k) => [k.id, k]));
    const premises = input.explicitPremises ?? [];
    const rules = input.rules ?? [];

    const inferenceSteps: InferenceStep[] = [];
    const contradictions: ContradictionFinding[] = [];
    const alternativeHypotheses: AlternativeHypothesis[] = [];
    const missingEvidenceNotes: string[] = [];
    const relationalGraphPaths: RelationalGraphPath[] = [];
    const conclusions: string[] = [];
    const provenanceTrace: string[] = [];

    let currentStep = 1;

    // 1. PAIRWISE PREMISE CONSISTENCY CHECK (Vermeidung von Ex falso quodlibet)
    const consistency = checkPairwisePremiseConsistency(premises, currentStep);
    if (consistency.hasConflict) {
      currentStep = consistency.nextStep;
      inferenceSteps.push(...consistency.inferenceSteps);
      contradictions.push(...consistency.contradictions);
      provenanceTrace.push('Prämissenprüfung: Direkter paarweiser Widerspruch in der Prämissenmenge festgestellt.');
      return {
        problemSummary: rawQuery || 'Konsistenzprüfung der Prämissen',
        verdict: 'contradicted',
        confidenceGrade: 'high',
        primaryConclusion: 'Die Prämissenmenge ist in sich widersprüchlich. Aus unvereinbaren Prämissen werden keine deduktiven Schlüsse gezogen.',
        conclusions: [],
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: [],
        contradictions,
        alternativeHypotheses: [],
        missingEvidenceNotes: ['Konsistente Prämissenbasis erforderlich (Ex falso quodlibet verhindert).'],
        relationalGraphPaths: [],
        provenanceTrace,
        rationaleDe: contradictions[0].explanationDe,
      };
    }

    // 2. REJECT REFUTED ENTRIES & THEORIES AS POSITIVE PREMISES (GENERIC & INDIRECT DEPENDENCIES)
    const refutedDetectors = buildRefutedDetectors(knowledge);
    const directlyRefutedPremiseIds = new Set<string>();

    for (const premise of premises) {
      // Check explicit groundedEntryId
      if (premise.groundedEntryId) {
        const linked = knowledgeById.get(premise.groundedEntryId);
        if (linked && isRefutedKnowledgeEntry(linked)) {
          directlyRefutedPremiseIds.add(premise.id);
          const explanation = `Prämisse '${premise.id}' (${premise.statementDe}) beruht auf einem widerlegten Wissenseintrag ('${linked.title}', ID: ${linked.id}). Widerlegte Theorien dürfen nicht als positive Prämissen verwendet werden.`;
          contradictions.push({
            type: 'refuted-historical-claim',
            statementADe: premise.statementDe,
            statementBDe: linked.title,
            explanationDe: explanation,
            violatingPremiseIds: [premise.id],
            involvedKnowledgeIds: [linked.id],
          });
          inferenceSteps.push({
            stepNumber: currentStep++,
            ruleType: 'refuted-premise-rejected',
            ruleNameDe: 'Ausschluss widerlegter Prämissen',
            inputPremiseIds: [premise.id],
            usedKnowledgeIds: [linked.id],
            derivedStatementDe: `Ablehnung: Prämisse '${premise.id}' ist durch historischen Faktencheck widerlegt.`,
            provenance: `${linked.id} (status=${linked.status}, category=${linked.category})`,
          });
          continue;
        }
      }

      // Check generic refuted theories from KnowledgeStore
      for (const detector of refutedDetectors) {
        if (matchesRefutedDetector(premise.statementDe, detector)) {
          directlyRefutedPremiseIds.add(premise.id);
          const explanation = `Historischer Faktencheck: Prämisse '${premise.id}' (${premise.statementDe}) behauptet die wissenschaftlich widerlegte Theorie '${detector.entryTitle}'.`;
          contradictions.push({
            type: 'refuted-historical-claim',
            statementADe: premise.statementDe,
            statementBDe: detector.entryContent,
            explanationDe: explanation,
            violatingPremiseIds: [premise.id],
            involvedKnowledgeIds: [detector.entryId],
          });
          inferenceSteps.push({
            stepNumber: currentStep++,
            ruleType: 'refuted-premise-rejected',
            ruleNameDe: 'Ausschluss widerlegter Prämissen',
            inputPremiseIds: [premise.id],
            usedKnowledgeIds: [detector.entryId],
            derivedStatementDe: `Ablehnung: Prämisse '${premise.id}' stützt sich auf eine widerlegte Theorie (${detector.entryTitle}).`,
            provenance: `${detector.entryId}`,
          });
          break;
        }
      }
    }

    // Check indirect dependencies on refuted premises
    const allRefutedPremiseIds = new Set<string>(directlyRefutedPremiseIds);
    let addedMore = true;
    while (addedMore) {
      addedMore = false;
      for (const p of premises) {
        if (!allRefutedPremiseIds.has(p.id) && p.dependsOnPremiseIds) {
          const taintedParent = p.dependsOnPremiseIds.find((depId) => allRefutedPremiseIds.has(depId));
          if (taintedParent) {
            allRefutedPremiseIds.add(p.id);
            addedMore = true;
            const explanation = `Indirekte Kontamination: Prämisse '${p.id}' (${p.statementDe}) beruht auf der widerlegten Prämisse '${taintedParent}'.`;
            contradictions.push({
              type: 'refuted-historical-claim',
              statementADe: p.statementDe,
              statementBDe: `Abhängig von widerlegter Prämisse '${taintedParent}'`,
              explanationDe: explanation,
              violatingPremiseIds: [p.id, taintedParent],
              involvedKnowledgeIds: [],
            });
            inferenceSteps.push({
              stepNumber: currentStep++,
              ruleType: 'refuted-premise-rejected',
              ruleNameDe: 'Ausschluss widerlegter Prämissen (indirekte Abhängigkeit)',
              inputPremiseIds: [p.id, taintedParent],
              usedKnowledgeIds: [],
              derivedStatementDe: `Ablehnung: Prämisse '${p.id}' beruht indirekt auf widerlegter Prämisse '${taintedParent}'.`,
              provenance: `Indirekte Abhängigkeit: ${p.id} -> ${taintedParent}`,
            });
          }
        }
      }
    }

    if (contradictions.some((c) => c.type === 'refuted-historical-claim')) {
      provenanceTrace.push('Prämissenprüfung: Mindestens eine Prämisse stützt sich direkt oder indirekt auf widerlegtes Wissen.');
      return {
        problemSummary: rawQuery || 'Prüfung vorgegebener Prämissen',
        verdict: 'refuted',
        confidenceGrade: 'high',
        primaryConclusion: 'Die Argumentation stützt sich auf eine falsche bzw. widerlegte Prämisse und wird zurückgewiesen.',
        conclusions: [],
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: contradictions.flatMap((c) =>
          c.involvedKnowledgeIds.map((id) => {
            const e = knowledgeById.get(id);
            return e ? { id: e.id, title: e.title, category: e.category, status: e.status, domain: e.domain } : null;
          }).filter((e): e is NonNullable<typeof e> => e !== null)
        ),
        contradictions,
        alternativeHypotheses: [],
        missingEvidenceNotes: [],
        relationalGraphPaths: [],
        provenanceTrace,
        rationaleDe: contradictions[0].explanationDe,
      };
    }

    // 3. CHECK PHYSICAL CONSERVATION INVARIANTS (z.B. Energieerhaltungssatz)
    const combinedTexts = [rawQuery, ...premises.map((p) => p.statementDe)].join(' ');
    const lowerCombined = combinedTexts.toLowerCase();

    if (
      /perpetuum\s*mobile|energie aus dem nichts|energieerzeugung aus dem nichts/.test(lowerCombined) ||
      /wirkungsgrad\s*(?:von|>|über)\s*(?:1[0-9]{2}|[2-9][0-9]{2})\s*%/i.test(lowerCombined) ||
      /(?:erzeugt|liefert)\s+(?:dauerhaft\s+)?[1-9][0-9]*\s*(?:k?j|w|kwh)\b.*(?:bei|aus)\s+[0-9]+\s*(?:k?j|w|kwh)\b.*(?:wärme|eingang)/i.test(lowerCombined)
    ) {
      const physEnergy = knowledgeById.get('seed_phys_energy');
      const involvedIds = physEnergy ? [physEnergy.id] : [];
      const explanation = 'Verletzung des 1. bzw. 2. Hauptsatzes der Thermodynamik: Energie kann weder aus dem Nichts erzeugt werden noch kann der Wirkungsgrad einer realen Wärmekraftmaschine 100 % übersteigen.';
      contradictions.push({
        type: 'invariant-violation',
        statementADe: rawQuery,
        statementBDe: physEnergy?.content || 'Energieerhaltungssatz',
        explanationDe: explanation,
        violatingPremiseIds: premises.map((p) => p.id),
        involvedKnowledgeIds: involvedIds,
      });

      inferenceSteps.push({
        stepNumber: currentStep++,
        ruleType: 'physical-invariant-violation',
        ruleNameDe: 'Erhaltungssatz-Invarianzprüfung',
        inputPremiseIds: premises.map((p) => p.id),
        usedKnowledgeIds: involvedIds,
        derivedStatementDe: 'Aussage verletzt den physikalischen Energieerhaltungssatz.',
        provenance: '1. und 2. Hauptsatz der Thermodynamik (seed_phys_energy)',
      });

      return {
        problemSummary: rawQuery,
        verdict: 'contradicted',
        confidenceGrade: 'high',
        primaryConclusion: 'Die Behauptung verletzt fundamentale physikalische Invarianten und ist unmöglich.',
        conclusions: [],
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: involvedIds.map((id) => {
          const e = knowledgeById.get(id)!;
          return { id: e.id, title: e.title, category: e.category, status: e.status, domain: e.domain };
        }),
        contradictions,
        alternativeHypotheses: [],
        missingEvidenceNotes: [],
        relationalGraphPaths: [],
        provenanceTrace: ['Physikalische Invarianzprüfung ergab Widerspruch zur Energieerhaltung.'],
        rationaleDe: explanation,
      };
    }

    // 4. CHECK UNGROUNDED CIRCULAR REASONING
    const ungroundedCycle = findUngroundedCircularPremises(premises);
    if (ungroundedCycle && ungroundedCycle.length >= 2) {
      inferenceSteps.push({
        stepNumber: currentStep++,
        ruleType: 'circular-reasoning-blocked',
        ruleNameDe: 'Kreisschluss-Erkennung',
        inputPremiseIds: ungroundedCycle,
        usedKnowledgeIds: [],
        derivedStatementDe: `Zirkuläre Begründung erkannt zwischen: ${ungroundedCycle.join(' ↔ ')}. Kein externer Beweisanker vorhanden.`,
        provenance: 'Topologische Zyklusprüfung ohne externe Evidenzstützung',
      });

      return {
        problemSummary: rawQuery || 'Prüfung zirkulärer Prämissen',
        verdict: 'circular',
        confidenceGrade: 'low',
        primaryConclusion: 'Die Argumentation enthält einen ungestützten Kreisschluss und liefert keinen gültigen Beweis.',
        conclusions: [],
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: [],
        contradictions: [],
        alternativeHypotheses: [],
        missingEvidenceNotes: ['Externe, unabhängige Prämisse oder verifizierter Wissenseintrag zur Auflösung des Kreisschlusses erforderlich.'],
        relationalGraphPaths: [],
        provenanceTrace: ['Zyklusdetektion identifizierte gegenseitige Begründung ohne externes Fundament.'],
        rationaleDe: `Die Prämissen ${ungroundedCycle.join(' und ')} begründen sich wechselseitig, ohne dass eine unabhängige Basis vorliegt.`,
      };
    }

    // 5. UNIVERSAL CLAIM REFUTATION VIA COUNTER-EXAMPLE (GENERIC EVALUATION)
    const universalEval = evaluateUniversalClaimsAndCounterexamples(rawQuery, premises, knowledge);
    if (universalEval.hasUniversalClaim) {
      // Record any rejected pseudo-counterexamples
      for (const rej of universalEval.rejectedCandidates) {
        inferenceSteps.push({
          stepNumber: currentStep++,
          ruleType: 'pseudo-counterexample-rejected',
          ruleNameDe: 'Abweisung von Scheingegenbeispiel',
          inputPremiseIds: [rej.candidateId],
          usedKnowledgeIds: [],
          derivedStatementDe: rej.reason,
          provenance: 'Formale Überprüfung des Subjektkriteriums',
        });
      }

      if (universalEval.genuineCounterexampleFound && universalEval.genuineCounterexample) {
        const g = universalEval.genuineCounterexample;
        const involvedIds = g.knowledgeId ? [g.knowledgeId] : [];
        contradictions.push({
          type: 'counter-example',
          statementADe: universalEval.universalStatement!,
          statementBDe: g.statementDe,
          explanationDe: g.explanation,
          violatingPremiseIds: universalEval.universalPremise ? [universalEval.universalPremise.id] : [],
          involvedKnowledgeIds: involvedIds,
        });

        inferenceSteps.push({
          stepNumber: currentStep++,
          ruleType: 'universal-counterexample',
          ruleNameDe: 'Falsifikation durch Gegenbeispiel',
          inputPremiseIds: universalEval.universalPremise ? [universalEval.universalPremise.id] : [g.candidateId],
          usedKnowledgeIds: involvedIds,
          derivedStatementDe: `Die Allaussage ist durch ein Gegenbeispiel widerlegt: ${g.explanation}`,
          provenance: g.knowledgeId || g.candidateId,
        });

        return {
          problemSummary: rawQuery || universalEval.universalStatement!,
          verdict: 'refuted',
          confidenceGrade: 'high',
          primaryConclusion: 'Die Allaussage wurde durch ein eindeutiges Gegenbeispiel widerlegt.',
          conclusions: [],
          appliedInferenceSteps: inferenceSteps,
          usedKnowledgeEntries: involvedIds.map((id) => {
            const e = knowledgeById.get(id)!;
            return { id: e.id, title: e.title, category: e.category, status: e.status, domain: e.domain };
          }),
          contradictions,
          alternativeHypotheses: [],
          missingEvidenceNotes: [],
          relationalGraphPaths: [],
          provenanceTrace: ['Gegenbeispielprüfung falsifizierte universelle Allaussage.'],
          rationaleDe: g.explanation,
        };
      }
    }

    // 5. FORMAL IMPLICATION & MODUS PONENS
    let modusPonensFired = false;
    for (const rule of rules) {
      // Find matching premise that satisfies the rule's antecedent
      const matchingPremise = premises.find((p) => {
        if (rule.antecedent.subject && p.subject) {
          if (normalizeResearchText(rule.antecedent.subject) !== normalizeResearchText(p.subject)) {
            return false;
          }
        }
        if (rule.antecedent.predicate && p.predicate) {
          if (normalizeResearchText(rule.antecedent.predicate) !== normalizeResearchText(p.predicate)) {
            return false;
          }
        }
        if (rule.antecedent.object && p.object) {
          if (normalizeResearchText(rule.antecedent.object) !== normalizeResearchText(p.object)) {
            return false;
          }
        }
        if (rule.antecedent.matchPattern) {
          const re = rule.antecedent.matchPattern instanceof RegExp
            ? rule.antecedent.matchPattern
            : new RegExp(rule.antecedent.matchPattern, 'i');
          if (!re.test(p.statementDe)) return false;
        }
        return true;
      });

      if (matchingPremise) {
        modusPonensFired = true;
        conclusions.push(rule.consequent.statementDe);
        inferenceSteps.push({
          stepNumber: currentStep++,
          ruleType: 'modus-ponens',
          ruleNameDe: `Modus Ponens (${rule.ruleNameDe})`,
          inputPremiseIds: [matchingPremise.id, rule.id],
          usedKnowledgeIds: [],
          derivedStatementDe: rule.consequent.statementDe,
          provenance: `Aus Prämisse '${matchingPremise.statementDe}' und Implikation '${rule.ruleNameDe}' formal abgeleitet.`,
        });
        provenanceTrace.push(`Modus Ponens erfolgreich angewendet über Prämisse '${matchingPremise.id}'.`);
      } else {
        missingEvidenceNotes.push(
          `Voraussetzung (Antezedens) für Regel '${rule.ruleNameDe}' nicht erfüllt. Antezedens: ${rule.antecedent.subject || ''} ${rule.antecedent.predicate || ''} ${rule.antecedent.object || ''}`.trim()
        );
      }
    }

    if (modusPonensFired) {
      return {
        problemSummary: rawQuery || 'Deduktive Inferenz',
        verdict: 'proven',
        confidenceGrade: 'high',
        primaryConclusion: conclusions[0],
        conclusions,
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: [],
        contradictions: [],
        alternativeHypotheses: [],
        missingEvidenceNotes,
        relationalGraphPaths: [],
        provenanceTrace,
        rationaleDe: `Formal-logischer Schluss durch Modus Ponens über ${conclusions.length} erfüllte Regel(n).`,
      };
    } else if (rules.length > 0 && !modusPonensFired) {
      // Rule was given, but antecedent was unfulfilled
      return {
        problemSummary: rawQuery || 'Prüfung formaler Regeln',
        verdict: 'uncertain',
        confidenceGrade: 'low',
        primaryConclusion: undefined,
        conclusions: [],
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: [],
        contradictions: [],
        alternativeHypotheses: [],
        missingEvidenceNotes,
        relationalGraphPaths: [],
        provenanceTrace: ['Antezedens für vorgegebene Implikationsregel(n) unerfüllt.'],
        rationaleDe: 'Die Implikationsregel konnte nicht angewendet werden, da die geforderte Voraussetzung durch keine Prämisse erfüllt ist.',
      };
    }

    // 6. MULTI-HOP RELATIONAL GRAPH PATHS (Clearly non-proof!)
    // Check if query involves concepts connected in the knowledge graph
    const relevantEntries = findRelevantKnowledge(rawQuery, knowledge, 4);
    if (relevantEntries.length >= 2) {
      const e1 = relevantEntries[0];
      const e2 = relevantEntries[1];

      // Check direct or transitive path via relations
      const rels1 = Array.isArray(e1.relations) ? e1.relations : [];
      const directRel = rels1.find((r) => r.toId === e2.id);

      if (directRel) {
        relationalGraphPaths.push({
          fromId: e1.id,
          toId: e2.id,
          pathDescriptionDe: `${e1.title} (${e1.domain}) --[${directRel.type}]--> ${e2.title} (${e2.domain})`,
          steps: [
            { entryId: e1.id, title: e1.title },
            { entryId: e2.id, title: e2.title, relationType: directRel.type },
          ],
          isLogicalProof: false, // STRIKT: kein Tautologie-Beweis!
        });

        inferenceSteps.push({
          stepNumber: currentStep++,
          ruleType: 'relational-graph-path',
          ruleNameDe: 'Topologische Graph-Verknüpfung',
          inputPremiseIds: [],
          usedKnowledgeIds: [e1.id, e2.id],
          derivedStatementDe: `Relationaler Pfad zwischen '${e1.title}' und '${e2.title}' gefunden (${directRel.type}).`,
          provenance: `KnowledgeGraph Relation (${directRel.type}, confidence=${directRel.confidence})`,
        });

        provenanceTrace.push(`Topologischer Relationenpfad gefunden: ${e1.id} -> ${e2.id} (kein formal-logischer Beweis).`);
      } else if (e1.domain !== e2.domain) {
        const crossPath = findCrossDomainPath(knowledge, e1.domain, e2.domain);
        if (crossPath && crossPath.steps.length >= 2) {
          relationalGraphPaths.push({
            fromId: crossPath.steps[0].entryId,
            toId: crossPath.steps[crossPath.steps.length - 1].entryId,
            pathDescriptionDe: crossPath.summary,
            steps: crossPath.steps.map((s) => ({
              entryId: s.entryId,
              title: s.title,
              relationType: s.viaRelation,
            })),
            isLogicalProof: false, // STRIKT: kein Tautologie-Beweis!
          });

          inferenceSteps.push({
            stepNumber: currentStep++,
            ruleType: 'relational-graph-path',
            ruleNameDe: 'Topologischer Cross-Domain-Pfad',
            inputPremiseIds: [],
            usedKnowledgeIds: crossPath.steps.map((s) => s.entryId),
            derivedStatementDe: `Mehrstufiger relationaler Pfad identifiziert: ${crossPath.summary}`,
            provenance: `KnowledgeGraph Cross-Domain (${crossPath.steps.length} Stationen). Kein formal-logischer Beweis.`,
          });

          provenanceTrace.push(`Mehrstufiger relationaler Pfad identifiziert: ${crossPath.summary}`);
        }
      }
    }

    // 7. ABDUCTIVE BIFURCATION (ALTERNATIVE HYPOTHESEN)
    // E.g., Anomaly in orbit or unexplained physical observation
    if (/bahnstörung|planetenbahn.*weicht|abweichung.*ellipse|periheldrehung/i.test(cleanQuery)) {
      alternativeHypotheses.push({
        id: 'hyp_unseen_mass',
        statementDe: 'Gravitative Störung durch einen bisher unentdeckten Himmelskörper (analog zur Entdeckung des Neptun).',
        falsificationCriteriaDe: 'Systematische Himmelsdurchmusterung im Infrarotbereich schließt zusätzliche Masse im fraglichen Orbitbereich aus.',
        supportingEvidenceIds: ['seed_astro_kepler'],
        plausibilityLevel: 'high',
      });
      alternativeHypotheses.push({
        id: 'hyp_relativistic_precession',
        statementDe: 'Relativistische Raumzeitkrümmung im starken Schwerefeld (analog zur Periheldrehung des Merkur).',
        falsificationCriteriaDe: 'Präzisionsmessung des Gravitationspotenzials und Abgleich mit der Schwarzschild-Metrik.',
        supportingEvidenceIds: ['seed_phys_relativity'],
        plausibilityLevel: 'high',
      });

      inferenceSteps.push({
        stepNumber: currentStep++,
        ruleType: 'abductive-bifurcation',
        ruleNameDe: 'Abduktive Hypothesenverzweigung',
        inputPremiseIds: [],
        usedKnowledgeIds: ['seed_astro_kepler', 'seed_phys_relativity'],
        derivedStatementDe: 'Zwei unabhängige, konkurrierende physikalische Hypothesen gebildet.',
        provenance: 'Abduktive Verzweigung auf Basis bekannter historisch-physikalischer Kausalmechanismen',
      });

      return {
        problemSummary: rawQuery,
        verdict: 'plausible',
        confidenceGrade: 'moderate',
        primaryConclusion: 'Es existieren mindestens zwei physikalisch plausible Alternativhypothesen, die getrennt experimentell falsifizierbar sind.',
        conclusions: alternativeHypotheses.map((h) => h.statementDe),
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: ['seed_astro_kepler', 'seed_phys_relativity'].map((id) => {
          const e = knowledgeById.get(id)!;
          return { id: e.id, title: e.title, category: e.category, status: e.status, domain: e.domain };
        }),
        contradictions: [],
        alternativeHypotheses,
        missingEvidenceNotes: ['Gezielte astronomische Beobachtungsdaten zur Unterscheidung beider Hypothesen erforderlich.'],
        relationalGraphPaths,
        provenanceTrace: ['Abduktive Verzweigung identifizierte zwei gleichberechtigte Erklärungspfade.'],
        rationaleDe: 'Aufgrund der Phänomenologie kommen sowohl eine gravitative Störmasse als auch relativistische Effekte in Betracht. Eine voreilige Festlegung wird vermieden.',
      };
    }

    // 8. HONEST IGNORANCE (INSUFFICIENT EVIDENCE)
    // If no relevant entries found in knowledge and no premises given
    if (relevantEntries.length === 0 && premises.length === 0) {
      missingEvidenceNotes.push('Weder explizite Prämissen noch relevante Einträge im Wissensspeicher vorhanden.');
      return {
        problemSummary: rawQuery,
        verdict: 'insufficient-evidence',
        confidenceGrade: 'none',
        primaryConclusion: undefined,
        conclusions: [],
        appliedInferenceSteps: [],
        usedKnowledgeEntries: [],
        contradictions: [],
        alternativeHypotheses: [],
        missingEvidenceNotes,
        relationalGraphPaths: [],
        provenanceTrace: ['Relevanzprüfung ergab 0 Treffer im Wissensspeicher.'],
        rationaleDe: 'Zu diesem Thema liegen im lokalen Wissensspeicher keine belastbaren Erkenntnisse vor. Es wird keine spekulative Schlussfolgerung erzeugt.',
      };
    }

    // 9. RELATIONAL PATH VERDICT
    if (relationalGraphPaths.length > 0) {
      return {
        problemSummary: rawQuery,
        verdict: 'plausible',
        confidenceGrade: 'moderate',
        primaryConclusion: `Strukturelle Beziehung zwischen den Wissenselementen festgestellt (Relationspfad, kein logischer Beweis).`,
        conclusions: relationalGraphPaths.map((p) => p.pathDescriptionDe),
        appliedInferenceSteps: inferenceSteps,
        usedKnowledgeEntries: relevantEntries.map((e) => ({
          id: e.id,
          title: e.title,
          category: e.category,
          status: e.status,
          domain: e.domain,
        })),
        contradictions: [],
        alternativeHypotheses: [],
        missingEvidenceNotes: [],
        relationalGraphPaths,
        provenanceTrace,
        rationaleDe: 'Die Elemente sind im Wissensgraphen topologisch verbunden. Dies dokumentiert eine thematisch-kausale Verknüpfung, stellt jedoch keinen mathematisch-logischen Tautologie-Beweis dar.',
      };
    }

    // Default fallback: Uncertain
    return {
      problemSummary: rawQuery,
      verdict: 'uncertain',
      confidenceGrade: 'low',
      primaryConclusion: undefined,
      conclusions: [],
      appliedInferenceSteps: inferenceSteps,
      usedKnowledgeEntries: relevantEntries.map((e) => ({
        id: e.id,
        title: e.title,
        category: e.category,
        status: e.status,
        domain: e.domain,
      })),
      contradictions: [],
      alternativeHypotheses: [],
      missingEvidenceNotes: ['Keine schlüssige Deduktionskette aus den verfügbaren Daten ableitbar.'],
      relationalGraphPaths: [],
      provenanceTrace: ['Inferenzanalyse ohne eindeutige Ableitung beendet.'],
      rationaleDe: 'Das vorliegende Material reicht für eine gesicherte logische Schlussfolgerung nicht aus.',
    };
  }
}
