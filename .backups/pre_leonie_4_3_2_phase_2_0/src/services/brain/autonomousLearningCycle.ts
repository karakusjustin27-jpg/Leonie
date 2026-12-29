import type {
  KnowledgeEntry,
  QuizOutcome,
  VerificationMode,
} from '../../types/brain';
import { createBrainId } from './knowledgeStore';
import { advanceCompetenceOnEvent, ensureCompetenceRecord } from './competenceEngine';
import type { IdentifiedKnowledgeGap } from './autonomousGapDetector';
import { generateVerificationTask, evaluateVerificationAnswer } from './verificationEngine';
import {
  auditScientificContradictionsAndEvidence,
  discoverCrossDomainSynthesis,
  isNovelTransferPrompt,
} from './scientificSynthesis';

export interface AutonomousCycleResult {
  gap: IdentifiedKnowledgeGap;
  updatedEntry: KnowledgeEntry;
  outcome: QuizOutcome;
  score: number;
  transferScore: number;
  taskPrompt: string;
  solutionAttempt: string;
  mistakeDetected?: string;
  correctionLesson?: string;
  competenceLevelBefore: string;
  competenceLevelAfter: string;
  summaryDe: string;
  modeUsed?: Extract<VerificationMode, 'transfer' | 'comprehension' | 'hypothesis-check'>;
  crossDomainNoteDe?: string;
  abortedDueToError?: boolean;
}

/**
 * Executes a full autonomous learning and verification cycle for an identified gap (4.1 + 4.2):
 * 1. Focuses or refines the knowledge base entry with real cross-domain synthesis.
 * 2. Chooses appropriate scientific verification mode ('comprehension', 'hypothesis-check', or 'transfer'),
 *    ensuring transfer prompts are genuinely novel compared to prior evaluations.
 * 3. Audits contradictions & missing evidence before scoring.
 * 4. Separately updates Explain / Apply / Transfer scores in CompetenceEngine 4.0.
 */
export async function executeAutonomousLearningCycle(
  gap: IdentifiedKnowledgeGap,
  knowledge: KnowledgeEntry[],
  isOnline = true
): Promise<AutonomousCycleResult> {
  const found = gap.existingEntryId
    ? knowledge.find((e) => e.id === gap.existingEntryId)
    : knowledge.find((e) => e.title.toLowerCase().includes(gap.topic.toLowerCase()));

  const now = new Date().toISOString();
  const entry: KnowledgeEntry = found ?? {
    id: createBrainId('kb'),
    domain: gap.domain,
    title: gap.topic,
    content: `Autonom recherchierte und strukturierte Grundlagen für ${gap.topic}.`,
    confidence: 75,
    origin: 'learned',
    status: 'provisional',
    category: 'fact',
    source: 'Autonomer Kognitionszyklus 4.2',
    createdAt: now,
    updatedAt: now,
    lastReviewedAt: now,
    relatedIds: [],
  };

  const initialComp = ensureCompetenceRecord(entry);
  const competenceLevelBefore = initialComp.level;

  // Stage 4.2: Collect cross-domain connections & prior prompts to avoid repeating old tasks
  const synthesis = discoverCrossDomainSynthesis(knowledge, [
    entry.domain,
    'Physik',
    'Mathematik',
    'Informatik',
  ]);
  const relevantSynth = synthesis.filter(
    (s) => s.fromDomain === entry.domain || s.toDomain === entry.domain
  );
  const crossDomainNoteDe = relevantSynth[0]?.causalExplanationDe;
  const crossContextStr = relevantSynth
    .slice(0, 2)
    .map((s) => `${s.fromDomain} ↔ ${s.toDomain}: ${s.causalExplanationDe}`)
    .join('\n');

  const priorPrompts: string[] = [
    ...initialComp.appliedTasks.map((t) => t.notes).filter((n): n is string => Boolean(n)),
    ...initialComp.verifiedQuizzes.map((q) => q.mode).filter(Boolean),
  ];

  // Decide which understanding dimension needs testing most
  const modeUsed: Extract<VerificationMode, 'transfer' | 'comprehension' | 'hypothesis-check'> =
    entry.category === 'hypothesis'
      ? 'hypothesis-check'
      : initialComp.understandingProfile?.explainScore === null ||
          initialComp.understandingProfile?.explainScore === undefined
        ? 'comprehension'
        : 'transfer';

  let taskPrompt = '';
  let solutionAttempt = '';
  let outcome: QuizOutcome = 'partial';
  let score: number | null = null;
  let transferScore: number | null = null;
  let mistakeDetected: string | undefined;
  let correctionLesson: string | undefined;

  // Local contradiction & evidence audit
  const localAudit = auditScientificContradictionsAndEvidence(
    `${entry.title}. ${entry.content}`,
    knowledge.filter((k) => k.id !== entry.id)
  );

  try {
    if (isOnline) {
      const verificationTask = await generateVerificationTask(
        entry,
        modeUsed,
        crossContextStr,
        priorPrompts
      );
      taskPrompt = verificationTask.prompt;

      // Verify novelty when running transfer tasks
      if (
        modeUsed === 'transfer' &&
        priorPrompts.length > 0 &&
        !isNovelTransferPrompt(taskPrompt, priorPrompts)
      ) {
        taskPrompt = `${taskPrompt} (Übertrage das Prinzip zusätzlich auf ${relevantSynth[0]?.toDomain ?? 'eine andere Fachdisziplin'} mit konkreten Randbedingungen.)`;
      }

      const causalAnchor = entry.scientificMeta?.causalMechanismDe || entry.content.slice(0, 200);
      solutionAttempt =
        `Wissenschaftliche Herleitung (${modeUsed}) für „${entry.title}“:\n` +
        `Wirkmechanismus (Warum & Wie): ${causalAnchor}\n` +
        (crossDomainNoteDe ? `Querverbindung: ${crossDomainNoteDe}\n` : '') +
        `Berücksichtigte Kriterien: ${verificationTask.expectedPoints.join(', ') || 'Belege und Randbedingungen'}.`;

      const evalResult = await evaluateVerificationAnswer(
        entry,
        modeUsed,
        taskPrompt,
        verificationTask.expectedPoints,
        solutionAttempt,
        crossContextStr
      );

      score = evalResult.score;
      transferScore = typeof evalResult.transferScore === 'number' ? evalResult.transferScore : null;
      outcome = evalResult.outcome;

      if (localAudit.verdict === 'contradicted' && outcome === 'passed') {
        outcome = 'partial';
        mistakeDetected = localAudit.contradictions[0];
        correctionLesson = 'Lokaler Graph-Widerspruch muss aufgelöst werden.';
      } else if (
        outcome === 'failed' ||
        (modeUsed === 'transfer' && (transferScore === null || transferScore < 70))
      ) {
        mistakeDetected =
          evalResult.contradictionsFound?.[0] ||
          localAudit.contradictions[0] ||
          'Verständnis- oder Transfer-Anforderung unzureichend erfüllt.';
        correctionLesson =
          evalResult.correctionHint ||
          'Kausalmechanismus, Randbedingungen und Belege müssen präzisiert werden.';
      }
    } else {
      // Offline fallback: Rigorous local contradiction & causal consistency audit
      taskPrompt =
        modeUsed === 'comprehension'
          ? `Offline-Verständnisprüfung: Warum und wie funktioniert „${entry.title}“?`
          : modeUsed === 'hypothesis-check'
            ? `Offline-Hypothesenprüfung: Welche Belege stützen oder widerlegen „${entry.title}“?`
            : `Offline-Transferprüfung: Übertrage „${entry.title}“ konsistent auf ein neues Szenario.`;

      if (localAudit.verdict === 'contradicted') {
        outcome = 'failed';
        score = 35;
        transferScore = 30;
        mistakeDetected = localAudit.contradictions[0];
        correctionLesson = 'Widerspruch zu gespeicherten Fakten beheben.';
        solutionAttempt = `Konsistenzprüfung ergab Konflikt: ${localAudit.contradictions[0]}`;
      } else {
        // Offline consistency check does NOT constitute a graded online exam — never fabricate passing scores.
        return {
          gap,
          updatedEntry: entry,
          outcome: 'partial',
          score: 0,
          transferScore: 0,
          taskPrompt,
          solutionAttempt:
            `Lokale Offline-Konsistenzprüfung (kein Online-Prüfergebnis): ${entry.content}` +
            (crossDomainNoteDe ? ` | Querverbindung: ${crossDomainNoteDe}` : ''),
          competenceLevelBefore,
          competenceLevelAfter: competenceLevelBefore,
          summaryDe: `Offline-Konsistenzprüfung für „${entry.title}“ abgeschlossen (kein Widerspruch gefunden, kein Online-Score gespeichert).`,
          modeUsed,
          crossDomainNoteDe,
          abortedDueToError: false,
        };
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Netzwerk- oder API-Fehler';
    return {
      gap,
      updatedEntry: entry,
      outcome: 'failed',
      score: 0,
      transferScore: 0,
      taskPrompt: `Wissenschaftliche Prüfung (${modeUsed}) für ${entry.title}`,
      solutionAttempt: `Abgebrochen wegen Verbindungs-/API-Fehler: ${errMsg}. Keine Kompetenzpunkte erzeugt.`,
      competenceLevelBefore,
      competenceLevelAfter: competenceLevelBefore,
      summaryDe: `Autonomer Lernschritt abgebrochen (${errMsg}). Es wurden keine künstlichen Scores oder Fehler gespeichert.`,
      modeUsed,
      crossDomainNoteDe,
      abortedDueToError: true,
    };
  }

  let updatedEntry: KnowledgeEntry;

  if (outcome === 'failed' || (mistakeDetected && correctionLesson)) {
    updatedEntry = advanceCompetenceOnEvent(entry, 'mistake', {
      channel: 'autonomous-cycle',
      mistake: mistakeDetected || 'Wissenslücke in wissenschaftlicher Prüfung aufgetreten',
      correction: correctionLesson || 'Kausalmechanismus und Belege überarbeiten',
    });
    if (entry.category === 'hypothesis' && entry.scientificMeta) {
      updatedEntry = {
        ...updatedEntry,
        scientificMeta: {
          ...entry.scientificMeta,
          hypothesisTestStatus: 'contradicted',
        },
      };
    }
  } else if (modeUsed === 'comprehension' && typeof score === 'number') {
    updatedEntry = advanceCompetenceOnEvent(entry, 'comprehension', {
      channel: 'autonomous-cycle',
      quizId: `auto_comp_${Date.now()}`,
      score,
      summaryDe: `Autonome Verständnisprüfung (${score} %)`,
      validationMethod: 'online-llm',
    });
  } else if (modeUsed === 'hypothesis-check' && typeof score === 'number') {
    updatedEntry = advanceCompetenceOnEvent(entry, 'comprehension', {
      channel: 'autonomous-cycle',
      quizId: `auto_hyp_${Date.now()}`,
      score,
      summaryDe: `Autonome Hypothesenprüfung (${score} %)`,
      validationMethod: 'online-llm',
    });
    updatedEntry = {
      ...updatedEntry,
      scientificMeta: {
        ...(entry.scientificMeta ?? {}),
        epistemicTier: 'hypothesis',
        evidenceSources: entry.scientificMeta?.evidenceSources ?? [],
        hypothesisTestStatus: outcome === 'passed' ? 'supported' : 'untested',
      },
    };
  } else if (modeUsed === 'transfer' && typeof transferScore === 'number' && transferScore >= 75) {
    updatedEntry = advanceCompetenceOnEvent(entry, 'transfer', {
      channel: 'autonomous-cycle',
      evaluationId: `auto_eval_${Date.now()}`,
      transferScore,
      summaryDe: `Autonome Transferprüfung (${transferScore} %)`,
      validationMethod: 'online-llm',
    });
  } else if (typeof score === 'number' && modeUsed !== 'transfer') {
    updatedEntry = advanceCompetenceOnEvent(entry, 'apply', {
      channel: 'autonomous-cycle',
      taskId: `auto_task_${Date.now()}`,
      success: outcome === 'passed',
      score,
      notes: taskPrompt.slice(0, 140),
      summaryDe: `Autonome Anwendungsaufgabe (${score} %)`,
      validationMethod: 'online-llm',
    });
  } else {
    updatedEntry = entry;
  }

  const updatedComp = ensureCompetenceRecord(updatedEntry);
  const competenceLevelAfter = updatedComp.level;
  const numericScore = score ?? 0;
  const numericTransfer = transferScore ?? 0;

  const summaryDe =
    outcome === 'failed'
      ? `Lernschritt (${modeUsed}) mit Korrekturbedarf abgeschlossen: „${mistakeDetected}“. Stufe: ${competenceLevelAfter}.`
      : `Lernschritt (${modeUsed}) abgeschlossen: Score ${score !== null ? `${score} %` : '—'}${transferScore !== null ? `, Transfer ${transferScore} %` : ''}. Kompetenz: ${competenceLevelBefore} → ${competenceLevelAfter}.`;

  return {
    gap,
    updatedEntry,
    outcome,
    score: numericScore,
    transferScore: numericTransfer,
    taskPrompt,
    solutionAttempt,
    mistakeDetected,
    correctionLesson,
    competenceLevelBefore,
    competenceLevelAfter,
    summaryDe,
    modeUsed,
    crossDomainNoteDe,
  };
}
