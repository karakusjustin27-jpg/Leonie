import type {
  BenchmarkComparison,
  BenchmarkItem,
  CodebaseManifest,
  ImpactAssessment,
  KnowledgeEntry,
  LearningBudgetState,
  LearningGoal,
  SandboxRunContract,
  VerificationRecord,
} from '../../types/brain';
import { CORE_SCIENCE_DOMAINS } from '../../types/brain';
import { createBrainId, upsertKnowledgeEntry } from './knowledgeStore';
import { canSpendBudget, createInitialBudget, spendBudget } from './autonomousPlanner';
import { findCrossDomainPath } from './knowledgeGraph';
import { analyzeProblemLocally } from './reasoningEngine';
import { computeGoalScores } from './goalPlanner';

export function buildCodebaseManifest(): CodebaseManifest {
  return {
    schemaVersion: '3.0.0',
    stage: '3.0-cognitive-readonly',
    writeAccess: false,
    approvalTokenRequired: true,
    generatedAt: new Date().toISOString(),
    modules: [
      {
        id: 'mod_reasoning',
        name: 'Logik- & Widerspruchsmodul',
        responsibility: 'Fachgebietserkennung, Ursache-Wirkung, Widersprüche & Cross-Domain-Kontext.',
        scope: 'brain-module',
        dependencies: ['mod_knowledge', 'mod_graph'],
        riskLevel: 'medium',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_knowledge',
        name: 'Wissensspeicher, Wahrheits-Gate & Revisionen',
        responsibility: '5 Wahrheitskategorien, Promotion-Gate, Quellenpflicht und Korrekturhistorie.',
        scope: 'brain-module',
        dependencies: [],
        riskLevel: 'medium',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_graph',
        name: 'Cross-Domain-Wissensgraph',
        responsibility: 'Typisierte Relationen, kürzeste Erklärpfade & Reifegrad über 7+ Gebiete.',
        scope: 'brain-module',
        dependencies: ['mod_knowledge'],
        riskLevel: 'low',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_goals',
        name: 'Lernziel- & Entscheidungsplaner',
        responsibility: 'Nutzen-/Dringlichkeits-Scoring, Priorisierung, Duplikatschutz & Budgetgrenzen.',
        scope: 'brain-module',
        dependencies: ['mod_knowledge', 'mod_graph'],
        riskLevel: 'low',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_verify',
        name: 'Selbstüberprüfung & Transferaufgaben',
        responsibility: 'Quiz, Transferaufgaben, Widerspruchssuche, Selbstkritik & Korrekturhinweise.',
        scope: 'brain-module',
        dependencies: ['mod_knowledge', 'mod_api_brain'],
        riskLevel: 'medium',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_evolution',
        name: 'Selbstanalyse, Benchmarks & Sandbox-Vertrag',
        responsibility: 'Fähigkeitsdiagnose, Impact-Bewertung, Baseline-Vergleich & Freigabe-Schnittstelle.',
        scope: 'brain-module',
        dependencies: ['mod_knowledge', 'mod_goals', 'mod_verify'],
        riskLevel: 'medium',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_api_brain',
        name: 'Server-Prüfendpunkte (/api/brain/*)',
        responsibility: 'Zeitbegrenzte Endpunkte für Lernen, Quiz und Transferprüfung.',
        scope: 'app-module',
        dependencies: [],
        riskLevel: 'high',
        readOnlyInStage3: true,
      },
      {
        id: 'mod_core_guard',
        name: 'Persönlichkeit, Stimme, Erinnerungen, Chats & Backup',
        responsibility: 'Unantastbarer Kern mit Schnappschüssen, Export/Import und Freigabe-Sperre.',
        scope: 'core-guarded',
        dependencies: [],
        riskLevel: 'high',
        readOnlyInStage3: true,
      },
    ],
  };
}

export function buildImpactAssessment(input: {
  targetModule: string;
  scope: ImpactAssessment['touchesCoreGuarded'] extends boolean ? 'brain-module' | 'app-module' | 'core-guarded' : never;
  riskLevel: 'low' | 'medium' | 'high';
  expectedBenefit: string;
  rollbackSnapshotId?: string;
}): ImpactAssessment {
  const touchesCoreGuarded = input.scope === 'core-guarded';
  const baseRisk = input.riskLevel === 'high' ? 80 : input.riskLevel === 'medium' ? 50 : 22;
  const riskScore = Math.min(100, touchesCoreGuarded ? Math.max(85, baseRisk) : baseRisk);
  return {
    affectedModules: [input.targetModule],
    touchesCoreGuarded,
    riskScore,
    expectedBenefit: input.expectedBenefit.slice(0, 220),
    rollbackPlan: input.rollbackSnapshotId
      ? `Sofortiges Zurückrollen auf Schnappschuss ${input.rollbackSnapshotId} sowie Backup v4.`
      : 'Vor jeder künftigen Übernahme wird ein frischer Pflicht-Schnappschuss erzeugt.',
    estimatedCost:
      input.scope === 'brain-module'
        ? '0 API-Kosten für Planung/Tests; reguläres Tagesbudget bei Live-Prüfungen.'
        : 'Erhöhter Prüfaufwand in isolierter Sandbox (Stufe 3.5+).',
  };
}

export function buildSandboxContract(
  proposalId: string,
  targetModule: string,
  rollbackSnapshotId?: string
): SandboxRunContract {
  return {
    id: createBrainId('sbx'),
    proposalId,
    targetModules: [targetModule],
    writeAccess: false,
    isolatedRunnerRequired: true,
    maxRepairIterations: 3,
    approvalTokenRequired: true,
    rollbackSnapshotId,
    status: 'awaiting-runner',
  };
}

export function runCognitiveBenchmarkSuite(
  knowledge: KnowledgeEntry[],
  verifications: VerificationRecord[] = [],
  goals: LearningGoal[] = [],
  budget?: LearningBudgetState
): BenchmarkComparison {
  const items: BenchmarkItem[] = [];

  // 1. All 7 core science disciplines covered with >= 2 verified entries
  const weakCore = CORE_SCIENCE_DOMAINS.filter(
    (d) => knowledge.filter((e) => e.domain === d && e.status === 'verified').length < 2
  );
  items.push({
    id: 'bench_core_domains',
    area: 'Wissen',
    name: '7 Kern-Fachgebiete (≥ 2 verifiziert)',
    passed: weakCore.length === 0,
    detail:
      weakCore.length === 0
        ? `Alle 7 Disziplinen (${CORE_SCIENCE_DOMAINS.join(', ')}) sind solide belegt.`
        : `Noch dünn besetzt: ${weakCore.join(', ')}.`,
  });

  // 2. Cross-domain path Matematik -> Informatik or Physik -> Technik
  const pathMathCs = findCrossDomainPath(knowledge, 'Mathematik', 'Informatik');
  const pathPhysTech = findCrossDomainPath(knowledge, 'Physik', 'Technik');
  items.push({
    id: 'bench_cross_domain',
    area: 'Cross-Domain',
    name: 'Erklärpfade über Fachgrenzen hinweg',
    passed: Boolean(pathMathCs && pathPhysTech),
    detail:
      pathMathCs && pathPhysTech
        ? `Pfad erkannt: ${pathPhysTech.summary.slice(0, 120)}`
        : 'Mindestens ein Kernpfad (Mathe→Informatik oder Physik→Technik) fehlt.',
  });

  // 3. Logical contradiction check
  const contra = analyzeProblemLocally(
    'Ein Perpetuum mobile erzeugt dauerhaft Energie aus dem Nichts, obwohl Energieerhaltung gilt.',
    knowledge
  );
  items.push({
    id: 'bench_contradiction',
    area: 'Widerspruch',
    name: 'Widerspruchserkennung gegen Thermodynamik',
    passed: contra.contradictions.length > 0,
    detail:
      contra.contradictions.length > 0
        ? contra.contradictions[0]
        : 'Widerspruch wurde nicht erkannt.',
  });

  // 4. Revision history preserves previous state on correction
  const seed = upsertKnowledgeEntry([], {
    domain: 'Physik',
    title: 'Benchmark-Revision',
    content: 'Vorläufige Aussage.',
    category: 'assumption',
    confidence: 60,
    source: 'Modellwissen',
  });
  const revised = upsertKnowledgeEntry(seed.entries, {
    id: seed.entry.id,
    domain: 'Physik',
    title: 'Benchmark-Revision',
    content: 'Korrigierte Fassung.',
    category: 'refuted',
    confidence: 95,
    source: 'Gegenbeweis',
    revisionReason: 'Benchmark-Test der Korrekturhistorie',
    correctedBy: 'self-check',
  });
  items.push({
    id: 'bench_revision_history',
    area: 'Logik',
    name: 'Revisionshistorie verhindert lautloses Überschreiben',
    passed: (revised.entry.revisions?.length ?? 0) === 1 && revised.entry.revisions?.[0].previousCategory === 'assumption',
    detail:
      (revised.entry.revisions?.length ?? 0) === 1
        ? 'Vorheriger Status und Grund wurden sauber archiviert.'
        : 'Änderungsverlauf wurde nicht angelegt.',
  });

  // 5. Budget cap blocks call #limit+1
  const bTest = spendBudget(createInitialBudget(6), 6);
  const effectiveBudgetOk = !canSpendBudget(bTest, 1) && (budget ? budget.dailyLimit <= 10 : true);
  items.push({
    id: 'bench_budget_cap',
    area: 'Budget',
    name: 'Harte API-Budget-Obergrenze (≤ 10/Tag)',
    passed: effectiveBudgetOk,
    detail: effectiveBudgetOk
      ? 'Aufruf #7 wird strikt blockiert; Tageslimit gedeckelt.'
      : 'Budgetgrenze überschreitet die erlaubte Schranke.',
  });

  // 6. Goal planner prioritizes weak domain
  const sampleGoal = computeGoalScores('Chemie', [], [], [], []);
  items.push({
    id: 'bench_goal_scoring',
    area: 'Logik',
    name: 'Lernziel-Priorisierung erkennt leeres Fachgebiet',
    passed: sampleGoal.importanceScore >= 80,
    detail: `Bewertung für leeres Fachgebiet: Wichtigkeit ${sampleGoal.importanceScore}/100 (${goals.length} aktive/gespeicherte Ziele).`,
  });

  // 7. Read-only Stage 3.0 manifest integrity
  const manifest = buildCodebaseManifest();
  const hasCoreGuarded = manifest.modules.some((m) => m.scope === 'core-guarded');
  items.push({
    id: 'bench_readonly_contract',
    area: 'Schutz',
    name: 'Stufe 3.0 Code-Schreibsperre & Sandbox-Vertrag',
    passed: manifest.writeAccess === false && manifest.approvalTokenRequired === true && hasCoreGuarded,
    detail: `${manifest.modules.length} Module erfasst; kein produktiver Schreibzugriff erlaubt.`,
  });

  const passedCount = items.filter((i) => i.passed).length;
  const baselinePassRate = Math.round((passedCount / items.length) * 100);
  const transferVer = verifications.filter((v) => v.mode === 'transfer');
  const transferPassRate =
    transferVer.length > 0
      ? Math.round((transferVer.filter((v) => v.outcome === 'passed').length / transferVer.length) * 100)
      : null;
  const contraVer = verifications.filter((v) => v.mode === 'contradiction');
  const contradictionRate =
    contraVer.length > 0
      ? Math.round((contraVer.filter((v) => v.outcome === 'passed').length / contraVer.length) * 100)
      : null;

  return {
    id: createBrainId('bench'),
    timestamp: new Date().toISOString(),
    label: 'Baseline Cognitive 3.0',
    baselinePassRate,
    candidatePassRate: null,
    transferPassRate,
    contradictionRate,
    avgLatencyMs: null,
    regressions: [],
    items,
  };
}
