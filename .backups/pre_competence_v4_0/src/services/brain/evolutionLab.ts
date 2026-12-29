import type {
  BrainVersionMeta,
  CapabilityReport,
  EvolutionChangeProposal,
  EvolutionScope,
  KnowledgeDomain,
  KnowledgeEntry,
  LearningErrorRecord,
  LearningTask,
  ModuleCapabilityMetric,
  QuizRecord,
  SelfTestReport,
} from '../../types/brain';
import { KNOWLEDGE_DOMAINS } from '../../types/brain';
import { createBrainId } from './knowledgeStore';
import { buildImpactAssessment, buildSandboxContract } from './benchmarkSuite';

export interface ModulePolicyEntry {
  moduleName: string;
  scope: EvolutionScope;
  description: string;
  stage2Editable: false;
}

// Approval & Core Guard Policy:
// In Stage 2.0 ALL modules are strictly read-only for autonomous code modification.
// Long-term (2.5/3.0), full analysis & sandbox development apply broadly, while
// production apply always requires explicit human approval and rollback protection.
export const MODULE_POLICY_REGISTRY: ModulePolicyEntry[] = [
  {
    moduleName: 'Logik- & Widerspruchsanalyse',
    scope: 'brain-module',
    description: 'Erkennung von Fachgebieten, Ursache-Wirkung, Widersprüchen und fehlenden Infos.',
    stage2Editable: false,
  },
  {
    moduleName: 'Wissensspeicher & Quellen-Gate',
    scope: 'brain-module',
    description: 'Trennung der 5 Wahrheitskategorien, Verknüpfungen und Promotion-Sperre.',
    stage2Editable: false,
  },
  {
    moduleName: 'Lernplaner & Langzeitlernen',
    scope: 'brain-module',
    description: 'Priorisierung, Duplikatschutz, Tagesbudget und Spaced-Repetition-Intervalle.',
    stage2Editable: false,
  },
  {
    moduleName: 'Lernkontrolle & Verständnistests',
    scope: 'brain-module',
    description: 'Quiz-Erzeugung, Auswertung, Fehleranalyse und Korrekturaufgaben.',
    stage2Editable: false,
  },
  {
    moduleName: 'Chat- & Server-Endpunkte',
    scope: 'app-module',
    description: 'SSE-Streaming, Timeout-Budget und Prüfendpunkte /api/brain/*.',
    stage2Editable: false,
  },
  {
    moduleName: 'Persönlichkeit, Stimme & Erinnerungen',
    scope: 'core-guarded',
    description: 'Leonies Identität, Sprachmodus, persönliche Nutzererinnerungen, Chats & Design.',
    stage2Editable: false,
  },
  {
    moduleName: 'Sicherheitswächter & Backup/Rollback',
    scope: 'core-guarded',
    description: 'Schnappschüsse, Export/Import, Selbsttests und Freigabe-Schranken.',
    stage2Editable: false,
  },
];

export function computePolicyChecksum(): string {
  const payload = JSON.stringify(MODULE_POLICY_REGISTRY);
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildBrainVersionMeta(
  lastStableSnapshotId: string | undefined,
  evolutionProposals: EvolutionChangeProposal[]
): BrainVersionMeta {
  return {
    schemaVersion: '3.5.0',
    policyChecksum: computePolicyChecksum(),
    stage: '3.5-sandbox-isolated-readonly',
    lastStableSnapshotId,
    activeProposalCount: evolutionProposals.filter(
      (p) => p.lifecycleStage !== 'rejected' && p.lifecycleStage !== 'applied'
    ).length,
    updatedAt: new Date().toISOString(),
  };
}

export function analyzeCapabilities(
  knowledge: KnowledgeEntry[],
  tasks: LearningTask[],
  errors: LearningErrorRecord[],
  quizzes: QuizRecord[],
  lastSelfTest: SelfTestReport | null
): CapabilityReport {
  const domainStats = KNOWLEDGE_DOMAINS.map((domain) => {
    const entries = knowledge.filter((e) => e.domain === domain);
    const verified = entries.filter((e) => e.status === 'verified').length;
    return { domain, count: entries.length, verified };
  });

  const weakDomains: KnowledgeDomain[] = domainStats
    .filter((d) => d.verified < 2 || d.count < 2)
    .map((d) => d.domain);

  const persistentGapCount = tasks.filter((t) => t.persistentGap).length;
  const completedQuizzes = quizzes.length;
  const passedQuizzes = quizzes.filter((q) => q.outcome === 'passed').length;
  const quizPassRate =
    completedQuizzes > 0 ? Math.round((passedQuizzes / completedQuizzes) * 100) : null;

  const verifiedCount = knowledge.filter((e) => e.status === 'verified').length;
  const verifiedRatio = knowledge.length > 0 ? Math.round((verifiedCount / knowledge.length) * 100) : 0;

  const linkedCount = knowledge.filter((e) => e.relatedIds.length > 0).length;
  const linkRatio = knowledge.length > 0 ? Math.round((linkedCount / knowledge.length) * 100) : 0;

  const selfTestRatio = lastSelfTest
    ? `${lastSelfTest.passed}/${lastSelfTest.total}`
    : 'noch nicht ausgeführt';

  const modules: ModuleCapabilityMetric[] = [
    {
      moduleName: 'Wissensbasis & Wahrheitstrennung',
      scope: 'brain-module',
      status: weakDomains.length === 0 ? 'healthy' : 'needs-attention',
      summary:
        weakDomains.length === 0
          ? 'Alle 8 Fachgebiete sind solide belegt.'
          : `${weakDomains.length} Fachgebiet(e) mit dünner verifizierter Basis (${weakDomains.join(', ')}).`,
      metricValue: `${verifiedRatio} % verifiziert`,
    },
    {
      moduleName: 'Wissensverknüpfung',
      scope: 'brain-module',
      status: linkRatio >= 50 ? 'healthy' : 'needs-attention',
      summary: `${linkedCount} von ${knowledge.length} Einträgen sind mit verwandtem Wissen verknüpft.`,
      metricValue: `${linkRatio} % vernetzt`,
    },
    {
      moduleName: 'Lernplanung & Lücken-Verarbeitung',
      scope: 'brain-module',
      status: persistentGapCount === 0 ? 'healthy' : 'needs-attention',
      summary:
        persistentGapCount === 0
          ? 'Keine dauerhaft ungelösten Wissenslücken offen.'
          : `${persistentGapCount} hartnäckige Wissenslücke(n) nach wiederholten Fehlversuchen offen.`,
      metricValue: `${tasks.filter((t) => t.status === 'queued').length} offen`,
    },
    {
      moduleName: 'Verständnis- & Wissenstests',
      scope: 'brain-module',
      status:
        quizPassRate === null
          ? 'limited'
          : quizPassRate >= 70
            ? 'healthy'
            : 'needs-attention',
      summary:
        quizPassRate === null
          ? 'Noch keine echten Verständnistests durchgeführt.'
          : `${passedQuizzes} von ${completedQuizzes} Tests bestanden.`,
      metricValue: quizPassRate === null ? '0 Tests' : `${quizPassRate} % bestanden`,
    },
    {
      moduleName: 'Fehleranalyse & Selbsttests',
      scope: 'core-guarded',
      status:
        !lastSelfTest || lastSelfTest.passed === lastSelfTest.total ? 'healthy' : 'needs-attention',
      summary: `${errors.length} dokumentierte Lernfehler · Letzter Selbsttest: ${selfTestRatio}.`,
      metricValue: selfTestRatio,
    },
  ];

  const strengths: string[] = [];
  if (verifiedRatio >= 40) strengths.push('Strikte Trennung zwischen Fakten, Annahmen, Hypothesen und widerlegten Aussagen.');
  if (linkRatio >= 40) strengths.push('Automatische bidirektionale Verknüpfung zwischen verwandten Einträgen aktiv.');
  if (lastSelfTest && lastSelfTest.passed === lastSelfTest.total) {
    strengths.push(`Alle ${lastSelfTest.total} automatisierten lokalen Selbsttests bestanden.`);
  }
  if (strengths.length === 0) strengths.push('Grundstruktur & Sicherheitswächter betriebsbereit.');

  const limitations: string[] = [
    'In Stufe 2.0 kein autonomer Schreibzugriff auf produktiven Programmcode (Architektur für spätere Sandbox vorbereitet).',
    'Kein Hintergrund-Daemon im geschlossenen Browser/iOS-PWA — Lernzyklen laufen kontrolliert im Vordergrund.',
  ];
  if (weakDomains.length > 0) {
    limitations.push(`Geringe verifizierte Tiefe in: ${weakDomains.join(', ')}.`);
  }
  if (persistentGapCount > 0) {
    limitations.push(`${persistentGapCount} Wissenslücke(n) konnten bisher nicht erfolgreich geschlossen werden.`);
  }
  if (completedQuizzes === 0) {
    limitations.push('Wissensfestigung wurde noch nicht durch reale Verständnistests belegt.');
  }

  return {
    generatedAt: new Date().toISOString(),
    modules,
    weakDomains,
    persistentGapCount,
    quizPassRate,
    strengths,
    limitations,
  };
}

export function createEvolutionProposal(input: {
  title: string;
  description: string;
  area: EvolutionChangeProposal['area'];
  targetModule: string;
  scope: EvolutionScope;
  riskLevel: EvolutionChangeProposal['riskLevel'];
  evidence: string;
  patchOutline: string;
  acceptanceCriteria: string[];
  baselineTestsPassed: number;
  baselineTestsTotal: number;
  rollbackSnapshotId?: string;
}): EvolutionChangeProposal {
  const now = new Date().toISOString();
  const id = createBrainId('evo');
  return {
    id,
    title: input.title.trim().slice(0, 140),
    description: input.description.trim().slice(0, 420),
    area: input.area,
    targetModule: input.targetModule.trim().slice(0, 100),
    scope: input.scope,
    riskLevel: input.riskLevel,
    lifecycleStage: 'proposed',
    evidence: input.evidence.trim().slice(0, 320),
    patchOutline: input.patchOutline.trim().slice(0, 600),
    repairIterations: 0,
    acceptanceCriteria: input.acceptanceCriteria.slice(0, 6),
    comparison: {
      baselineTestsPassed: input.baselineTestsPassed,
      baselineTestsTotal: input.baselineTestsTotal,
      candidateTestsPassed: null,
      candidateTestsTotal: null,
      latencyDeltaMs: null,
      regressions: [],
      verdict: 'pending-sandbox',
    },
    requiresExplicitApproval: true,
    extraIntegrityCheck: input.scope === 'core-guarded',
    rollbackSnapshotId: input.rollbackSnapshotId,
    stage2ReadOnly: true,
    impact: buildImpactAssessment({
      targetModule: input.targetModule.trim().slice(0, 100),
      scope: input.scope,
      riskLevel: input.riskLevel,
      expectedBenefit: input.description.trim(),
      rollbackSnapshotId: input.rollbackSnapshotId,
    }),
    sandboxContract: buildSandboxContract(
      id,
      input.targetModule.trim().slice(0, 100),
      input.rollbackSnapshotId
    ),
    createdAt: now,
    updatedAt: now,
  };
}

export function generateCapabilityProposals(
  report: CapabilityReport,
  existing: EvolutionChangeProposal[],
  lastSelfTest: SelfTestReport | null,
  rollbackSnapshotId?: string
): EvolutionChangeProposal[] {
  const created: EvolutionChangeProposal[] = [];
  const basePassed = lastSelfTest?.passed ?? 0;
  const baseTotal = lastSelfTest?.total ?? 0;

  const hasTitle = (title: string) =>
    existing.some((p) => p.title.toLowerCase() === title.toLowerCase());

  if (report.weakDomains.length > 0) {
    const title = `Wissenstiefe stärken: ${report.weakDomains.slice(0, 3).join(', ')}`;
    if (!hasTitle(title)) {
      created.push(
        createEvolutionProposal({
          title,
          description:
            'Gezielte Lernaufgaben und geprüfte Einträge für unterbesetzte Fachgebiete aufbauen, ohne bestehendes Wissen zu überschreiben.',
          area: 'Wissen',
          targetModule: 'Wissensspeicher & Quellen-Gate',
          scope: 'brain-module',
          riskLevel: 'low',
          evidence: `Geringe verifizierte Abdeckung in: ${report.weakDomains.join(', ')}.`,
          patchOutline:
            'Künftiger Sandbox-Entwurf: Erweiterung kuratierter Prüffragen und Fachbegriffe für schwache Gebiete; in Stufe 2.0 nur als Lernplan vorbereitet.',
          acceptanceCriteria: [
            'Mindestens 2 verifizierte Einträge je schwachem Fachgebiet.',
            'Keine Verletzung der Wahrheitskategorien oder des Promotion-Gates.',
            'Keine Regression in bestehenden Selbsttests.',
          ],
          baselineTestsPassed: basePassed,
          baselineTestsTotal: baseTotal,
          rollbackSnapshotId,
        })
      );
    }
  }

  if (report.persistentGapCount > 0) {
    const title = 'Such- & Rückfallstrategie für hartnäckige Wissenslücken verbessern';
    if (!hasTitle(title)) {
      created.push(
        createEvolutionProposal({
          title,
          description:
            'Wiederkehrend fehlgeschlagene Lernaufgaben benötigen bessere Quellenaufteilung und klare Zerlegung in Teilfragen.',
          area: 'Lernen',
          targetModule: 'Lernplaner & Langzeitlernen',
          scope: 'brain-module',
          riskLevel: 'medium',
          evidence: `${report.persistentGapCount} Aufgabe(n) nach mindestens 2 Versuchen weiter als hartnäckige Lücke markiert.`,
          patchOutline:
            'Künftiger Sandbox-Entwurf: Automatische Zerlegung komplexer Lernfragen in 2 kleinere Teilfragen mit separatem Budget-Limit.',
          acceptanceCriteria: [
            'Mindestens 1 zuvor fehlgeschlagene Lücke wird ohne Timeout gelöst.',
            'Tagesbudget-Obergrenze bleibt strikt eingehalten.',
            'Keine doppelten Lernaufgaben erzeugt.',
          ],
          baselineTestsPassed: basePassed,
          baselineTestsTotal: baseTotal,
          rollbackSnapshotId,
        })
      );
    }
  }

  if (report.quizPassRate === null || report.quizPassRate < 70) {
    const title = 'Verständnisprüfung & Fehlerkorrektur-Schleife vertiefen';
    if (!hasTitle(title)) {
      created.push(
        createEvolutionProposal({
          title,
          description:
            'Mehr regelmäßige Verständnistests mit gezielten Gegenbeispielen durchführen, um echtes Wissen von Auswendiglernen zu trennen.',
          area: 'Lernen',
          targetModule: 'Lernkontrolle & Verständnistests',
          scope: 'brain-module',
          riskLevel: 'low',
          evidence:
            report.quizPassRate === null
              ? 'Bisher wurden noch keine Verständnistests abgeschlossen.'
              : `Aktuelle Bestehensquote liegt bei ${report.quizPassRate} %.`,
          patchOutline:
            'Künftiger Sandbox-Entwurf: Adaptive Fragetypen (Anwendungsfall, Widerspruchserkennung) mit objektivem Bewertungsrubrum.',
          acceptanceCriteria: [
            'Mindestens 70 % Bestehensquote über 5 reale Tests.',
            'Fehlgeschlagene Tests erzeugen verlässlich einen Korrektur-Eintrag.',
          ],
          baselineTestsPassed: basePassed,
          baselineTestsTotal: baseTotal,
          rollbackSnapshotId,
        })
      );
    }
  }

  // Long-term sandbox pipeline readiness proposal
  const sandboxTitle = 'Isolierte Sandbox-Testumgebung (Stufe 2.5) vorbereiten';
  if (!hasTitle(sandboxTitle)) {
    created.push(
      createEvolutionProposal({
        title: sandboxTitle,
        description:
          'Separaten Testbereich für zukünftige Patch-Entwürfe, automatisierte Testläufe, Fehlerbehebungs-Runden und Vorher-Nachher-Vergleiche anbinden.',
        area: 'Schutz',
        targetModule: 'Sicherheitswächter & Backup/Rollback',
        scope: 'core-guarded',
        riskLevel: 'high',
        evidence: 'Aktuelle Stufe 2.0 arbeitet ausschließlich lesend/planend ohne Code-Ausführung.',
        patchOutline:
          'Vorbereitung für Stufe 2.5: Definierte Patch-Container, Sandbox-Runner-Schnittstelle, Vergleichsbericht (Baseline vs. Kandidat), Pflicht-Backup & Rollback vor Freigabe.',
        acceptanceCriteria: [
          'Sandbox hat keinen Schreibzugriff auf Produktionsdateien oder echte Erinnerungen.',
          'Jeder Patch durchläuft automatisierte Tests und liefert ein ComparisonReport-Delta.',
          'Übernahme in Produktion erst nach ausdrücklicher Freigabe.',
        ],
        baselineTestsPassed: basePassed,
        baselineTestsTotal: baseTotal,
        rollbackSnapshotId,
      })
    );
  }

  return created;
}
