/**
 * LEONIE 4.3.2 – Phase 2.3-Pre, Schritt 5A: Isolated Regression Tests
 *
 * Verifies Gap-Detector stabilization & due-review filtering:
 * 1. Refuted entries aged 20, 30, 60 days + expired nextReviewAt are excluded from gaps & due reviews.
 * 2. category === 'refuted' and status === 'refuted' tested independently.
 * 3. Mistakes with resolvedAt set do NOT count as unresolved mistakes or trigger mistake gaps.
 * 4. Genuinely unresolved mistakes without resolvedAt DO trigger mistake gaps with accurate urgency.
 * 5. Mixed resolved + unresolved mistakes count ONLY unresolved ones in count, urgency, and reasonDe.
 * 6. open-question, assumption, and needs-review are semantically classified (deep-learn / review),
 *    never misclassified as ordinary transfer-test gaps, while fresh SEED_KNOWLEDGE stays quiet.
 * 7. Normal verified/mastered knowledge entries serve as clean control group.
 *
 * Zero side effects: runs strictly in memory.
 */

import type { KnowledgeEntry } from '../src/types/brain';
import { SEED_KNOWLEDGE } from '../src/services/brain/seedKnowledge';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore';
import { advanceCompetenceOnEvent, ensureCompetenceRecord } from '../src/services/brain/competenceEngine';
import { analyzeKnowledgeGaps } from '../src/services/brain/autonomousGapDetector';
import { getDueReviewEntries, suggestNextLearningStep } from '../src/services/brain/autonomousPlanner';
import { runBrainSelfTests } from '../src/services/brain/safetyGuard';
import { DEFAULT_PERSONALITY } from '../src/utils/storage';

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function daysAgoIso(days: number, nowMs = Date.now()): string {
  return new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
}

function makeEntry(overrides: Partial<KnowledgeEntry>): KnowledgeEntry {
  const nowIso = new Date().toISOString();
  return {
    id: `test_${Math.random().toString(36).slice(2, 8)}`,
    domain: 'Physik',
    title: 'Testeintrag',
    content: 'Inhaltlicher Testtext für isolierte Regressionstests.',
    category: 'fact',
    confidence: 85,
    status: 'verified',
    source: 'Testquelle',
    relatedIds: [],
    origin: 'user',
    createdAt: nowIso,
    updatedAt: nowIso,
    lastReviewedAt: nowIso,
    ...overrides,
  };
}

function run(): void {
  const results: TestResult[] = [];
  const nowMs = Date.now();

  const testCase = (name: string, fn: () => string) => {
    try {
      const detail = fn();
      results.push({ name, passed: true, detail });
    } catch (err) {
      results.push({
        name,
        passed: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // 1. Refuted entries aged 20, 30, 60 days + expired nextReviewAt
  testCase('1. Widerlegte Einträge (20, 30, 60 Tage alt & abgelaufenes nextReviewAt)', () => {
    const ages = [20, 30, 60];
    const agedRefuted: KnowledgeEntry[] = ages.map((age, idx) =>
      makeEntry({
        id: `ref_aged_${age}`,
        domain: idx === 0 ? 'Physik' : idx === 1 ? 'Chemie' : 'Astronomie',
        title: `Widerlegte Theorie (${age}d)`,
        category: 'refuted',
        status: 'refuted',
        createdAt: daysAgoIso(age, nowMs),
        updatedAt: daysAgoIso(age, nowMs),
        lastReviewedAt: daysAgoIso(age, nowMs),
        nextReviewAt: daysAgoIso(Math.max(1, age - 5), nowMs),
        competence: {
          level: 'learned',
          appliedTasks: [],
          verifiedQuizzes: [],
          transferEvaluations: [],
          mistakesLogged: [
            {
              id: `err_${age}`,
              date: daysAgoIso(age, nowMs),
              mistake: 'Historischer Irrtum',
              correction: 'Bereits widerlegt',
            },
          ],
          confidenceGrade: 40,
          decayScore: 0.9,
          lastReviewedAt: daysAgoIso(age, nowMs),
          reviewCount: 0,
        },
      })
    );

    const report = analyzeKnowledgeGaps(agedRefuted);
    assert(report.totalMistakesFound === 0, `Erwartete 0 Fehler, erhielt ${report.totalMistakesFound}`);
    assert(report.totalDueReviewsFound === 0, `Erwartete 0 fällige Reviews, erhielt ${report.totalDueReviewsFound}`);
    assert(report.hasSufficientData === false, 'Nur widerlegte Einträge dürfen keine Lückenanalyse auslösen.');
    assert(report.topGaps.length === 0 && report.selectedGoal === null, 'topGaps/selectedGoal müssen leer sein.');

    const due = getDueReviewEntries(agedRefuted, nowMs);
    assert(due.length === 0, `getDueReviewEntries darf 0 widerlegte Einträge liefern, erhielt ${due.length}`);

    const suggestion = suggestNextLearningStep(agedRefuted, []);
    assert(
      !agedRefuted.some((e) => e.id === suggestion.existingEntryId),
      'suggestNextLearningStep darf keinen widerlegten Eintrag als Review vorschlagen.'
    );

    return '20/30/60 Tage alte widerlegte Einträge inkl. abgelaufenem nextReviewAt vollständig ausgeschlossen.';
  });

  // 2. Separate checks for category: 'refuted' vs status: 'refuted'
  testCase('2. Getrennte Prüfung: category="refuted" vs. status="refuted"', () => {
    const byCategoryOnly = makeEntry({
      id: 'ref_cat_only',
      title: 'Nur category refuted',
      category: 'refuted',
      status: 'provisional', // deliberately inconsistent status
      createdAt: daysAgoIso(35, nowMs),
      lastReviewedAt: daysAgoIso(35, nowMs),
      nextReviewAt: daysAgoIso(10, nowMs),
    });

    const byStatusOnly = makeEntry({
      id: 'ref_status_only',
      title: 'Nur status refuted',
      category: 'hypothesis', // deliberately inconsistent category
      status: 'refuted',
      createdAt: daysAgoIso(35, nowMs),
      lastReviewedAt: daysAgoIso(35, nowMs),
      nextReviewAt: daysAgoIso(10, nowMs),
    });

    const report = analyzeKnowledgeGaps([byCategoryOnly, byStatusOnly]);
    assert(report.totalDueReviewsFound === 0, 'Weder category=refuted noch status=refuted darf als Decay zählen.');
    assert(report.hasSufficientData === false && report.topGaps.length === 0, 'Keine Gaps erwartet.');

    const due = getDueReviewEntries([byCategoryOnly, byStatusOnly], nowMs);
    assert(due.length === 0, `getDueReviewEntries erwartete 0 Einträge, erhielt ${due.length}`);

    const mixedDue = getDueReviewEntries(
      [
        byCategoryOnly,
        byStatusOnly,
        makeEntry({
          id: 'due_valid_oq',
          title: 'Gültige offene Frage',
          category: 'open-question',
          status: 'provisional',
        }),
      ],
      nowMs
    );
    assert(
      mixedDue.length === 1 && mixedDue[0].id === 'due_valid_oq',
      `Erwartete nur due_valid_oq im gemischten Review-Check, erhielt ${mixedDue.map((e) => e.id).join(', ')}`
    );

    return 'Beide Felder (category="refuted" und status="refuted") blockieren unabhängig voneinander Gaps & Reviews.';
  });

  // 3. Corrected mistakes with resolvedAt set
  testCase('3. Korrigierte Fehler mit resolvedAt', () => {
    let entry = upsertKnowledgeEntry([], {
      domain: 'Physik',
      title: 'Zentripetalkraft Korrigiert',
      content: 'Gravitation wirkt als Zentripetalkraft.',
      category: 'fact',
      confidence: 90,
      source: 'Mechanik',
    }).entry;

    entry = advanceCompetenceOnEvent(entry, 'mistake', {
      mistake: 'Verwechslung mit Zentrifugalkraft im Inertialsystem',
      correction: 'Nur Gravitation wirkt nach innen.',
      channel: 'chat',
    });
    entry = advanceCompetenceOnEvent(entry, 'correction', {
      correction: 'Richtiggestellt im Inertialsystem.',
      channel: 'chat',
    });

    const comp = ensureCompetenceRecord(entry);
    assert(comp.mistakesLogged.length === 1 && Boolean(comp.mistakesLogged[0].resolvedAt), 'Setup: Fehler muss resolvedAt haben.');

    const report = analyzeKnowledgeGaps([entry]);
    assert(report.totalMistakesFound === 0, `Erwartete 0 ungelöste Fehler, erhielt ${report.totalMistakesFound}`);
    assert(!report.topGaps.some((g) => g.category === 'mistake'), 'Korrigierter Fehler darf keinen mistake-Gap erzeugen.');
    assert(report.hasSufficientData === false, 'Frisch korrigierter Eintrag ohne Decay darf keinen Alarm auslösen.');

    return 'Korrigierter Fehler (resolvedAt gesetzt) ergibt 0 ungelöste Fehler und keinen mistake-Gap.';
  });

  // 4. Genuinely unresolved mistakes without resolvedAt
  testCase('4. Echte ungelöste Fehler ohne resolvedAt', () => {
    let entry = upsertKnowledgeEntry([], {
      domain: 'Chemie',
      title: 'Redoxreaktion Offen',
      content: 'Oxidation ist Elektronenabgabe.',
      category: 'fact',
      confidence: 88,
      source: 'Chemiebuch',
    }).entry;

    entry = advanceCompetenceOnEvent(entry, 'mistake', {
      mistake: 'Oxidation mit Elektronenaufnahme verwechselt',
      correction: 'Oxidation = Elektronenabgabe.',
      channel: 'verification',
    });

    const report = analyzeKnowledgeGaps([entry]);
    assert(report.totalMistakesFound === 1, `Erwartete 1 Fehler, erhielt ${report.totalMistakesFound}`);
    assert(report.hasSufficientData === true, 'Ungelöster Fehler muss hasSufficientData=true setzen.');
    assert(report.selectedGoal?.category === 'mistake', 'selectedGoal muss mistake sein.');
    assert(
      report.selectedGoal?.suggestedAction === 'remedial-learn',
      `Erwartete remedial-learn, erhielt ${report.selectedGoal?.suggestedAction}`
    );
    assert(
      Boolean(report.selectedGoal?.reasonDe.includes('Oxidation mit Elektronenaufnahme verwechselt')),
      'reasonDe muss den offenen Fehler benennen.'
    );

    return 'Ungelöster Fehler wird mit korrekter Dringlichkeit und remedial-learn gemeldet.';
  });

  // 5. Mixed resolved and unresolved mistakes
  testCase('5. Mischfall: korrigierte und ungelöste Fehler auf demselben Eintrag', () => {
    let entry = upsertKnowledgeEntry([], {
      domain: 'Mathematik',
      title: 'Ableitungsregeln Mischfall',
      content: 'Produkt- und Kettenregel für differenzierbare Funktionen.',
      category: 'fact',
      confidence: 92,
      source: 'Analysis I',
    }).entry;

    // Older mistake -> resolved
    entry = advanceCompetenceOnEvent(entry, 'mistake', {
      mistake: 'Alter korrigierter Vorzeichenfehler',
      correction: 'Behoben.',
      dedupKey: 'mix_err_1',
    });
    entry = advanceCompetenceOnEvent(entry, 'correction', {
      correction: 'Vorzeichenfehler behoben.',
      dedupKey: 'mix_corr_1',
    });

    // Second older mistake -> resolved
    entry = advanceCompetenceOnEvent(entry, 'mistake', {
      mistake: 'Zweiter korrigierter Konstantenfehler',
      correction: 'Behoben.',
      dedupKey: 'mix_err_2',
    });
    entry = advanceCompetenceOnEvent(entry, 'correction', {
      correction: 'Konstantenfehler behoben.',
      dedupKey: 'mix_corr_2',
    });

    // One genuinely open mistake -> NOT resolved
    entry = advanceCompetenceOnEvent(entry, 'mistake', {
      mistake: 'Innere Ableitung der Kettenregel vergessen',
      correction: 'Faktor g\'(x) multiplizieren.',
      dedupKey: 'mix_err_3',
    });

    const report = analyzeKnowledgeGaps([entry]);
    assert(report.totalMistakesFound === 1, `Erwartete 1 ungelösten Fehler statt 3, erhielt ${report.totalMistakesFound}`);
    assert(report.selectedGoal?.rawMistakeCount === 1, `rawMistakeCount muss 1 sein, erhielt ${report.selectedGoal?.rawMistakeCount}`);
    // Fresh entry decay ~ 0 => urgency = 50 + 1*20 + 0 = 70 (whereas 3 mistakes would yield 100)
    assert(
      report.selectedGoal?.urgencyScore !== undefined && report.selectedGoal.urgencyScore < 80,
      `Urgency darf nur 1 offenen Fehler einpreisen (<=75), erhielt ${report.selectedGoal?.urgencyScore}`
    );
    assert(
      Boolean(report.selectedGoal?.reasonDe.includes('Innere Ableitung der Kettenregel vergessen')),
      'reasonDe muss den offenen Fehler nennen.'
    );
    assert(
      !report.selectedGoal?.reasonDe.includes('Alter korrigierter Vorzeichenfehler') &&
        !report.selectedGoal?.reasonDe.includes('Zweiter korrigierter Konstantenfehler'),
      'reasonDe darf keinen bereits korrigierten Fehler als aktuell offen ausgeben.'
    );

    return `Mischfall zählt exakt 1/3 ungelösten Fehler (Urgency ${report.selectedGoal?.urgencyScore}/100).`;
  });

  // 6. Semantic classification of open-question, assumption, needs-review + fresh SEED_KNOWLEDGE quiet
  testCase('6. Semantische Klassifikation: open-question, assumption & needs-review', () => {
    // 6a. Fresh SEED_KNOWLEDGE (with fresh SEED_TIME) must still stay quiet (no false startup alarms)
    const freshSeed = SEED_KNOWLEDGE.map((e) => ({
      ...e,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
      lastReviewedAt: new Date(nowMs).toISOString(),
      relatedIds: [...e.relatedIds],
    }));
    const seedReport = analyzeKnowledgeGaps(freshSeed);
    assert(
      seedReport.hasSufficientData === false && seedReport.topGaps.length === 0,
      'Frisches SEED_KNOWLEDGE darf keinen Fehlalarm in topGaps auslösen.'
    );

    // 6b. Aged open-question + fresh open-question / assumption / needs-review alongside high-urgency trigger
    const openQ = makeEntry({
      id: 'oq_dark_energy',
      domain: 'Astronomie',
      title: 'Natur der Dunklen Energie',
      category: 'open-question',
      status: 'provisional',
      source: 'Kosmologie Übersicht',
      createdAt: daysAgoIso(25, nowMs),
      lastReviewedAt: daysAgoIso(25, nowMs),
    });

    const assumptionEntry = makeEntry({
      id: 'assump_climate',
      domain: 'Naturwissenschaften',
      title: 'Vorläufige Modellannahme Aerosolwirkung',
      category: 'assumption',
      status: 'provisional',
      source: 'Klimabericht',
    });

    const needsReviewEntry = makeEntry({
      id: 'nr_battery',
      domain: 'Technik',
      title: 'Festkörperakku-Zyklenfestigkeit',
      category: 'fact',
      status: 'needs-review',
      source: 'Vorläufige Quelle',
    });

    // Trigger entry (decay > 0.45 ensures hasSufficientData = true; evaluate topGaps individually with a trigger)
    const triggerMistake = advanceCompetenceOnEvent(
      makeEntry({ id: 'trigger_1', title: 'Kontroll-Trigger' }),
      'mistake',
      { mistake: 'Testfehler', correction: 'Fix' }
    );

    // Check open-question with decay > 0.45
    const oqReport = analyzeKnowledgeGaps([openQ]);
    assert(oqReport.hasSufficientData === true, 'Gealterte open-question (25d) löst Decay-Analyse aus.');
    for (const gap of oqReport.topGaps) {
      assert(
        gap.suggestedAction === 'deep-learn',
        `open-question Gap (${gap.category}) darf kein transfer-test sein, sondern deep-learn (war: ${gap.suggestedAction}).`
      );
      assert(
        gap.semanticKind === 'open-research-question',
        `open-question semanticKind erwartet open-research-question, war ${gap.semanticKind}`
      );
    }

    // Check fresh assumption & needs-review together with trigger
    const assumpReport = analyzeKnowledgeGaps([triggerMistake, assumptionEntry]);
    const assumpGap = assumpReport.topGaps.find((g) => g.existingEntryId === assumptionEntry.id);
    assert(Boolean(assumpGap), 'assumption-Gap muss in topGaps erscheinen.');
    assert(
      assumpGap?.suggestedAction === 'review' && assumpGap.semanticKind === 'assumption-check',
      `assumption muss review/assumption-check sein (war ${assumpGap?.suggestedAction}/${assumpGap?.semanticKind}).`
    );

    const nrReport = analyzeKnowledgeGaps([triggerMistake, needsReviewEntry]);
    const nrGap = nrReport.topGaps.find((g) => g.existingEntryId === needsReviewEntry.id);
    assert(Boolean(nrGap), 'needs-review-Gap muss in topGaps erscheinen.');
    assert(
      nrGap?.suggestedAction === 'review' && nrGap.semanticKind === 'needs-review-check',
      `needs-review muss review/needs-review-check sein (war ${nrGap?.suggestedAction}/${nrGap?.semanticKind}).`
    );

    // Check ordinary unverified learned fact still keeps transfer-test
    const plainLearnedFact = makeEntry({
      id: 'plain_fact_learned',
      title: 'Ungeprüfter Lernsatz',
      category: 'fact',
      status: 'verified',
      source: 'Lehrbuch',
    });
    const plainReport = analyzeKnowledgeGaps([triggerMistake, plainLearnedFact]);
    const plainGap = plainReport.topGaps.find((g) => g.existingEntryId === plainLearnedFact.id);
    assert(
      plainGap?.suggestedAction === 'transfer-test' && plainGap.semanticKind === 'transfer-gap',
      `Normaler unverified-Fakt soll weiterhin transfer-test/transfer-gap sein (war ${plainGap?.suggestedAction}/${plainGap?.semanticKind}).`
    );

    return 'open-question->deep-learn, assumption/needs-review->review, normal learned fact->transfer-test, fresh SEED quiet.';
  });

  // 7. Control group: normal verified & mastered knowledge entries stay clean
  testCase('7. Kontrollgruppe: normales verifiziertes / gemeistertes Wissen', () => {
    let verifiedEntry = makeEntry({
      id: 'ctrl_verified',
      domain: 'Physik',
      title: 'Ohmsches Gesetz Kontrollgruppe',
      category: 'fact',
      status: 'verified',
      source: 'Elektrotechnik',
    });
    verifiedEntry = advanceCompetenceOnEvent(verifiedEntry, 'comprehension', { score: 88 });
    verifiedEntry = advanceCompetenceOnEvent(verifiedEntry, 'apply', { success: true, score: 86 });
    verifiedEntry = advanceCompetenceOnEvent(verifiedEntry, 'transfer', { transferScore: 90 });

    assert(ensureCompetenceRecord(verifiedEntry).level === 'mastered', 'Setup: Kontrollgruppe soll mastered sein.');

    const report = analyzeKnowledgeGaps([verifiedEntry]);
    assert(report.hasSufficientData === false, 'Frisches verifiziertes Wissen darf keine Lücke melden.');
    assert(report.topGaps.length === 0 && report.totalMistakesFound === 0 && report.totalDueReviewsFound === 0, 'Alle Zähler müssen 0 sein.');

    const due = getDueReviewEntries([verifiedEntry], nowMs);
    assert(due.length === 0, 'Frisches verifiziertes Wissen darf nicht in getDueReviewEntries erscheinen.');

    return 'Frisches gemeistertes Wissen erzeugt 0 Gaps und 0 fällige Reviews.';
  });

  // 8. Existing Phase-1/Brain SelfTests remain 36/36 green
  testCase('8. Bestehende Brain-Selbsttests (safetyGuard)', () => {
    const self = runBrainSelfTests(SEED_KNOWLEDGE, [], DEFAULT_PERSONALITY);
    assert(
      self.passed === self.total && self.total >= 36,
      `BrainSelfTests: ${self.passed}/${self.total} bestanden. Fehlgeschlagen: ${self.results
        .filter((r) => !r.passed)
        .map((r) => r.name)
        .join(', ')}`
    );
    return `${self.passed}/${self.total} Brain-Selbsttests bestanden.`;
  });

  // Print summary
  let passedCount = 0;
  for (const r of results) {
    const mark = r.passed ? 'PASS' : 'FAIL';
    console.log(`[${mark}] ${r.name} -> ${r.detail}`);
    if (r.passed) passedCount++;
  }
  console.log(`\nPhase 2.3-Pre Schritt 5A Tests: ${passedCount}/${results.length} bestanden.`);
  if (passedCount !== results.length) {
    process.exitCode = 1;
  }
}

run();
