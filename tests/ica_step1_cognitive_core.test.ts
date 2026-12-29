/**
 * LEONIE 4.3.2 – Independent Cognitive Architecture (ICA)
 * Step ICA-2.2: CognitiveCore Adversarial Validation & Regression Testsuite
 *
 * Validiert die logische Zuverlässigkeit nach Behebung der 3 Kernschwachstellen:
 * 1. Fehlerkorrektur A: Paarweise Konsistenzprüfung (Vermeidung von Ex falso quodlibet).
 * 2. Fehlerkorrektur B: Generische Erkennung widerlegter Theorien & indirekte Kontamination.
 * 3. Fehlerkorrektur C: Generische Allaussagen-Evaluation (Gegenbeispiel vs. Scheingegenbeispiel).
 * Sowie Erhalt aller bestehenden kognitiven Fähigkeiten (Modus Ponens, Graph, Invarianz, Kreisschluss, Honest Ignorance).
 */

import { strict as assert } from 'node:assert';
import {
  CognitiveCore,
  type FormalImplicationRule,
} from '../src/services/brain/cognitiveCore';
import { SEED_KNOWLEDGE } from '../src/services/brain/seedKnowledge';

async function runTests() {
  console.log('=== Step ICA-2.2: CognitiveCore Adversarial & Regression Testsuite ===\n');

  // TEST 1: Zwei widersprüchliche positive und negative Prämissen (Fehlerkorrektur A)
  {
    const report = CognitiveCore.analyze({
      query: 'Ist Licht massebehaftet?',
      explicitPremises: [
        {
          id: 'premise_light_pos',
          statementDe: 'Licht besteht aus massebehafteten Teilchen.',
          subject: 'Licht',
          predicate: 'besteht aus Teilchen',
          object: 'massebehaftet',
          polarity: 'positive',
        },
        {
          id: 'premise_light_neg',
          statementDe: 'Licht besteht nicht aus massebehafteten Teilchen.',
          subject: 'Licht',
          predicate: 'besteht aus Teilchen',
          object: 'massebehaftet',
          polarity: 'negative',
        },
      ],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'contradicted', 'Widersprüchliche Prämissen müssen zu contradicted führen');
    assert.equal(report.contradictions.length, 1);
    assert.equal(report.contradictions[0].type, 'direct-conflict');
    assert.deepEqual(report.contradictions[0].violatingPremiseIds, ['premise_light_pos', 'premise_light_neg']);
    assert.equal(report.appliedInferenceSteps[0].ruleType, 'direct-conflict');
    console.log('[PASS] 1. Paarweise Widersprüche (positive vs. negative Polarität) sicher als direct-conflict erkannt.');
  }

  // TEST 2: Blockierte Modus-Ponens-Deduktion bei inkonsistenter Prämissenmenge (Vermeidung von Ex falso quodlibet)
  {
    const rule: FormalImplicationRule = {
      id: 'rule_light_rest_mass',
      ruleNameDe: 'Ruhemasse-Implikation',
      descriptionDe: 'Wenn Licht aus massebehafteten Teilchen besteht, besitzt es Ruhemasse.',
      antecedent: {
        subject: 'Licht',
        predicate: 'besteht aus Teilchen',
        object: 'massebehaftet',
      },
      consequent: {
        statementDe: 'Licht besitzt eine Ruhemasse größer als null.',
      },
    };

    const report = CognitiveCore.analyze({
      query: 'Besitzt Licht Ruhemasse?',
      explicitPremises: [
        {
          id: 'p_light_p',
          statementDe: 'Licht besteht aus massebehafteten Teilchen.',
          subject: 'Licht',
          predicate: 'besteht aus Teilchen',
          object: 'massebehaftet',
          polarity: 'positive',
        },
        {
          id: 'p_light_n',
          statementDe: 'Licht besteht nicht aus massebehafteten Teilchen.',
          subject: 'Licht',
          predicate: 'besteht aus Teilchen',
          object: 'massebehaftet',
          polarity: 'negative',
        },
      ],
      rules: [rule],
    });

    assert.notEqual(report.verdict, 'proven', 'Inkonsistente Prämissen dürfen KEINE Modus-Ponens-Ableitung erlauben');
    assert.equal(report.verdict, 'contradicted');
    assert.equal(report.conclusions.length, 0, 'Aus Widerspruch dürfen keine Schlüsse abgeleitet werden (Ex falso quodlibet blockiert)');
    assert.equal(report.appliedInferenceSteps.some((s) => s.ruleType === 'modus-ponens'), false);
    console.log('[PASS] 2. Modus-Ponens-Deduktion bei inkonsistenter Prämissenmenge zuverlässig blockiert.');
  }

  // TEST 3: Generische Ablehnung einer Flache-Erde-Prämisse ohne groundedEntryId (Fehlerkorrektur B)
  {
    const report = CognitiveCore.analyze({
      query: 'Welche Form hat die Erde?',
      explicitPremises: [
        {
          id: 'premise_flat_earth_plain',
          statementDe: 'Die Erde ist in Wahrheit eine flache Scheibe.',
          // KEINE groundedEntryId angegeben!
        },
      ],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'refuted', 'Flache-Erde-Behauptung muss ohne explizite groundedEntryId generisch widerlegt werden');
    assert.equal(report.contradictions.length > 0, true);
    assert.equal(report.contradictions[0].type, 'refuted-historical-claim');
    assert.equal(report.contradictions[0].involvedKnowledgeIds.includes('seed_astro_flat_earth'), true);
    assert.equal(report.appliedInferenceSteps[0].ruleType, 'refuted-premise-rejected');
    console.log('[PASS] 3. Flache-Erde-Prämisse ohne groundedEntryId generisch über KnowledgeStore abgewiesen.');
  }

  // TEST 4: Vermeidung von False Positives bei mehrdeutigen Texten (Fehlerkorrektur B)
  {
    const report = CognitiveCore.analyze({
      query: 'Welche Gase enthält die Atmosphäre?',
      explicitPremises: [
        {
          id: 'premise_earth_atmo',
          statementDe: 'Die Erde besitzt eine schützende Atmosphäre aus Stickstoff und Sauerstoff.',
        },
      ],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.notEqual(report.verdict, 'refuted', 'Neutrale Aussage über die Erde darf NICHT als widerlegt eingestuft werden');
    assert.equal(report.contradictions.length, 0, 'Keine Fehlalarme bei harmlosen Begriffen wie Erde oder Atmosphäre');
    console.log('[PASS] 4. Kein False Positive bei neutralen/mehrdeutigen Aussagen über die Erde.');
  }

  // TEST 5: Generische Allaussage mit echtem Gegenbeispiel (Fehlerkorrektur C)
  {
    const report = CognitiveCore.analyze({
      query: 'Sind alle Primzahlen ungerade?',
      explicitPremises: [
        {
          id: 'premise_all_primes_odd',
          statementDe: 'Alle Primzahlen sind ausnahmslos ungerade Zahlen.',
          isUniversal: true,
          universalSubject: 'Primzahl',
          universalProperty: 'ungerade',
        },
      ],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'refuted', 'Gegenbeispiel 2 muss die Allaussage formal falsifizieren');
    assert.equal(report.contradictions.length, 1);
    assert.equal(report.contradictions[0].type, 'counter-example');
    assert.equal(report.appliedInferenceSteps.some((s) => s.ruleType === 'universal-counterexample'), true);
    console.log('[PASS] 5. Generische Allaussage durch echtes Gegenbeispiel (2) formal falsifiziert.');
  }

  // TEST 6: Scheingegenbeispiel (z. B. 4 bei Primzahlen) wird abgewiesen (Fehlerkorrektur C)
  {
    const report = CognitiveCore.analyze({
      query: 'Widerlegt die Zahl 4 die Allaussage?',
      explicitPremises: [
        {
          id: 'premise_all_primes_odd',
          statementDe: 'Alle Primzahlen sind ungerade.',
          isUniversal: true,
          universalSubject: 'Primzahl',
          universalProperty: 'ungerade',
        },
        {
          id: 'candidate_pseudo_4',
          statementDe: 'Die Zahl 4 ist gerade.',
          subject: '4',
          predicate: 'ist',
          object: 'gerade',
        },
      ],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    // 4 erfüllt das Subjektkriterium (Primzahl) nicht -> Scheingegenbeispiel muss abgewiesen werden
    assert.notEqual(report.verdict, 'refuted', 'Scheingegenbeispiel darf die Allaussage NICHT falsifizieren');
    assert.equal(
      report.appliedInferenceSteps.some((s) => s.ruleType === 'pseudo-counterexample-rejected'),
      true,
      'Abweisung des Scheingegenbeispiels muss als Inferenzschritt dokumentiert sein'
    );
    assert.equal(report.contradictions.some((c) => c.type === 'counter-example'), false);
    console.log('[PASS] 6. Scheingegenbeispiel 4 abgewiesen: Subjektkriterium nicht erfüllt, Allaussage nicht falsifiziert.');
  }

  // TEST 7: Indirekte Abhängigkeit auf widerlegte Prämisse wird abgelehnt (Fehlerkorrektur B)
  {
    const report = CognitiveCore.analyze({
      query: 'Fallen Schiffe am Erdrand ins Nichts?',
      explicitPremises: [
        {
          id: 'premise_flat_root',
          statementDe: 'Die Erde ist eine flache Scheibe.',
        },
        {
          id: 'premise_flat_derived',
          statementDe: 'Schiffe stürzen an den äußeren Rändern der Erde in den Weltraum ab.',
          dependsOnPremiseIds: ['premise_flat_root'],
        },
      ],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'refuted', 'Indirekt kontaminierte Prämissenkette muss widerlegt werden');
    assert.equal(
      report.contradictions.some((c) => c.violatingPremiseIds.includes('premise_flat_derived')),
      true,
      'Abhängige Prämise muss in den Verletzungen aufgeführt sein'
    );
    assert.equal(
      report.appliedInferenceSteps.some((s) => s.ruleNameDe.includes('indirekte Abhängigkeit')),
      true
    );
    console.log('[PASS] 7. Indirekte Abhängigkeit auf widerlegte Prämisse zuverlässig identifiziert und abgelehnt.');
  }

  // TEST 8: Modus Ponens bei erfüllter Voraussetzung erhalten
  {
    const rsaRule: FormalImplicationRule = {
      id: 'rule_asym_crypto',
      ruleNameDe: 'Asymmetrische Kryptografie & Primfaktoren',
      descriptionDe: 'Wenn ein System asymmetrisch verschlüsselt, erfordert seine Sicherheit Primzahlfaktorisierung.',
      antecedent: {
        subject: 'RSA',
        predicate: 'ist',
        object: 'asymmetrisches Kryptoverfahren',
      },
      consequent: {
        statementDe: 'RSA erfordert große Primzahlen zur Schlüsselgenerierung.',
        subject: 'RSA',
        predicate: 'erfordert',
        object: 'große Primzahlen',
      },
    };

    const report = CognitiveCore.analyze({
      query: 'Erfordert RSA Primzahlen?',
      explicitPremises: [
        {
          id: 'premise_rsa_type',
          statementDe: 'RSA ist ein asymmetrisches Kryptoverfahren.',
          subject: 'RSA',
          predicate: 'ist',
          object: 'asymmetrisches Kryptoverfahren',
          domain: 'Informatik',
        },
      ],
      rules: [rsaRule],
    });

    assert.equal(report.verdict, 'proven', 'Modus Ponens muss den Schluss formal beweisen');
    assert.equal(report.conclusions.length, 1);
    assert.equal(report.conclusions[0], 'RSA erfordert große Primzahlen zur Schlüsselgenerierung.');
    assert.equal(report.appliedInferenceSteps[0].ruleType, 'modus-ponens');
    console.log('[PASS] 8. Modus Ponens bei erfüllter Voraussetzung erhalten.');
  }

  // TEST 9: Ehrliche Enthaltung bei fehlendem Wissen (Honest Ignorance) erhalten
  {
    const report = CognitiveCore.analyze({
      query: 'Wie hoch ist die Methankonzentration im hypothetischen Tiefenozean von Exoplanet LHS-1140b?',
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'insufficient-evidence', 'Fehlendes Wissen muss zu honest ignorance führen');
    assert.equal(report.conclusions.length, 0);
    assert.equal(report.confidenceGrade, 'none');
    assert.equal(report.missingEvidenceNotes.length > 0, true);
    console.log('[PASS] 9. Ehrliche Enthaltung bei fehlendem Wissen verifiziert.');
  }

  // TEST 10: Herkunftskette & Provenance-Nachvollziehbarkeit erhalten
  {
    const customRule: FormalImplicationRule = {
      id: 'rule_cell_atp',
      ruleNameDe: 'Zellatmungs-Phosphorylierung',
      descriptionDe: 'Wenn Glukose oxidiert wird, entsteht ATP.',
      antecedent: {
        matchPattern: /oxidation von glukose/i,
      },
      consequent: {
        statementDe: 'In der Zelle wird chemische Energie in Form von ATP gebunden.',
      },
    };

    const report = CognitiveCore.analyze({
      query: 'Was entsteht bei der Verstoffwechselung von Glukose?',
      explicitPremises: [
        {
          id: 'premise_glycolysis',
          statementDe: 'Die aerobe Zellatmung beinhaltet die vollständige Oxidation von Glukose.',
          domain: 'Biologie',
        },
      ],
      rules: [customRule],
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'proven');
    assert.equal(report.appliedInferenceSteps.length, 1);
    assert.equal(Boolean(report.appliedInferenceSteps[0].provenance), true);
    assert.equal(report.provenanceTrace.length > 0, true);
    console.log('[PASS] 10. Vollständige Herkunftskette und Provenance-Nachweis intakt.');
  }

  // TEST 11: Topologischer Graphpfad (isLogicalProof: false) erhalten
  {
    const report = CognitiveCore.analyze({
      query: 'Hängen die Allgemeine Relativitätstheorie und die Bahnen der Satelliten zusammen?',
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'plausible');
    assert.equal(report.relationalGraphPaths.length > 0, true);
    assert.equal(report.relationalGraphPaths[0].isLogicalProof, false, 'isLogicalProof MUSS strikt false sein');
    console.log('[PASS] 11. Graphpfad als relationale Verknüpfung (isLogicalProof: false) erhalten.');
  }

  // TEST 12: Physikalische Invarianz (Energieerhaltung / Perpetuum Mobile) erhalten
  {
    const report = CognitiveCore.analyze({
      query: 'Eine Maschine erzeugt dauerhaft 150 kJ Arbeit aus 100 kJ zugeführter Wärme und liefert Energie aus dem Nichts.',
      knowledgeEntries: SEED_KNOWLEDGE,
    });

    assert.equal(report.verdict, 'contradicted');
    assert.equal(report.contradictions[0].type, 'invariant-violation');
    assert.equal(report.appliedInferenceSteps[0].ruleType, 'physical-invariant-violation');
    console.log('[PASS] 12. Physikalische Erhaltungssatz-Invarianz erhalten.');
  }

  // TEST 13: Ungestützter Kreisschluss erhalten
  {
    const report = CognitiveCore.analyze({
      query: 'Beweise die Gültigkeit von Hypothese Alpha.',
      explicitPremises: [
        {
          id: 'premise_alpha',
          statementDe: 'Hypothese Alpha ist wahr, weil Hypothese Beta wahr ist.',
          dependsOnPremiseIds: ['premise_beta'],
        },
        {
          id: 'premise_beta',
          statementDe: 'Hypothese Beta ist wahr, weil Hypothese Alpha wahr ist.',
          dependsOnPremiseIds: ['premise_alpha'],
        },
      ],
    });

    assert.equal(report.verdict, 'circular');
    assert.equal(report.appliedInferenceSteps[0].ruleType, 'circular-reasoning-blocked');
    console.log('[PASS] 13. Ungestützter Kreisschluss zuverlässig blockiert.');
  }

  console.log('\nSUMME: 13/13 Step ICA-2.2 Adversarial & Regression Tests erfolgreich bestanden!');
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
