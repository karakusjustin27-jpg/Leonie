import type {
  KnowledgeEntry,
  QuizOutcome,
  VerificationMode,
} from '../../types/brain';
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
  updatedEntry: KnowledgeEntry | null;
  outcome: QuizOutcome;
  score: number | null;
  transferScore: number | null;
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
  skippedDueToMissingEntry?: boolean;
  evaluationSkipped?: boolean;
  apiCallsUsed?: number;
}

/**
 * Executes a controlled autonomous learning and verification cycle for an identified gap (4.1 + 4.2 + 2.0):
 * 1. Requires a real existing KnowledgeEntry — NEVER fabricates placeholder entries without research.
 * 2. Chooses appropriate scientific verification mode ('comprehension', 'hypothesis-check', or 'transfer'),
 *    ensuring transfer prompts are genuinely novel compared to prior evaluations.
 * 3. Never evaluates a static template built from the entry's own stored content (no self-evaluation).
 *    Grading only runs when an independent `providedAnswer` is supplied.
 * 4. Audits contradictions & missing evidence without inventing offline scores (no hardcoded 35/30).
 */
export async function executeAutonomousLearningCycle(
  gap: IdentifiedKnowledgeGap,
  knowledge: KnowledgeEntry[],
  isOnline = true,
  providedAnswer?: string
): Promise<AutonomousCycleResult> {
  const found = gap.existingEntryId
    ? knowledge.find((e) => e.id === gap.existingEntryId)
    : knowledge.find((e) => e.title.toLowerCase() === gap.topic.toLowerCase());

  if (!found) {
    return {
      gap,
      updatedEntry: null,
      outcome: 'partial',
      score: null,
      transferScore: null,
      taskPrompt: '',
      solutionAttempt: '',
      competenceLevelBefore: 'unknown',
      competenceLevelAfter: 'unknown',
      summaryDe: `Kein gespeicherter Wissenseintrag für „${gap.topic}“ vorhanden. Es wurde kein Platzhalter-Eintrag erzeugt — zuerst echte Recherche durchführen.`,
      skippedDueToMissingEntry: true,
      evaluationSkipped: true,
      abortedDueToError: false,
      apiCallsUsed: 0,
    };
  }

  const entry: KnowledgeEntry = found;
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
  let apiCallsUsed = 0;

  // Local contradiction & evidence audit
  const localAudit = auditScientificContradictionsAndEvidence(
    `${entry.title}. ${entry.content}`,
    knowledge.filter((k) => k.id !== entry.id)
  );

  try {
    if (isOnline) {
      apiCallsUsed += 1;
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

      const independentAnswer = typeof providedAnswer === 'string' ? providedAnswer.trim() : '';
      if (independentAnswer.length < 5) {
        // LEONIE 4.3.2 (Phase 2.0): Never self-evaluate a static template built from stored entry content.
        return {
          gap,
          updatedEntry: entry,
          outcome: 'partial',
          score: null,
          transferScore: null,
          taskPrompt,
          solutionAttempt: '',
          competenceLevelBefore,
          competenceLevelAfter: competenceLevelBefore,
          summaryDe: `Neue Prüfaufgabe (${modeUsed}) für „${entry.title}“ erstellt. Ohne unabhängige Antwort erfolgt keine Selbstbewertung und kein Kompetenz-Update.`,
          modeUsed,
          crossDomainNoteDe,
          evaluationSkipped: true,
          abortedDueToError: false,
          apiCallsUsed,
        };
      }

      solutionAttempt = independentAnswer;
      apiCallsUsed += 1;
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
      // Offline fallback: Rigorous local contradiction & causal consistency audit (NO fake scores)
      taskPrompt =
        modeUsed === 'comprehension'
          ? `Offline-Verständnisprüfung: Warum und wie funktioniert „${entry.title}“?`
          : modeUsed === 'hypothesis-check'
            ? `Offline-Hypothesenprüfung: Welche Belege stützen oder widerlegen „${entry.title}“?`
            : `Offline-Transferprüfung: Übertrage „${entry.title}“ konsistent auf ein neues Szenario.`;

      if (localAudit.verdict === 'contradicted') {
        outcome = 'failed';
        score = null;
        transferScore = null;
        mistakeDetected = localAudit.contradictions[0];
        correctionLesson = 'Widerspruch zu gespeicherten Fakten beheben.';
        solutionAttempt = `Lokale Konsistenzprüfung ergab Konflikt: ${localAudit.contradictions[0]}`;
      } else {
        // Offline consistency check does NOT constitute a graded online exam — never fabricate passing scores.
        return {
          gap,
          updatedEntry: entry,
          outcome: 'partial',
          score: null,
          transferScore: null,
          taskPrompt,
          solutionAttempt:
            `Lokale Offline-Konsistenzprüfung (kein Online-Prüfergebnis, kein Kompetenz-Score vergeben).` +
            (crossDomainNoteDe ? ` Querverbindung: ${crossDomainNoteDe}` : ''),
          competenceLevelBefore,
          competenceLevelAfter: competenceLevelBefore,
          summaryDe: `Offline-Konsistenzprüfung für „${entry.title}“ abgeschlossen (kein Widerspruch gefunden, kein Score gespeichert).`,
          modeUsed,
          crossDomainNoteDe,
          evaluationSkipped: true,
          abortedDueToError: false,
          apiCallsUsed: 0,
        };
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Netzwerk- oder API-Fehler';
    return {
      gap,
      updatedEntry: entry,
      outcome: 'failed',
      score: null,
      transferScore: null,
      taskPrompt: `Wissenschaftliche Prüfung (${modeUsed}) für ${entry.title}`,
      solutionAttempt: `Abgebrochen wegen Verbindungs-/API-Fehler: ${errMsg}. Keine Kompetenzpunkte erzeugt.`,
      competenceLevelBefore,
      competenceLevelAfter: competenceLevelBefore,
      summaryDe: `Autonomer Lernschritt abgebrochen (${errMsg}). Es wurden keine künstlichen Scores oder Fehler gespeichert.`,
      modeUsed,
      crossDomainNoteDe,
      abortedDueToError: true,
      apiCallsUsed,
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

  const summaryDe =
    outcome === 'failed'
      ? `Lernschritt (${modeUsed}) mit Korrekturbedarf abgeschlossen: „${mistakeDetected}“. Stufe: ${competenceLevelAfter}.`
      : `Lernschritt (${modeUsed}) abgeschlossen: Score ${score !== null ? `${score} %` : '—'}${transferScore !== null ? `, Transfer ${transferScore} %` : ''}. Kompetenz: ${competenceLevelBefore} → ${competenceLevelAfter}.`;

  return {
    gap,
    updatedEntry,
    outcome,
    score,
    transferScore,
    taskPrompt,
    solutionAttempt,
    mistakeDetected,
    correctionLesson,
    competenceLevelBefore,
    competenceLevelAfter,
    summaryDe,
    modeUsed,
    crossDomainNoteDe,
    apiCallsUsed,
  };
}
