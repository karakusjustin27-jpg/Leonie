/**
 * LEONIE 4.3.2 – Phase 2.3-Pre, Schritt 1: Isolated Reproducible Tests
 *
 * Verifies that `auditScientificContradictionsAndEvidence()` and
 * `verifyHypothesisLocally()` do NOT treat scientifically refuted seed
 * theories (Perpetuum mobile, Phlogiston, Geozentrisches Weltbild) as
 * contradictions against valid scientific principles, while still detecting
 * genuine active contradictions between positive statements and still
 * rejecting refuted claims themselves.
 *
 * Zero side effects: operates strictly on in-memory copies.
 */

import { SEED_KNOWLEDGE } from '../src/services/brain/seedKnowledge';
import {
  addTypedRelation,
  ensureSeedCrossDomainRelations,
} from '../src/services/brain/knowledgeGraph';
import { upsertKnowledgeEntry } from '../src/services/brain/knowledgeStore';
import {
  auditScientificContradictionsAndEvidence,
  formulateHypothesisFromContext,
  verifyHypothesisLocally,
} from '../src/services/brain/scientificSynthesis';

interface TestCaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

function assertCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function runTests(): void {
  const results: TestCaseResult[] = [];
  const baseKnowledge = ensureSeedCrossDomainRelations(
    SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }))
  );

  const check = (name: string, fn: () => string) => {
    try {
      const detail = fn();
      results.push({ name, passed: true, detail });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      results.push({ name, passed: false, detail });
    }
  };

  // 1. Energieerhaltungssatz must NOT falsely contradict due to seed_phys_perpetuum
  check('1. Energieerhaltungssatz ohne falschen Perpetuum-mobile-Widerspruch', () => {
    const claim =
      'In einem abgeschlossenen System bleibt die Gesamtenergie konstant (Energieerhaltungssatz).';
    const audit = auditScientificContradictionsAndEvidence(claim, baseKnowledge);
    assertCondition(
      audit.verdict === 'consistent',
      `Erwartet verdict="consistent", erhalten "${audit.verdict}" mit Widersprüchen: ${JSON.stringify(audit.contradictions)}`
    );
    assertCondition(
      audit.contradictions.length === 0,
      `Erwartet 0 Widersprüche, erhalten: ${JSON.stringify(audit.contradictions)}`
    );
    assertCondition(
      audit.supportingEntries.some((s) => s.id === 'seed_phys_energy'),
      'seed_phys_energy sollte als stützender Eintrag erkannt werden.'
    );

    const hyp = formulateHypothesisFromContext({
      title: 'Hypothese zur mechanischen Energieumwandlung',
      claimDe: claim,
      domain: 'Physik',
      falsificationCriteria:
        'Beobachtung eines abgeschlossenen Systems mit spontaner Netto-Energieerzeugung.',
      supportingEntryIds: ['seed_phys_energy'],
      knowledge: baseKnowledge,
    });
    const verified = verifyHypothesisLocally(hyp, baseKnowledge);
    assertCondition(
      verified.audit.verdict === 'consistent' &&
        verified.updatedHypothesis.scientificMeta?.hypothesisTestStatus === 'supported',
      `verifyHypothesisLocally lieferte verdict="${verified.audit.verdict}", status="${verified.updatedHypothesis.scientificMeta?.hypothesisTestStatus}"`
    );
    return 'verdict="consistent", hypothesisTestStatus="supported", 0 falsche Graph-Widersprüche.';
  });

  // 2. Claim asserting Perpetuum mobile MUST still be flagged as contradicted
  check('2. Tatsächliche Perpetuum-mobile-Behauptung bleibt widersprüchlich', () => {
    const claim =
      'Ein Perpetuum mobile gibt dauerhaft mehr Energie ab als es aufnimmt und erzeugt Energie aus dem Nichts.';
    const audit = auditScientificContradictionsAndEvidence(claim, baseKnowledge);
    assertCondition(
      audit.verdict === 'contradicted' && audit.contradictions.length > 0,
      `Perpetuum-Behauptung wurde nicht als contradicted erkannt (verdict="${audit.verdict}").`
    );
    return `Erkannt als "${audit.verdict}" (${audit.contradictions.length} Widerspruch/Widersprüche).`;
  });

  // 3. Genuine active contradiction between TWO non-refuted positive statements
  check('3. Echter Widerspruch zwischen zwei positiven (nicht widerlegten) Aussagen', () => {
    const e1Res = upsertKnowledgeEntry(baseKnowledge, {
      id: 'test_pos_wave',
      domain: 'Physik',
      title: 'Elektronenbeugung am Doppelspalt',
      content:
        'Elektronen zeigen am Doppelspalt ein Interferenzmuster und besitzen Welleneigenschaften.',
      category: 'fact',
      confidence: 99,
      status: 'verified',
      source: 'Quantenmechanik Lehrbuch / Experiment',
    });
    const e2Res = upsertKnowledgeEntry(e1Res.entries, {
      id: 'test_pos_classical_only',
      domain: 'Physik',
      title: 'Rein klassische Punktbahn-Hypothese für Elektronen',
      content:
        'Elektronen folgen am Doppelspalt ausschließlich klassischen Punktbahnen ohne jegliche Interferenz.',
      category: 'hypothesis',
      confidence: 55,
      status: 'provisional',
      source: 'Laborhypothese Alpha',
    });
    const linked = addTypedRelation(
      e2Res.entries,
      'test_pos_wave',
      'test_pos_classical_only',
      'contradicts',
      'Interferenzmuster widerlegen rein klassische punktmechanische Bahnen ohne Wellenanteil.',
      95,
      'user'
    );

    const audit = auditScientificContradictionsAndEvidence(
      'Elektronen folgen am Doppelspalt ausschließlich klassischen Punktbahnen ohne jegliche Interferenz.',
      linked
    );
    assertCondition(
      audit.verdict === 'contradicted',
      `Erwartet verdict="contradicted", erhalten "${audit.verdict}"`
    );
    assertCondition(
      audit.contradictions.some((c) => c.startsWith('Graph-Widerspruch')),
      `Erwartet Graph-Widerspruch in contradictions, erhalten: ${JSON.stringify(audit.contradictions)}`
    );
    return `Aktiver Graph-Widerspruch zuverlässig erkannt (${audit.contradictions[0]}).`;
  });

  // 4. Massenerhaltung must NOT falsely contradict due to seed_chem_phlogiston,
  //    while a Phlogiston claim MUST still be rejected.
  check('4. Massenerhaltung vs. widerlegte Phlogiston-Seed-Theorie', () => {
    const validAudit = auditScientificContradictionsAndEvidence(
      'Bei chemischen Reaktionen im geschlossenen System bleibt die Gesamtmasse der Ausgangsstoffe und Produkte erhalten.',
      baseKnowledge
    );
    assertCondition(
      validAudit.verdict === 'consistent' && validAudit.contradictions.length === 0,
      `Massenerhaltung wurde fälschlich als "${validAudit.verdict}" eingestuft: ${JSON.stringify(validAudit.contradictions)}`
    );

    const phlogistonAudit = auditScientificContradictionsAndEvidence(
      'Beim Verbrennen entweicht Phlogiston als feurige Substanz aus dem Stoff.',
      baseKnowledge
    );
    assertCondition(
      phlogistonAudit.verdict === 'contradicted' && phlogistonAudit.contradictions.length > 0,
      `Phlogiston-Behauptung wurde nicht als contradicted erkannt (verdict="${phlogistonAudit.verdict}").`
    );
    return 'Massenerhaltung="consistent", Phlogiston-Behauptung="contradicted".';
  });

  // 5. Keplersche Gesetze / Heliozentrisches Modell vs. widerlegtes Geozentrisches Weltbild
  check('5. Keplersche Gesetze vs. widerlegtes Geozentrisches Weltbild', () => {
    const withGeocentric = upsertKnowledgeEntry(baseKnowledge, {
      id: 'test_astro_geocentric',
      domain: 'Astronomie',
      title: 'Geozentrisches Weltbild',
      content:
        'Historische Vorstellung, dass die Erde unbeweglich im Mittelpunkt steht und die Himmelskörper um sie kreisen.',
      category: 'refuted',
      confidence: 99,
      status: 'refuted',
      source: 'Astronomiegeschichte / Kopernikus & Kepler',
    });
    const linked = addTypedRelation(
      withGeocentric.entries,
      'seed_astro_kepler',
      'test_astro_geocentric',
      'contradicts',
      'Elliptische Bahnen um die Sonne widerlegen das geozentrische Weltbild.',
      99,
      'seed'
    );

    const keplerAudit = auditScientificContradictionsAndEvidence(
      'Die Keplerschen Gesetze beschreiben elliptische Bahnen mit der Sonne in einem Brennpunkt.',
      linked
    );
    assertCondition(
      keplerAudit.verdict === 'consistent' && keplerAudit.contradictions.length === 0,
      `Keplersche Gesetze fälschlich als "${keplerAudit.verdict}" eingestuft: ${JSON.stringify(keplerAudit.contradictions)}`
    );

    const geoAudit = auditScientificContradictionsAndEvidence(
      'Das geozentrische Weltbild besagt, dass die Erde unbeweglich im Mittelpunkt steht.',
      linked
    );
    assertCondition(
      geoAudit.verdict === 'contradicted' && geoAudit.contradictions.length > 0,
      `Geozentrisches Weltbild wurde nicht als contradicted erkannt (verdict="${geoAudit.verdict}").`
    );
    return 'Keplersche Gesetze="consistent", Geozentrisches Weltbild="contradicted".';
  });

  // 6. Distinguish missing evidence ('needs-evidence') from contradictions ('contradicted')
  check('6. Unterscheidung fehlender Belege vs. echter Widersprüche', () => {
    const unverifiedRes = upsertKnowledgeEntry(baseKnowledge, {
      id: 'test_unverified_claim',
      domain: 'Physik',
      title: 'Ungeprüfte Supraleiter-Skizze',
      content: 'Vorläufige Notiz ohne Quellenbeleg.',
      category: 'assumption',
      confidence: 45,
      status: 'provisional',
      source: 'unbekannt',
    });
    const audit = auditScientificContradictionsAndEvidence(
      'Supraleiter-Skizze vorläufige Notiz',
      unverifiedRes.entries
    );
    assertCondition(
      audit.verdict === 'needs-evidence' &&
        audit.contradictions.length === 0 &&
        audit.missingEvidence.length > 0,
      `Erwartet needs-evidence ohne Widerspruch, erhalten verdict="${audit.verdict}", contradictions=${JSON.stringify(audit.contradictions)}`
    );
    return 'Fehlende Quelle ergibt ehrlich verdict="needs-evidence" statt "contradicted".';
  });

  let passedCount = 0;
  for (const r of results) {
    if (r.passed) passedCount += 1;
    console.log(`${r.passed ? 'PASS' : 'FAIL'} | ${r.name} -> ${r.detail}`);
  }
  console.log(`\nSUMME: ${passedCount}/${results.length} Tests bestanden.`);

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runTests();
