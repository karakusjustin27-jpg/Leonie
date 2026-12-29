/**
 * LEONIE 4.3.2 – Phase 2.3-Pre, Schritt 2: Isolated Regression Tests
 *
 * Verifies that `analyzeProblemLocally()` and `auditScientificContradictionsAndEvidence()`
 * do NOT trigger false contradictions when valid statements merely share generic words
 * (e.g., "Erde", "Energie", "Maschine", "Verbrennen", "Stoff", "Weltbild") with
 * refuted entries, while preserving full detection of genuine refuted claims,
 * active contradictions between positive entries, and insufficient evidence.
 *
 * Zero side effects: operates strictly on in-memory copies.
 */

import { SEED_KNOWLEDGE } from '../src/services/brain/seedKnowledge';
import {
  addTypedRelation,
  ensureSeedCrossDomainRelations,
} from '../src/services/brain/knowledgeGraph';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore';
import { analyzeProblemLocally } from '../src/services/brain/reasoningEngine';
import { auditScientificContradictionsAndEvidence } from '../src/services/brain/scientificSynthesis';

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function run(): void {
  const results: TestResult[] = [];
  const baseKnowledge = ensureSeedCrossDomainRelations(
    SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }))
  );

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

  // 1. Kugelförmige Erde vs. flache Erde
  testCase('1. Kugelförmige Erde vs. flache Erde', () => {
    const validStatement =
      'Die Erde ist annähernd kugelförmig (Geoid), belegt durch Satellitenbahnen und Zeitzonen.';
    const traceValid = analyzeProblemLocally(validStatement, baseKnowledge);
    const auditValid = auditScientificContradictionsAndEvidence(validStatement, baseKnowledge);

    assert(
      traceValid.contradictions.length === 0,
      `Unerwarteter Widerspruch in analyzeProblemLocally: ${JSON.stringify(traceValid.contradictions)}`
    );
    assert(
      !traceValid.relevantKnowledge.some((e) => e.id === 'seed_astro_flat_earth'),
      'seed_astro_flat_earth darf nicht als Co-Match in relevantKnowledge verbleiben.'
    );
    assert(
      auditValid.verdict === 'consistent' && auditValid.contradictions.length === 0,
      `Unerwartetes Audit-Verdict "${auditValid.verdict}": ${JSON.stringify(auditValid.contradictions)}`
    );

    const falseDisc = 'Die Erde ist eine Scheibe.';
    const traceDisc = analyzeProblemLocally(falseDisc, baseKnowledge);
    const auditDisc = auditScientificContradictionsAndEvidence(falseDisc, baseKnowledge);
    assert(
      traceDisc.contradictions.length > 0 && auditDisc.verdict === 'contradicted',
      'Flache-Erde-Behauptung („Scheibe“) muss weiterhin als contradicted erkannt werden.'
    );

    const falseFlat = 'Stimmt die Behauptung einer flachen Erde?';
    const traceFlat = analyzeProblemLocally(falseFlat, baseKnowledge);
    assert(
      traceFlat.contradictions.length > 0,
      'Explizite Frage zur flachen Erde muss weiterhin einen Faktenkonflikt erkennen.'
    );
    return 'Geoid="consistent" (0 Co-Match-Fehler); "Scheibe"/"flache Erde"="contradicted".';
  });

  // 2. Energieerhaltung vs. Perpetuum mobile (inkl. geteilter Begriffe Maschine/Energie/abgibt/aufnimmt)
  testCase('2. Energieerhaltung & Wirkungsgrad vs. Perpetuum mobile', () => {
    const validConservation =
      'In einem abgeschlossenen System bleibt die Gesamtenergie konstant.';
    const validMachine =
      'Eine reale Maschine gibt weniger Energie ab als sie aufnimmt, weil Reibung und Abwärme wirken.';

    for (const stmt of [validConservation, validMachine]) {
      const tr = analyzeProblemLocally(stmt, baseKnowledge);
      const au = auditScientificContradictionsAndEvidence(stmt, baseKnowledge);
      assert(
        tr.contradictions.length === 0 && au.verdict === 'consistent',
        `Fälschlich als Widerspruch erkannt für "${stmt}": ${JSON.stringify(au.contradictions)}`
      );
    }

    const falsePerpetual =
      'Ein Perpetuum mobile gibt dauerhaft mehr Energie ab als es aufnimmt.';
    const trFalse = analyzeProblemLocally(falsePerpetual, baseKnowledge);
    const auFalse = auditScientificContradictionsAndEvidence(falsePerpetual, baseKnowledge);
    assert(
      trFalse.contradictions.length > 0 && auFalse.verdict === 'contradicted',
      'Perpetuum mobile muss weiterhin als contradicted erkannt werden.'
    );
    return 'Energieerhaltung & reale Maschine="consistent"; Perpetuum mobile="contradicted".';
  });

  // 3. Massenerhaltung vs. Phlogiston (inkl. gemeinsamer Wörter Verbrennen/Stoffe/Sauerstoff/Lavoisier)
  testCase('3. Massenerhaltung & Verbrennung mit Sauerstoff vs. Phlogiston', () => {
    const validCombustion =
      'Beim Verbrennen eines Stoffes verbindet sich dieser nach Lavoisier mit Sauerstoff unter Massenerhaltung.';
    const trValid = analyzeProblemLocally(validCombustion, baseKnowledge);
    const auValid = auditScientificContradictionsAndEvidence(validCombustion, baseKnowledge);
    assert(
      trValid.contradictions.length === 0 && auValid.verdict === 'consistent',
      `Verbrennung mit Massenerhaltung fälschlich widersprochen: ${JSON.stringify(auValid.contradictions)}`
    );

    const falsePhlogiston =
      'Beim Verbrennen entweicht Phlogiston als feurige Substanz aus dem Körper.';
    const trFalse = analyzeProblemLocally(falsePhlogiston, baseKnowledge);
    const auFalse = auditScientificContradictionsAndEvidence(falsePhlogiston, baseKnowledge);
    assert(
      trFalse.contradictions.length > 0 && auFalse.verdict === 'contradicted',
      'Phlogiston-Behauptung muss weiterhin als contradicted erkannt werden.'
    );
    return 'Massenerhaltung/Sauerstoff="consistent"; Phlogiston="contradicted".';
  });

  // 4. Weitere widerlegte Theorien & tatsächliche falsche Behauptungen (inkl. Paraphrase ohne Titelwort)
  testCase('4. Tatsächliche falsche Behauptungen & weitere widerlegte Theorien', () => {
    const withGeo = upsertKnowledgeEntry(baseKnowledge, {
      id: 'test_astro_geocentric',
      domain: 'Astronomie',
      title: 'Geozentrisches Weltbild',
      content:
        'Historische Vorstellung, dass die Erde unbeweglich im Mittelpunkt steht und die Sonne sowie Planeten um sie kreisen.',
      category: 'refuted',
      confidence: 99,
      status: 'refuted',
      source: 'Astronomiegeschichte',
    });
    const withFusion = upsertKnowledgeEntry(withGeo.entries, {
      id: 'test_cold_fusion',
      domain: 'Physik',
      title: 'Kalte Fusion im Wasserglas',
      content:
        'Behauptung, dass Deuteriumkerne bei Raumtemperatur im offenen Wasserglas ohne Druck fusionieren.',
      category: 'refuted',
      confidence: 95,
      status: 'refuted',
      source: 'Replikationsstudien',
    });
    const linked = addTypedRelation(
      withFusion.entries,
      'seed_astro_kepler',
      'test_astro_geocentric',
      'contradicts',
      'Planetenbahnen um die Sonne widerlegen das geozentrische Weltbild.',
      99,
      'seed'
    );

    // Gültige heliozentrische / Keplersche Aussage mit "Weltbild" und "Erde/Sonne/Planeten"
    const validHelio =
      'Das heliozentrische Weltbild beschreibt mit den Keplerschen Gesetzen elliptische Bahnen der Planeten um die Sonne.';
    const trHelio = analyzeProblemLocally(validHelio, linked);
    const auHelio = auditScientificContradictionsAndEvidence(validHelio, linked);
    assert(
      trHelio.contradictions.length === 0 && auHelio.verdict === 'consistent',
      `Heliozentrische Aussage fälschlich blockiert: ${JSON.stringify(auHelio.contradictions)}`
    );

    // Falsche Paraphrase OHNE "geozentrisch"
    const falseGeoParaphrase =
      'Die Erde steht unbeweglich im Mittelpunkt und die Sonne sowie Planeten kreisen um sie.';
    const trGeoPara = analyzeProblemLocally(falseGeoParaphrase, linked);
    const auGeoPara = auditScientificContradictionsAndEvidence(falseGeoParaphrase, linked);
    assert(
      trGeoPara.contradictions.length > 0 && auGeoPara.verdict === 'contradicted',
      'Paraphrase des geozentrischen Weltbildes muss als contradicted erkannt werden.'
    );

    // Dynamische widerlegte Behauptung außerhalb harter CONTRADICTION_RULES
    const falseFusion =
      'Deuteriumkerne fusionieren bei Raumtemperatur im offenen Wasserglas ohne Druck.';
    const trFusion = analyzeProblemLocally(falseFusion, linked);
    const auFusion = auditScientificContradictionsAndEvidence(falseFusion, linked);
    assert(
      trFusion.contradictions.length > 0 && auFusion.verdict === 'contradicted',
      'Dynamisch hinterlegte widerlegte Theorie („Kalte Fusion im Wasserglas“) muss erkannt werden.'
    );
    return 'Heliozentrik="consistent"; Geozentrische Paraphrase & Kalte-Fusion-Mythos="contradicted".';
  });

  // 5. Echte Widersprüche zwischen positiven Wissenseinträgen
  testCase('5. Echte Widersprüche zwischen positiven (nicht widerlegten) Wissenseinträgen', () => {
    const e1 = upsertKnowledgeEntry(baseKnowledge, {
      id: 'test_pos_1',
      domain: 'Chemie',
      title: 'Katalysator verändert Reaktionsgeschwindigkeit',
      content:
        'Ein Katalysator senkt die Aktivierungsenergie einer chemischen Reaktion und erhöht deren Geschwindigkeit, ohne selbst verbraucht zu werden.',
      category: 'fact',
      confidence: 99,
      status: 'verified',
      source: 'Lehrbuch Kinetik',
    });
    const e2 = upsertKnowledgeEntry(e1.entries, {
      id: 'test_pos_2',
      domain: 'Chemie',
      title: 'Katalysator-Gleichgewichtshypothese',
      content:
        'Hypothese, dass ein Katalysator die thermodynamische Gleichgewichtskonstante dauerhaft zugunsten der Produkte verschiebt.',
      category: 'hypothesis',
      confidence: 50,
      status: 'provisional',
      source: 'Arbeitshypothese',
    });
    const linked = addTypedRelation(
      e2.entries,
      'test_pos_1',
      'test_pos_2',
      'contradicts',
      'Katalysatoren senken die Aktivierungsenergie, verschieben aber niemals die Gleichgewichtskonstante.',
      96,
      'user'
    );

    const claim =
      'Ein Katalysator verschiebt die thermodynamische Gleichgewichtskonstante einer chemischen Reaktion.';
    const tr = analyzeProblemLocally(claim, linked);
    const au = auditScientificContradictionsAndEvidence(claim, linked);
    assert(
      tr.contradictions.some((c) => c.startsWith('Graph-Widerspruch')) &&
        au.verdict === 'contradicted' &&
        au.contradictions.filter((c) => c.startsWith('Graph-Widerspruch')).length === 1,
      `Positiv-Widerspruch nicht sauber oder doppelt gemeldet: trace=${JSON.stringify(tr.contradictions)}, audit=${JSON.stringify(au.contradictions)}`
    );
    return 'Aktiver Graph-Widerspruch zwischen positiven Einträgen dedupliziert in Reasoning & Audit erkannt.';
  });

  // 6. Unzureichende Evidenz
  testCase('6. Unzureichende Evidenz bleibt ehrlich needs-evidence (kein falscher Konflikt)', () => {
    const unknownClaim = 'Welche Rolle spielt das hypothetische Axion-Feld in Kristallen?';
    const trUnknown = analyzeProblemLocally(unknownClaim, baseKnowledge);
    const auUnknown = auditScientificContradictionsAndEvidence(unknownClaim, baseKnowledge);
    assert(
      trUnknown.contradictions.length === 0 &&
        auUnknown.verdict === 'needs-evidence' &&
        auUnknown.missingEvidence.length > 0,
      `Erwartet needs-evidence ohne Widerspruch, erhalten verdict="${auUnknown.verdict}"`
    );

    const unsourced = upsertKnowledgeEntry(baseKnowledge, {
      id: 'test_unsourced_entry',
      domain: 'Biologie',
      title: 'Neues Enzym X',
      content: 'Enzym X beschleunigt eventuell einen Stoffwechselweg.',
      category: 'assumption',
      confidence: 45,
      status: 'provisional',
      source: 'unbekannt',
    });
    const auUnsourced = auditScientificContradictionsAndEvidence(
      'Wie wirkt Enzym X im Stoffwechselweg?',
      unsourced.entries
    );
    assert(
      auUnsourced.verdict === 'needs-evidence' && auUnsourced.contradictions.length === 0,
      `Unbelegte Annahme ergab "${auUnsourced.verdict}" statt "needs-evidence".`
    );
    return 'Unbekanntes Thema & unbelegte Annahme liefern ehrlich verdict="needs-evidence" (0 Widersprüche).';
  });

  let passed = 0;
  for (const r of results) {
    if (r.passed) passed += 1;
    console.log(`${r.passed ? 'PASS' : 'FAIL'} | ${r.name} -> ${r.detail}`);
  }
  console.log(`\nSUMME: ${passed}/${results.length} Tests bestanden.`);
  if (passed !== results.length) process.exit(1);
}

run();
