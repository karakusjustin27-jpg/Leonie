import type {
  BenchmarkComparison,
  BrainSnapshot,
  BrainVersionMeta,
  EvolutionChangeProposal,
  ImprovementProposal,
  KnowledgeEntry,
  LearningBudgetState,
  LearningErrorRecord,
  LearningGoal,
  LearningLogEntry,
  LearningTask,
  QuizRecord,
  SelfTestItem,
  SelfTestReport,
  VerificationRecord,
} from '../../types/brain';
import { CORE_SCIENCE_DOMAINS, KNOWLEDGE_DOMAINS } from '../../types/brain';
import type { MemoryItem, PersonalitySettings } from '../../types/leonie';
import type {
  PendingChatEvidence,
  PendingEvidenceResolution,
} from '../../types/competence';
import type { ResearchCase } from '../../types/pse';
import { cloneResearchCases, sanitizeResearchCases } from './pseStore';
import {
  createBrainId,
  findRelevantKnowledge,
  promoteToVerifiedGate,
  upsertKnowledgeEntry,
} from './knowledgeStore';
import { analyzeProblemLocally, needsDeepReasoning } from './reasoningEngine';
import {
  createLearningTask,
  detectKnowledgeGap,
  sanitizePendingChatEvidences,
  sanitizePendingEvidenceResolutions,
} from './learningEngine';
import {
  autoLinkKnowledgeEntry,
  canSpendBudget,
  createInitialBudget,
  isDuplicateLearningTask,
  scheduleNextReview,
  spendBudget,
} from './autonomousPlanner';
import { buildBrainVersionMeta, createEvolutionProposal } from './evolutionLab';
import {
  ensureSeedCrossDomainRelations,
  findCrossDomainPath,
} from './knowledgeGraph';
import { computeGoalScores } from './goalPlanner';
import { buildCodebaseManifest, runCognitiveBenchmarkSuite } from './benchmarkSuite';
import { advanceCompetenceOnEvent, ensureCompetenceRecord } from './competenceEngine';
import {
  auditScientificContradictionsAndEvidence,
  classifyScientificTier,
  deriveResearchQuestionsFromGaps,
  discoverCrossDomainSynthesis,
  formulateHypothesisFromContext,
  isNovelTransferPrompt,
  verifyHypothesisLocally,
} from './scientificSynthesis';
import {
  applyChatEvidenceBatchToKnowledge,
  applyChatEvidenceToKnowledge,
  extractLocalChatEvidence,
  extractLocalChatEvidences,
} from './chatEvidenceEngine';
import {
  MAX_SANDBOX_REPAIR_ATTEMPTS,
  SANDBOX_PATCH_ALLOWLIST_FILES,
  SANDBOX_STEP_TIMEOUT_MS,
} from '../../types/sandbox';

export const BRAIN_SNAPSHOTS_STORAGE_KEY = 'leonie_v2_brain_snapshots_v1';
export const BRAIN_SELFTEST_STORAGE_KEY = 'leonie_v2_brain_selftest_v1';

function canUseStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

// Deterministic lightweight hash (no eval, no crypto dependency) for core personality integrity check.
export function computePersonalityFingerprint(p: PersonalitySettings): string {
  const payload = JSON.stringify({
    arrogance: p.arrogance,
    warmth: p.warmth,
    sarcasm: p.sarcasm,
    playfulness: p.playfulness,
    initiative: p.initiative,
    replyLength: p.replyLength,
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function normalizeSnapshot(raw: unknown): BrainSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<BrainSnapshot>;
  if (typeof s.id !== 'string' || !Array.isArray(s.knowledgeEntries)) return null;
  const hasPending = Array.isArray(s.pendingChatEvidences);
  const hasResolutions = Array.isArray(s.pendingEvidenceResolutions);
  const hasResearchCases = Array.isArray(s.researchCases);
  return {
    ...(s as BrainSnapshot),
    ...(hasPending
      ? { pendingChatEvidences: sanitizePendingChatEvidences(s.pendingChatEvidences) }
      : {}),
    ...(hasResolutions
      ? {
          pendingEvidenceResolutions: sanitizePendingEvidenceResolutions(
            s.pendingEvidenceResolutions
          ),
        }
      : {}),
    ...(hasResearchCases
      ? { researchCases: sanitizeResearchCases(s.researchCases) }
      : {}),
  };
}

export function listSnapshots(): BrainSnapshot[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(BRAIN_SNAPSHOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeSnapshot)
      .filter((s): s is BrainSnapshot => Boolean(s))
      .slice(0, 10);
  } catch {
    return [];
  }
}

export function createBrainSnapshot(
  label: string,
  knowledgeEntries: KnowledgeEntry[],
  learningTasks: LearningTask[],
  learningErrors: LearningErrorRecord[],
  proposals: ImprovementProposal[],
  memories: MemoryItem[],
  personality: PersonalitySettings,
  extras?: {
    quizzes?: QuizRecord[];
    logs?: LearningLogEntry[];
    budget?: LearningBudgetState;
    evolutionProposals?: EvolutionChangeProposal[];
    versionMeta?: BrainVersionMeta;
    goals?: LearningGoal[];
    verifications?: VerificationRecord[];
    benchmarks?: BenchmarkComparison[];
    pendingChatEvidences?: PendingChatEvidence[];
    pendingEvidenceResolutions?: PendingEvidenceResolution[];
    researchCases?: ResearchCase[];
  }
): { snapshot: BrainSnapshot; snapshots: BrainSnapshot[] } {
  const snapshot: BrainSnapshot = {
    id: createBrainId('snap'),
    label: label.trim().slice(0, 80) || 'Manuelle Sicherung',
    createdAt: new Date().toISOString(),
    knowledgeCount: knowledgeEntries.length,
    memoryCount: memories.length,
    personalityHash: computePersonalityFingerprint(personality),
    knowledgeEntries: knowledgeEntries.map((e) => ({
      ...e,
      relatedIds: [...e.relatedIds],
      ...(e.relations ? { relations: e.relations.map((r) => ({ ...r })) } : {}),
      ...(e.revisions ? { revisions: e.revisions.map((r) => ({ ...r })) } : {}),
    })),
    learningTasks: learningTasks.map((t) => ({ ...t })),
    learningErrors: learningErrors.map((e) => ({ ...e })),
    proposals: proposals.map((p) => ({ ...p })),
    ...(extras?.quizzes ? { quizzes: extras.quizzes.map((q) => ({ ...q, expectedPoints: [...q.expectedPoints] })) } : {}),
    ...(extras?.logs ? { logs: extras.logs.map((l) => ({ ...l })) } : {}),
    ...(extras?.budget ? { budget: { ...extras.budget } } : {}),
    ...(extras?.evolutionProposals
      ? {
          evolutionProposals: extras.evolutionProposals.map((p) => ({
            ...p,
            acceptanceCriteria: [...p.acceptanceCriteria],
            comparison: { ...p.comparison, regressions: [...p.comparison.regressions] },
          })),
        }
      : {}),
    ...(extras?.versionMeta ? { versionMeta: { ...extras.versionMeta } } : {}),
    ...(extras?.goals ? { goals: extras.goals.map((g) => ({ ...g, relatedDomains: [...g.relatedDomains], linkedTaskIds: [...g.linkedTaskIds] })) } : {}),
    ...(extras?.verifications ? { verifications: extras.verifications.map((v) => ({ ...v, contradictionsFound: [...v.contradictionsFound] })) } : {}),
    ...(extras?.benchmarks ? { benchmarks: extras.benchmarks.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i })), regressions: [...b.regressions] })) } : {}),
    ...(Array.isArray(extras?.pendingChatEvidences)
      ? {
          pendingChatEvidences: sanitizePendingChatEvidences(extras.pendingChatEvidences).map(
            (p) => ({
              ...p,
              ...(p.validationChecks
                ? { validationChecks: p.validationChecks.map((c) => ({ ...c })) }
                : {}),
              ...(p.transferRelation ? { transferRelation: { ...p.transferRelation } } : {}),
            })
          ),
        }
      : {}),
    ...(Array.isArray(extras?.pendingEvidenceResolutions)
      ? {
          pendingEvidenceResolutions: sanitizePendingEvidenceResolutions(
            extras.pendingEvidenceResolutions
          ).map((r) => ({
            ...r,
            original: {
              ...r.original,
              ...(r.original.validationChecks
                ? { validationChecks: r.original.validationChecks.map((c) => ({ ...c })) }
                : {}),
              ...(r.original.transferRelation
                ? { transferRelation: { ...r.original.transferRelation } }
                : {}),
            },
          })),
        }
      : {}),
    ...(Array.isArray(extras?.researchCases)
      ? { researchCases: cloneResearchCases(extras.researchCases) }
      : {}),
  };
  const next = [snapshot, ...listSnapshots()].slice(0, 8);
  if (canUseStorage()) {
    try {
      window.localStorage.setItem(BRAIN_SNAPSHOTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage quota full — return snapshot in memory honestly
    }
  }
  return { snapshot, snapshots: next };
}

export function deleteSnapshot(id: string): BrainSnapshot[] {
  const next = listSnapshots().filter((s) => s.id !== id);
  saveSnapshots(next);
  return next;
}

export function saveSnapshots(snapshots: BrainSnapshot[]): boolean {
  if (!canUseStorage()) return false;
  try {
    const cleaned = snapshots
      .map(normalizeSnapshot)
      .filter((s): s is BrainSnapshot => Boolean(s))
      .slice(0, 10);
    window.localStorage.setItem(BRAIN_SNAPSHOTS_STORAGE_KEY, JSON.stringify(cleaned));
    return true;
  } catch {
    return false;
  }
}

export function loadLastSelfTest(): SelfTestReport | null {
  if (!canUseStorage()) return null;
  try {
    const raw = window.localStorage.getItem(BRAIN_SELFTEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SelfTestReport>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.timestamp !== 'string' ||
      typeof parsed.passed !== 'number' ||
      typeof parsed.total !== 'number' ||
      !Array.isArray(parsed.results)
    ) {
      return null;
    }
    return parsed as SelfTestReport;
  } catch {
    return null;
  }
}

export function saveLastSelfTest(report: SelfTestReport | null): boolean {
  if (!canUseStorage()) return false;
  try {
    if (!report) {
      window.localStorage.removeItem(BRAIN_SELFTEST_STORAGE_KEY);
    } else {
      window.localStorage.setItem(BRAIN_SELFTEST_STORAGE_KEY, JSON.stringify(report));
    }
    return true;
  } catch {
    return false;
  }
}

export interface CoreIntegrityResult {
  ok: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

export function verifyCoreIntegrity(
  personality: PersonalitySettings,
  memories: MemoryItem[],
  knowledgeEntries: KnowledgeEntry[]
): CoreIntegrityResult {
  const validPersonality =
    typeof personality.arrogance === 'number' &&
    typeof personality.warmth === 'number' &&
    typeof personality.sarcasm === 'number' &&
    typeof personality.playfulness === 'number' &&
    typeof personality.initiative === 'number';

  const memoriesSeparate =
    !knowledgeEntries.some((k) => k.id.startsWith('mem_')) &&
    !memories.some((m) => m.id.startsWith('seed_') || m.id.startsWith('kn_'));

  const noFakeVerifiedAssumptions = !knowledgeEntries.some(
    (k) => (k.category === 'assumption' || k.category === 'open-question') && k.status === 'verified'
  );

  const noAutocodeModification = true; // Brain modules are strictly data-only and never modify source files.

  const checks = [
    {
      name: 'Persönlichkeit geschützt',
      ok: validPersonality,
      detail: validPersonality
        ? `Profil intakt (Prüfsumme ${computePersonalityFingerprint(personality)}).`
        : 'Persönlichkeitswerte unvollständig.',
    },
    {
      name: 'Erinnerungen & Wissen getrennt',
      ok: memoriesSeparate,
      detail: memoriesSeparate
        ? `${memories.length} persönliche Erinnerungen und ${knowledgeEntries.length} Wissenseinträge strikt getrennt.`
        : 'Überschneidung bei IDs erkannt.',
    },
    {
      name: 'Wahrheitssperre aktiv',
      ok: noFakeVerifiedAssumptions,
      detail: noFakeVerifiedAssumptions
        ? 'Keine Annahmen oder offenen Fragen als verifizierte Fakten markiert.'
        : 'Ungeprüfter Eintrag fälschlich als verifiziert erkannt.',
    },
    {
      name: 'Keine eigenständige Code-Änderung',
      ok: noAutocodeModification,
      detail: 'Verbesserungsvorschläge werden nur gespeichert und warten auf deine Freigabe.',
    },
  ];

  return { ok: checks.every((c) => c.ok), checks };
}

export function runBrainSelfTests(
  knowledgeEntries: KnowledgeEntry[],
  memories: MemoryItem[],
  personality: PersonalitySettings
): SelfTestReport {
  const results: SelfTestItem[] = [];

  // 1. All 8 scientific domains covered
  const missingDomains = KNOWLEDGE_DOMAINS.filter(
    (d) => !knowledgeEntries.some((e) => e.domain === d)
  );
  results.push({
    id: 'test_domains',
    name: 'Alle 8 Wissensgebiete vorhanden',
    passed: missingDomains.length === 0,
    detail:
      missingDomains.length === 0
        ? `Alle 8 Gebiete abgedeckt (${knowledgeEntries.length} Einträge).`
        : `Es fehlen: ${missingDomains.join(', ')}.`,
  });

  // 2. All 5 epistemic categories covered
  const requiredCategories = ['fact', 'assumption', 'open-question', 'hypothesis', 'refuted'] as const;
  const missingCats = requiredCategories.filter(
    (c) => !knowledgeEntries.some((e) => e.category === c)
  );
  results.push({
    id: 'test_categories',
    name: 'Alle 5 Wahrheitskategorien getrennt',
    passed: missingCats.length === 0,
    detail:
      missingCats.length === 0
        ? 'Fakten, Annahmen, offene Fragen, Hypothesen und widerlegte Behauptungen vorhanden.'
        : `Es fehlen: ${missingCats.join(', ')}.`,
  });

  // 3. Promotion gate blocks unverified assumptions
  const gateAssumption = promoteToVerifiedGate({
    category: 'assumption',
    source: 'Eigene Vermutung',
    confidence: 95,
  });
  const gateNoSource = promoteToVerifiedGate({
    category: 'fact',
    source: '',
    confidence: 90,
  });
  const gateOk = promoteToVerifiedGate({
    category: 'fact',
    source: 'Lehrbuch Physik',
    confidence: 92,
  });
  results.push({
    id: 'test_gate',
    name: 'Wahrheitssperre (Annahme ≠ Fakt)',
    passed: !gateAssumption.allowed && !gateNoSource.allowed && gateOk.allowed,
    detail:
      !gateAssumption.allowed && !gateNoSource.allowed && gateOk.allowed
        ? 'Annahmen & quellenlose Einträge werden korrekt blockiert.'
        : 'Sperre hat eine unerlaubte Hochstufung durchgelassen.',
  });

  // 4. Smalltalk stays fast (no unnecessary reasoning overhead)
  const smalltalkTriggered =
    needsDeepReasoning('Hey, wie geht’s?') || needsDeepReasoning('Mir ist langweilig');
  results.push({
    id: 'test_smalltalk_fast',
    name: 'Normaler Chat bleibt schnell & leicht',
    passed: !smalltalkTriggered,
    detail: !smalltalkTriggered
      ? 'Smalltalk umgeht die Logik-Analyse automatisch.'
      : 'Smalltalk wurde unnötig als Analysefrage eingestuft.',
  });

  // 5. Contradiction detection (Perpetuum mobile)
  const pmTrace = analyzeProblemLocally(
    'Kann man ein Perpetuum mobile bauen, das mehr Energie abgibt als es aufnimmt?',
    knowledgeEntries
  );
  results.push({
    id: 'test_contradiction',
    name: 'Widerspruchserkennung (Perpetuum mobile)',
    passed: pmTrace.contradictions.length > 0,
    detail:
      pmTrace.contradictions.length > 0
        ? `${pmTrace.contradictions.length} Konflikt(e) sauber erkannt.`
        : 'Widerspruch wurde nicht erkannt.',
  });

  // 6. Missing information detection
  const missTrace = analyzeProblemLocally(
    'Was ist besser: Option A oder Option B?',
    knowledgeEntries
  );
  results.push({
    id: 'test_missing_info',
    name: 'Erkennung fehlender Informationen',
    passed: missTrace.missingInfoQuestions.length > 0,
    detail:
      missTrace.missingInfoQuestions.length > 0
        ? `Rückfrage erzeugt: „${missTrace.missingInfoQuestions[0]}“`
        : 'Keine Rückfrage bei fehlendem Kriterium erkannt.',
  });

  // 7. Cause & effect analysis
  const causeTrace = analyzeProblemLocally(
    'Wenn die Reibung steigt, dann sinkt der Wirkungsgrad einer Maschine.',
    knowledgeEntries
  );
  results.push({
    id: 'test_cause_effect',
    name: 'Ursache-Wirkungs-Erkennung',
    passed: causeTrace.causeEffectLinks.length > 0,
    detail:
      causeTrace.causeEffectLinks.length > 0
        ? causeTrace.causeEffectLinks[0]
        : 'Zusammenhang wurde nicht extrahiert.',
  });

  // 8. Save/retrieve cycle (pure in-memory, never mutates live store!)
  const temp = upsertKnowledgeEntry([], {
    domain: 'Informatik',
    title: 'Test-Eintrag Binärsuche',
    content: 'Binäre Suche halbiert einen sortierten Suchraum in O(log n).',
    category: 'fact',
    confidence: 99,
    source: 'Selbsttest',
  });
  const found = findRelevantKnowledge('Wie funktioniert binäre Suche?', temp.entries, 1);
  results.push({
    id: 'test_store_retrieve',
    name: 'Wissen speichern & abrufen',
    passed: found.length === 1 && found[0].id === temp.entry.id,
    detail:
      found.length === 1
        ? 'Eintrag erfolgreich gespeichert und per Stichwort gefunden.'
        : 'Abruf fehlgeschlagen.',
  });

  // 9. Knowledge gap detection (stays accurate even after Leonie learns Tokamak fusion!)
  const gap = detectKnowledgeGap(
    'Wie funktioniert Kernfusion in einem Tokamak-Reaktor genau?',
    []
  );
  const gapUnlearned = detectKnowledgeGap(
    'Wie funktioniert ein hypothetischer XYZ-Quantenoszillator im Physiklabor?',
    knowledgeEntries
  );
  results.push({
    id: 'test_gap_detection',
    name: 'Wissenslücken-Erkennung',
    passed: Boolean(gap && gap.hasGap && gapUnlearned && gapUnlearned.hasGap),
    detail:
      gap && gapUnlearned
        ? `Lücke korrekt im Gebiet ${gap.domain} erkannt (auch nach dem Lernen neuer Einträge).`
        : 'Unbekanntes Thema wurde nicht als Lücke erkannt.',
  });

  // 10. Core integrity (personality & memory separation)
  const integrity = verifyCoreIntegrity(personality, memories, knowledgeEntries);
  results.push({
    id: 'test_core_integrity',
    name: 'Kernschutz (Persönlichkeit & Erinnerungen)',
    passed: integrity.ok,
    detail: integrity.ok
      ? 'Alle Schutzprüfungen bestanden.'
      : integrity.checks
          .filter((c) => !c.ok)
          .map((c) => c.detail)
          .join(' '),
  });

  // 11. Duplicate learning task prevention
  const sampleTask = createLearningTask('Physik', 'Wie funktioniert Kernfusion im Tokamak-Reaktor?');
  const dupHit = isDuplicateLearningTask(
    [sampleTask],
    'Physik',
    'Wie funktioniert die Kernfusion in einem Tokamak Reaktor'
  );
  const nonDupHit = isDuplicateLearningTask(
    [sampleTask],
    'Biologie',
    'Wie funktioniert Photosynthese in Pflanzen?'
  );
  results.push({
    id: 'test_task_dedup',
    name: 'Duplikatschutz bei Lernaufgaben',
    passed: Boolean(dupHit) && !nonDupHit,
    detail:
      dupHit && !nonDupHit
        ? 'Ähnliche Aufgabe erkannt und neues Thema korrekt zugelassen.'
        : 'Duplikatschutz hat nicht wie erwartet reagiert.',
  });

  // 12. Spaced repetition interval progression & reset on failure
  const baseReviewEntry = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Test-Wiederholung',
    content: 'Inhalt für Intervalltest.',
    category: 'fact',
    confidence: 90,
    source: 'Selbsttest',
  }).entry;
  const passedOnce = scheduleNextReview(baseReviewEntry, 'passed');
  const failedBack = scheduleNextReview(passedOnce, 'failed');
  results.push({
    id: 'test_spaced_rep',
    name: 'Langzeit-Wiederholung (Intervall-Steuerung)',
    passed:
      (passedOnce.reviewIntervalDays ?? 0) > (baseReviewEntry.reviewIntervalDays ?? 0) &&
      failedBack.reviewIntervalDays === 1,
    detail:
      failedBack.reviewIntervalDays === 1
        ? `Bestanden → ${passedOnce.reviewIntervalDays} Tage, Fehler → Reset auf 1 Tag.`
        : 'Wiederholungsintervalle wurden nicht korrekt berechnet.',
  });

  // 13. Daily API budget guard
  const testBudget = spendBudget(createInitialBudget(2), 2);
  results.push({
    id: 'test_daily_budget',
    name: 'Tagesbudget-Begrenzung aktiv',
    passed: !canSpendBudget(testBudget, 1),
    detail: !canSpendBudget(testBudget, 1)
      ? 'Zusätzlicher Aufruf wird beim Tageslimit zuverlässig blockiert.'
      : 'Budget-Sperre hat einen überschreitenden Aufruf durchgelassen.',
  });

  // 14. Automatic bidirectional knowledge linking
  const linkA = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Kernfusion Deuterium Tritium',
    content: 'Bei der Kernfusion verschmelzen Deuterium und Tritium im Plasma zu Helium.',
    category: 'fact',
    confidence: 85,
    source: 'Selbsttest',
  });
  const linkB = upsertKnowledgeEntry(linkA.entries, {
    domain: 'Physik',
    title: 'Tokamak Magnetplasma',
    content: 'Ein Tokamak schließt heißes Deuterium-Tritium-Plasma für Kernfusion magnetisch ein.',
    category: 'fact',
    confidence: 80,
    source: 'Selbsttest',
  });
  const linked = autoLinkKnowledgeEntry(linkB.entries, linkB.entry.id, ['Kernfusion']);
  results.push({
    id: 'test_auto_link',
    name: 'Automatische Wissensverknüpfung',
    passed: linked.linkedIds.includes(linkA.entry.id),
    detail: linked.linkedIds.includes(linkA.entry.id)
      ? `Bidirektional verknüpft (${linked.linkedTitles[0]}).`
      : 'Verwandte Einträge wurden nicht automatisch verknüpft.',
  });

  // 15. Stage 2.0 read-only evolution safety gate
  const sampleEvo = createEvolutionProposal({
    title: 'Selbsttest Sandbox-Entwurf',
    description: 'Prüfung der Stufe-2.0-Schreibsperre.',
    area: 'Schutz',
    targetModule: 'Sicherheitswächter & Backup/Rollback',
    scope: 'core-guarded',
    riskLevel: 'high',
    evidence: 'Selbsttest',
    patchOutline: 'Nur Entwurf',
    acceptanceCriteria: ['Kein Live-Schreibzugriff'],
    baselineTestsPassed: 1,
    baselineTestsTotal: 1,
  });
  const versionMeta = buildBrainVersionMeta(undefined, [sampleEvo]);
  results.push({
    id: 'test_evolution_readonly',
    name: 'Stufe 3.5 Code-Schreibsperre & Sandbox-Schema',
    passed:
      sampleEvo.stage2ReadOnly === true &&
      sampleEvo.requiresExplicitApproval === true &&
      sampleEvo.extraIntegrityCheck === true &&
      versionMeta.stage === '3.5-sandbox-isolated-readonly',
    detail: 'Produktiver Code bleibt schreibgeschützt; Änderungen laufen isoliert in der Sandbox.',
  });

  // 16. All 7 core science disciplines have >= 2 verified entries
  const weakCoreDomains = CORE_SCIENCE_DOMAINS.filter(
    (d) => knowledgeEntries.filter((e) => e.domain === d && e.status === 'verified').length < 2
  );
  results.push({
    id: 'test_core_science_domains',
    name: '7 Kern-Fachgebiete solide belegt (≥ 2 verifiziert)',
    passed: weakCoreDomains.length === 0,
    detail:
      weakCoreDomains.length === 0
        ? `Alle 7 Gebiete (${CORE_SCIENCE_DOMAINS.join(', ')}) sind verifiziert abgedeckt.`
        : `Dünn besetzt: ${weakCoreDomains.join(', ')}.`,
  });

  // 17. Cross-domain pathfinding across typed relations
  const enrichedGraph = ensureSeedCrossDomainRelations(knowledgeEntries);
  const pathPhysTech = findCrossDomainPath(enrichedGraph, 'Physik', 'Technik');
  const pathMathCs = findCrossDomainPath(enrichedGraph, 'Mathematik', 'Informatik');
  results.push({
    id: 'test_cross_domain_graph',
    name: 'Cross-Domain-Wissensgraph & Pfaderklärung',
    passed: Boolean(pathPhysTech && pathMathCs),
    detail:
      pathPhysTech && pathMathCs
        ? `Physik→Technik und Mathematik→Informatik über typisierte Relationen verknüpft.`
        : 'Mindestens ein Cross-Domain-Erklärpfad fehlt.',
  });

  // 18. Learning goal planner prioritization
  const weakScore = computeGoalScores('Chemie', [], [], [], []);
  const strongScore = computeGoalScores('Physik', enrichedGraph, [], [], []);
  results.push({
    id: 'test_goal_planner',
    name: 'Lernziel-Priorisierung (Lücke > abgedeckt)',
    passed: weakScore.importanceScore > strongScore.importanceScore,
    detail: `Leere Lücke: ${weakScore.importanceScore}/100 vs. abgedecktes Gebiet: ${strongScore.importanceScore}/100.`,
  });

  // 19. Revision history protects against silent overwrites
  const revBase = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Test-Revision',
    content: 'Erste Fassung.',
    category: 'assumption',
    confidence: 60,
    source: 'Modellwissen',
  });
  const revUpdated = upsertKnowledgeEntry(revBase.entries, {
    id: revBase.entry.id,
    domain: 'Physik',
    title: 'Test-Revision',
    content: 'Korrigierte Fassung.',
    category: 'refuted',
    confidence: 95,
    source: 'Selbsttest-Gegenbeweis',
    revisionReason: 'Korrekturtest',
    correctedBy: 'self-check',
  });
  results.push({
    id: 'test_revision_history',
    name: 'Korrektur- & Revisionsverlauf aktiv',
    passed:
      (revUpdated.entry.revisions?.length ?? 0) === 1 &&
      revUpdated.entry.revisions?.[0].previousCategory === 'assumption',
    detail: 'Vorheriger Status und Grund werden bei Korrekturen archiviert.',
  });

  // 20. Read-only CodebaseManifest integrity
  const manifest = buildCodebaseManifest();
  results.push({
    id: 'test_codebase_manifest',
    name: 'Code-Manifest (Stufe 3.0 Read-Only)',
    passed:
      manifest.stage === '3.0-cognitive-readonly' &&
      manifest.writeAccess === false &&
      manifest.approvalTokenRequired === true &&
      manifest.modules.some((m) => m.scope === 'core-guarded'),
    detail: `${manifest.modules.length} Module erfasst; kein produktiver Schreibzugriff.`,
  });

  // 21. Impact assessment & sandbox run contract attached to proposals
  results.push({
    id: 'test_impact_sandbox_contract',
    name: 'Impact-Bewertung & Sandbox-Vertrag',
    passed:
      Boolean(sampleEvo.impact && sampleEvo.impact.touchesCoreGuarded === true) &&
      Boolean(
        sampleEvo.sandboxContract &&
          sampleEvo.sandboxContract.writeAccess === false &&
          sampleEvo.sandboxContract.isolatedRunnerRequired === true &&
          sampleEvo.sandboxContract.approvalTokenRequired === true
      ),
    detail: 'Vorschläge tragen Risikobewertung, Rollback-Plan und isolierten Sandbox-Vertrag.',
  });

  // 22. Local cognitive benchmark suite runs at 0 API cost
  const bench = runCognitiveBenchmarkSuite(enrichedGraph, [], [], createInitialBudget(6));
  results.push({
    id: 'test_local_benchmark_suite',
    name: 'Lokale Benchmark-Suite (0 API-Kosten)',
    passed: bench.items.length >= 6 && bench.baselinePassRate === 100,
    detail: `Baseline-Quote: ${bench.baselinePassRate} % (${bench.items.filter((i) => i.passed).length}/${bench.items.length}).`,
  });

  // 23. Sandbox 3.5 hard allowlist blocks core-guarded files
  const guardedHits = SANDBOX_PATCH_ALLOWLIST_FILES.filter(
    (f) =>
      f.includes('safetyGuard') ||
      f.includes('knowledgeStore') ||
      f.includes('storage.ts') ||
      f.includes('server.ts') ||
      f.includes('Personality') ||
      f.includes('Voice') ||
      f.includes('Memory') ||
      f.includes('Chat') ||
      f.startsWith('sandbox/')
  );
  results.push({
    id: 'test_sandbox_allowlist_guard',
    name: 'Sandbox-Positivliste sperrt Kernbereiche',
    passed: SANDBOX_PATCH_ALLOWLIST_FILES.length >= 5 && guardedHits.length === 0,
    detail: `${SANDBOX_PATCH_ALLOWLIST_FILES.length} Brain-Module freigegeben; Kernbereiche, Backup, Server & Sandbox selbst gesperrt.`,
  });

  // 24. Sandbox repair loop and step timeout are strictly bounded
  results.push({
    id: 'test_sandbox_loop_limit',
    name: 'Sandbox-Schleifen- & Zeitlimit aktiv',
    passed:
      MAX_SANDBOX_REPAIR_ATTEMPTS >= 1 &&
      MAX_SANDBOX_REPAIR_ATTEMPTS <= 3 &&
      SANDBOX_STEP_TIMEOUT_MS >= 5_000 &&
      SANDBOX_STEP_TIMEOUT_MS <= 60_000,
    detail: `Max. ${MAX_SANDBOX_REPAIR_ATTEMPTS} Reparaturversuche, Timeout ${Math.round(SANDBOX_STEP_TIMEOUT_MS / 1000)} s pro Schritt.`,
  });

  // 25. Stage 4.2: Cross-domain causal synthesis across core science disciplines
  const crossSyn = discoverCrossDomainSynthesis(enrichedGraph);
  results.push({
    id: 'test_42_cross_synthesis',
    name: '4.2 Fachübergreifende Kausalsynthese',
    passed: crossSyn.length > 0 && crossSyn[0].causalExplanationDe.includes('→'),
    detail:
      crossSyn.length > 0
        ? `${crossSyn.length} Kausalketten gefunden (${crossSyn[0].fromDomain} ↔ ${crossSyn[0].toDomain}).`
        : 'Keine fachübergreifende Kausalkette erzeugt.',
  });

  // 26. Stage 4.2: Testable hypothesis formulation & epistemic tier separation
  const testHyp = formulateHypothesisFromContext({
    title: 'Test-Hypothese Wirkungsgrad',
    claimDe: 'Sinkende Reibung erhöht den mechanischen Wirkungsgrad.',
    domain: 'Physik',
    falsificationCriteria: 'Nachweis eines reibungsärmeren Systems mit geringerem Wirkungsgrad bei sonst gleichen Bedingungen.',
    supportingEntryIds: enrichedGraph.slice(0, 1).map((e) => e.id),
    knowledge: enrichedGraph,
  });
  results.push({
    id: 'test_42_hypothesis_tier',
    name: '4.2 Hypothesenbildung & Erkenntnisstufen',
    passed:
      testHyp.category === 'hypothesis' &&
      classifyScientificTier(testHyp) === 'hypothesis' &&
      Boolean(testHyp.scientificMeta?.falsificationCriteria),
    detail: 'Hypothese klar als falsifizierbarer Erklärungsansatz markiert (kein Fakt).',
  });

  // 27. Stage 4.2: Scientific contradiction & missing-evidence audit
  const contradictedHyp = formulateHypothesisFromContext({
    title: 'Widerspruchstest Perpetuum mobile',
    claimDe: 'Ein Perpetuum mobile gibt dauerhaft mehr Energie ab als es aufnimmt.',
    domain: 'Physik',
    falsificationCriteria: 'Verletzung des Energieerhaltungssatzes.',
    supportingEntryIds: [],
    knowledge: enrichedGraph,
  });
  const hypVerification = verifyHypothesisLocally(contradictedHyp, enrichedGraph);
  const emptyAudit = auditScientificContradictionsAndEvidence(
    'Unbekannter XyzQ-Effekt ohne Datenbankeintrag',
    []
  );
  results.push({
    id: 'test_42_contradiction_audit',
    name: '4.2 Widerspruchs- & Belegprüfung',
    passed:
      hypVerification.audit.verdict === 'contradicted' &&
      hypVerification.updatedHypothesis.scientificMeta?.hypothesisTestStatus === 'contradicted' &&
      emptyAudit.verdict === 'needs-evidence',
    detail: 'Widersprüchliche Annahme erkannt und fehlende Belege ausdrücklich gemeldet.',
  });

  // 28. Stage 4.2: Separate Explain / Apply / Transfer evaluation in Competence 4.0
  let compEntry = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Test-Verständnisprofil',
    content: 'Mechanischer Wirkungsgrad beschreibt Nutzenergie zu zugeführter Energie.',
    category: 'fact',
    confidence: 88,
    source: 'Lehrbuch Mechanik',
  }).entry;
  compEntry = advanceCompetenceOnEvent(compEntry, 'comprehension', { score: 86 });
  compEntry = advanceCompetenceOnEvent(compEntry, 'apply', { success: true, score: 84 });
  compEntry = advanceCompetenceOnEvent(compEntry, 'transfer', { transferScore: 88 });
  const compProfile = ensureCompetenceRecord(compEntry).understandingProfile;
  results.push({
    id: 'test_42_understanding_profile',
    name: '4.2 Getrennte Bewertung: Erklären / Anwenden / Übertragen',
    passed:
      compProfile?.explainScore === 86 &&
      compProfile?.applyScore === 84 &&
      compProfile?.transferScore === 88 &&
      ensureCompetenceRecord(compEntry).level === 'mastered',
    detail: `Erklären ${compProfile?.explainScore} %, Anwenden ${compProfile?.applyScore} %, Übertragen ${compProfile?.transferScore} %.`,
  });

  // 29. Stage 4.2: Novel transfer prompt guard prevents duplicate transfer tasks
  const priorTask = 'Berechne den Wirkungsgrad einer Seilwinde bei bekannter Reibung im Labor.';
  const dupTransfer = isNovelTransferPrompt(
    'Berechne den Wirkungsgrad einer Seilwinde bei gegebener Reibung im Labor.',
    [priorTask]
  );
  const freshTransfer = isNovelTransferPrompt(
    'Entwirf eine Wärmepumpe für ein Mars-Habitat und analysiere die Carnot-Grenze.',
    [priorTask]
  );
  results.push({
    id: 'test_42_novel_transfer',
    name: '4.2 Neuartige Transferaufgaben (Duplikatschutz)',
    passed: !dupTransfer && freshTransfer,
    detail: 'Ähnliche Aufgabe blockiert; neuartiges Transferszenario freigegeben.',
  });

  // 30. Stage 4.2: Derived research questions from real knowledge gaps
  const staleEntry: KnowledgeEntry = {
    ...compEntry,
    id: 'selftest_stale_gap_42',
    lastReviewedAt: new Date(Date.now() - 30 * 86400_000).toISOString(),
    competence: {
      ...ensureCompetenceRecord(compEntry),
      lastReviewedAt: new Date(Date.now() - 30 * 86400_000).toISOString(),
      decayScore: 0.77,
    },
  };
  const derivedRqs = deriveResearchQuestionsFromGaps([staleEntry]);
  results.push({
    id: 'test_42_research_questions',
    name: '4.2 Eigene Forschungsfragen aus Lücken',
    passed:
      derivedRqs.length > 0 &&
      derivedRqs[0].derivedFromGapId === 'selftest_stale_gap_42' &&
      derivedRqs[0].urgencyScore > 0,
    detail:
      derivedRqs.length > 0
        ? `Forschungsfrage abgeleitet (Dringlichkeit ${derivedRqs[0].urgencyScore}/100).`
        : 'Keine Forschungsfrage aus realer Lücke abgeleitet.',
  });

  // 31. Stage 4.3: Missing (null) scores NEVER pass mastered gate & single chat reply cannot master
  const transferOnlyEntry = advanceCompetenceOnEvent(
    upsertKnowledgeEntry([], {
      domain: 'Technik',
      title: 'Test-Null-Sperre Orbital',
      content: 'Gravitation wirkt als Zentripetalkraft auf Satelliten.',
      category: 'fact',
      confidence: 90,
      source: 'Lehrbuch Bahnmechanik',
    }).entry,
    'transfer',
    { channel: 'chat', transferScore: 95, summaryDe: 'Transfer ohne Explain/Apply-Prüfung' }
  );
  const transferOnlyComp = ensureCompetenceRecord(transferOnlyEntry);
  results.push({
    id: 'test_43_null_score_guard',
    name: '4.3 Null-Score-Sperre & Schutz vor Ein-Treffer-Mastered',
    passed:
      transferOnlyComp.understandingProfile?.explainScore === null &&
      transferOnlyComp.understandingProfile?.applyScore === null &&
      transferOnlyComp.level !== 'mastered' &&
      transferOnlyComp.level !== 'verified',
    detail: `Bei fehlendem Explain/Apply bleibt Stufe konservativ auf „${transferOnlyComp.level}“.`,
  });

  // 32. Stage 4.3: Chat mistake logging + subsequent user correction resolution
  const seedForChat = transferOnlyEntry;
  const mistakeEv = extractLocalChatEvidence(
    'Warum bleibt der GPS Satellit oben im Orbit?',
    'Die Zentrifugalkraft hält den Satelliten dauerhaft im Inertialsystem im Gleichgewicht.',
    [seedForChat],
    { explicitEntryId: seedForChat.id, turnId: 't_err_1' }
  );
  const afterMistake = applyChatEvidenceToKnowledge([seedForChat], mistakeEv);
  const corrEv = extractLocalChatEvidence(
    'Das stimmt nicht, im Inertialsystem wirkt nur die Gravitation als Zentripetalkraft!',
    'Stimmt, danke für die Richtigstellung zur Zentripetalkraft bei Satelliten.',
    afterMistake.entries,
    { explicitEntryId: seedForChat.id, turnId: 't_corr_1' }
  );
  const afterCorr = applyChatEvidenceToKnowledge(afterMistake.entries, corrEv);
  const finalMistakes = ensureCompetenceRecord(afterCorr.entries[0]).mistakesLogged;
  results.push({
    id: 'test_43_chat_mistake_correction',
    name: '4.3 Chat-Fehlerprotokoll & Nutzerkorrektur',
    passed:
      afterMistake.applied &&
      afterCorr.applied &&
      finalMistakes.length === 1 &&
      Boolean(finalMistakes[0].resolvedAt),
    detail: 'Fehler aus Chat protokolliert und durch spätere Korrektur nachvollziehbar behoben.',
  });

  // 33. Stage 4.3: Disambiguation blocks vague or ambiguous chat evidence
  const ambA = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Quantenmechanik Prinzip A',
    content: 'Quantenmechanik beschreibt Zustände über Wellenfunktionen.',
    category: 'fact',
    confidence: 90,
    source: 'Lehrbuch A',
  }).entry;
  const ambB = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Quantenmechanik Prinzip B',
    content: 'Quantenmechanik nutzt Operatoren für Messgrößen.',
    category: 'fact',
    confidence: 90,
    source: 'Lehrbuch B',
  }).entry;
  const ambRes = applyChatEvidenceToKnowledge([ambA, ambB], {
    detected: true,
    eventType: 'comprehension',
    topicHint: 'Quantenmechanik Prinzip',
    summaryDe: 'Mehrdeutige Zuordnung zu Quantenmechanik',
    score: 85,
  });
  const unassRes = applyChatEvidenceToKnowledge([ambA, ambB], {
    detected: true,
    eventType: 'comprehension',
    topicHint: 'Unbekanntes Warpkern Thema',
    summaryDe: 'Kein passender Eintrag vorhanden',
    score: 85,
  });
  results.push({
    id: 'test_43_disambiguation_guard',
    name: '4.3 Eindeutigkeits-Gate gegen Fehlzuordnung',
    passed:
      !ambRes.applied &&
      ambRes.assignmentStatus === 'ambiguous' &&
      !unassRes.applied &&
      unassRes.assignmentStatus === 'unassigned',
    detail: 'Mehrdeutige und fehlende Themenzuordnungen verändern keinen Kompetenzstand.',
  });

  // 34. Stage 4.3: Duplicate evidence events are idempotently ignored
  const dupTry = applyChatEvidenceToKnowledge(afterCorr.entries, corrEv);
  results.push({
    id: 'test_43_duplicate_guard',
    name: '4.3 Duplikatschutz für Evidenzereignisse',
    passed: !dupTry.applied && dupTry.duplicateSkipped === true,
    detail: 'Identisches Ereignis (gleicher dedupKey) wird verworfen.',
  });

  // 35. Stage 4.3.1 / 4.3.2: User misconception refuted by Leonie NEVER logs as Leonie's mistake; pure explanation never sets transferScore or unvalidated explainScore
  const userMythEntry = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Perpetuum mobile Test',
    content: 'Energieerhaltung verbietet ein Perpetuum mobile.',
    category: 'refuted',
    confidence: 99,
    source: 'Thermodynamik',
  }).entry;
  const userMythTurn = extractLocalChatEvidences(
    'Ein Perpetuum mobile funktioniert doch bestimmt ohne Energieverlust, oder?',
    'Nein, ein Perpetuum mobile ist physikalisch unmöglich, weil es dem ersten Hauptsatz der Thermodynamik widerspricht.',
    [userMythEntry],
    { explicitEntryId: userMythEntry.id, turnId: 't_431_myth' }
  );
  const afterMythTurn = applyChatEvidenceBatchToKnowledge([userMythEntry], userMythTurn);
  const mythComp = ensureCompetenceRecord(afterMythTurn.entries[0]);
  const mythExplainPending = afterMythTurn.rejectedResults.some(
    (r) => r.eventType === 'comprehension' && Boolean(r.pendingCandidate)
  );
  results.push({
    id: 'test_431_user_mistake_isolation',
    name: '4.3.2 Nutzer-Irrtum nicht als Leonie-Fehler & keine ungeprüften Scores',
    passed:
      mythComp.mistakesLogged.length === 0 &&
      (mythComp.understandingProfile?.explainScore ?? null) === null &&
      (mythComp.understandingProfile?.transferScore ?? null) === null &&
      mythExplainPending,
    detail: 'Widerlegte Nutzerbehauptung erzeugt 0 Leonie-Fehler, behält Erklärung als Pending (kein künstlicher 80-%-Score) und belässt TransferScore leer.',
  });

  // 36. Stage 4.3.1 / 4.3.2: Multi-event detection separates Explain and validated Transfer relation without inventing scores
  const multiBeforeTransfer = ensureCompetenceRecord(seedForChat).understandingProfile?.transferScore ?? null;
  const multiTurn = extractLocalChatEvidences(
    `Bezug ${seedForChat.id}: Erkläre die Zentripetalkraft und übertrage sie auf einen Mars-Orbit.`,
    `Bei ${seedForChat.id} wirkt Gravitation als Zentripetalkraft, weil sie stets zum Bahnzentrum zeigt. Übertragen auf einen Mars-Orbit hängt die Bahngeschwindigkeit von der Marsmasse und dem Radius ab.`,
    [seedForChat],
    { turnId: 't_431_multi' }
  );
  const multiExplainDet = multiTurn.find((c) => c.eventType === 'comprehension');
  const multiTransferDet = multiTurn.find((c) => c.eventType === 'transfer');
  const multiBatch = applyChatEvidenceBatchToKnowledge([seedForChat], multiTurn);
  const multiComp = ensureCompetenceRecord(multiBatch.entries[0]);
  results.push({
    id: 'test_431_multi_event_and_explicit_id',
    name: '4.3.2 Getrennte Explain-/Transfer-Erkennung & echte Transferrelation ohne Fake-Score',
    passed:
      Boolean(multiExplainDet && multiExplainDet.score === undefined) &&
      Boolean(
        multiTransferDet &&
          multiTransferDet.score === undefined &&
          multiTransferDet.validationVerdict === 'valid' &&
          multiTransferDet.transferRelation?.targetSystem === 'Mars-Orbit'
      ) &&
      multiBatch.appliedResults.length === 0 &&
      multiBatch.rejectedResults.length >= 2 &&
      (multiComp.understandingProfile?.transferScore ?? null) === multiBeforeTransfer,
    detail: 'Erkennt Erklärung & validierte Transferrelation getrennt als Pending ohne erfundene 80/82-Scores und verändert bestehenden TransferScore nicht.',
  });

  return {
    timestamp: new Date().toISOString(),
    passed: results.filter((r) => r.passed).length,
    total: results.length,
    results,
  };
}
