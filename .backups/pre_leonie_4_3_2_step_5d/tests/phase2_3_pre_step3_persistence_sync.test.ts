/**
 * LEONIE 4.3.2 – Phase 2.3-Pre, Schritt 3 Regressionstests
 * Zentrale Persistenz-Synchronisation zwischen App.tsx (`brainMeta`) und pseStore.ts (`ResearchCase[]`).
 *
 * Isoliert gegen In-Memory-localStorage (ohne Seiteneffekte auf echte Browser-Daten).
 * Ausführen via:
 *   ./node_modules/.bin/tsx tests/phase2_3_pre_step3_persistence_sync.test.ts
 */

import assert from 'node:assert/strict';

function createMemoryStorage() {
  const store = new Map<string, string>();
  let failWrites = false;
  return {
    getItem(key: string): string | null {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      if (failWrites) {
        throw new Error('QuotaExceededError (simuliert)');
      }
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    get length(): number {
      return store.size;
    },
    setFailWrites(flag: boolean): void {
      failWrites = flag;
    },
  };
}

const mockStorage = createMemoryStorage();
const previousWindow = (globalThis as { window?: unknown }).window;
(globalThis as { window: unknown }).window = {
  localStorage: mockStorage,
};

import {
  createErrorRecord,
  createLearningTask,
  loadBrainMeta,
  type BrainMetaState,
} from '../src/services/brain/learningEngine';
import { appendLearningLog } from '../src/services/brain/autonomousPlanner';
import {
  createResearchCase,
  deleteResearchCase,
  loadResearchCases,
  persistBrainMetaSafely,
  readAuthoritativeResearchCases,
  sanitizeResearchCases,
  subscribeResearchCases,
  updateResearchCase,
} from '../src/services/brain/pseStore';
import {
  loadKnowledge,
  saveKnowledge,
  upsertKnowledgeEntry,
} from '../src/services/brain/knowledgeStore';
import {
  createBrainSnapshot,
  listSnapshots,
  runBrainSelfTests,
} from '../src/services/brain/safetyGuard';
import {
  DEFAULT_PERSONALITY,
  DEFAULT_VOICE,
  exportAllData,
  parseImportedBackup,
} from '../src/utils/storage';
import type { ResearchCase } from '../src/types/pse';

function resetStorage(): void {
  mockStorage.setFailWrites(false);
  mockStorage.clear();
}

let passed = 0;
function testCase(name: string, fn: () => void): void {
  resetStorage();
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Phase 2.3-Pre, Schritt 3: Persistence Sync Regression Tests ===');

testCase('1. Veralteter React-State überschreibt keine neueren ResearchCases (inkl. Logs/Budget/Tasks)', () => {
  // Ausgangszustand wie beim App-Start in App.tsx (brainMeta hat noch researchCases: [])
  const staleReactBrainMeta: BrainMetaState = loadBrainMeta();
  assert.equal(staleReactBrainMeta.researchCases?.length ?? 0, 0);

  // Subscriber (wie App.tsx useEffect) lauscht auf direkte pseStore-Schreibvorgänge
  const observedFromSubscriber: ResearchCase[][] = [];
  const unsub = subscribeResearchCases((cases) => {
    observedFromSubscriber.push(cases);
  });

  // pseStore legt direkt einen ResearchCase in leonie_v2_brain_meta_v1 an
  const created = createResearchCase({
    id: 'rcase_sync_1',
    title: 'Carnot-Wirkungsgrad Analyse',
    domain: 'Physik',
    researchQuestion: 'Wie hängt der maximale Wirkungsgrad von T_cold und T_hot ab?',
  });
  assert.ok(created, 'ResearchCase sollte angelegt worden sein');
  assert.equal(observedFromSubscriber.length, 1);
  assert.equal(observedFromSubscriber[0][0].id, 'rcase_sync_1');

  // Nun ändert die App ein anderes BrainMeta-Feld (Tasks + Logs + Budget) auf Basis des VERALTETEN React-States
  const task = createLearningTask('Physik', 'Thermodynamische Hauptsätze wiederholen', 'Praxis');
  const staleDraftWithNewTask: BrainMetaState = {
    ...staleReactBrainMeta, // enthält NOCH researchCases: []!
    tasks: [task],
    budget: {
      ...staleReactBrainMeta.budget,
      callsUsedToday: staleReactBrainMeta.budget.callsUsedToday + 1,
    },
    logs: appendLearningLog(
      staleReactBrainMeta.logs,
      'task-created',
      'Neue Lernaufgabe',
      true,
      'Physik'
    ),
  };

  const committed = persistBrainMetaSafely(staleDraftWithNewTask);

  // Prüfungen: ResearchCase ist sowohl im Rückgabewert als auch nach Reload erhalten UND Task/Budget/Logs wurden gespeichert
  assert.equal(committed.researchCases?.length, 1, 'Committed state muss persistierten ResearchCase enthalten');
  assert.equal(committed.researchCases?.[0].id, 'rcase_sync_1');
  assert.equal(committed.tasks.length, 1);

  const reloadedCases = loadResearchCases();
  const reloadedMeta = loadBrainMeta();
  assert.equal(reloadedCases.length, 1, 'Persisted ResearchCase darf nicht verloren gehen');
  assert.equal(reloadedCases[0].id, 'rcase_sync_1');
  assert.equal(reloadedMeta.tasks.length, 1);
  assert.equal(reloadedMeta.logs.length, 1);
  assert.equal(reloadedMeta.budget.callsUsedToday, 1);
  assert.equal(reloadedMeta.researchCases?.length, 1);

  unsub();
});

testCase('2. Sequenzielle ResearchCase-Updates & Löschungen (kein Wiederauferstehen durch veralteten State)', () => {
  const c1 = createResearchCase({
    id: 'rcase_seq_1',
    title: 'Kinetik 1. Ordnung',
    domain: 'Chemie',
    researchQuestion: 'Wie verhält sich die Halbwertszeit zur Geschwindigkeitskonstante?',
  });
  const c2 = createResearchCase({
    id: 'rcase_seq_2',
    title: 'Enzymkinetik Michaelis-Menten',
    domain: 'Biologie',
    researchQuestion: 'Welche Bedeutung hat K_M?',
  });
  assert.ok(c1 && c2);

  // Simuliere veralteten React-State, der beide Fälle enthält
  const staleMetaWithBoth: BrainMetaState = loadBrainMeta();
  assert.equal(staleMetaWithBoth.researchCases?.length, 2);

  // Direktes Update an Fall 1 + Löschung von Fall 2 in pseStore
  const updated = updateResearchCase('rcase_seq_1', {
    stage: 'evidence-collected',
    sources: [
      {
        id: 'src_1',
        title: 'Atkins Physikalische Chemie',
        sourceKind: 'textbook',
        retrievedAt: new Date().toISOString(),
        provisional: true,
        confidenceCap: 90,
        claims: ['t_1/2 = ln(2) / k ist konzentrationsunabhängig bei 1. Ordnung.'],
        conflictFlag: false,
      },
    ],
  });
  assert.equal(updated?.stage, 'evidence-collected');
  assert.equal(deleteResearchCase('rcase_seq_2'), true);

  // Nun schreibt App.tsx mit dem veralteten Snapshot (enthält noch rcase_seq_2 und altes rcase_seq_1!)
  const committedAfterDelete = persistBrainMetaSafely({
    ...staleMetaWithBoth,
    errors: [createErrorRecord('Testfehler', 'Kleinigkeit', 'Prüfen')],
  });

  assert.equal(committedAfterDelete.researchCases?.length, 1, 'Gelöschter Fall darf nicht wiederauferstehen');
  assert.equal(committedAfterDelete.researchCases?.[0].id, 'rcase_seq_1');
  assert.equal(committedAfterDelete.researchCases?.[0].stage, 'evidence-collected');
  assert.equal(committedAfterDelete.researchCases?.[0].sources.length, 1);
  assert.equal(committedAfterDelete.errors.length, 1);

  // Auch das Löschen ALLER ResearchCases (`[]`) darf durch veralteten React-State nicht rückgängig gemacht werden
  assert.equal(deleteResearchCase('rcase_seq_1'), true);
  assert.equal(loadResearchCases().length, 0);

  const afterAllDeleted = persistBrainMetaSafely({
    ...staleMetaWithBoth, // enthält immer noch 2 alte Fälle!
    logs: appendLearningLog(
      staleMetaWithBoth.logs,
      'reviewed',
      'Log nach Komplettlöschung',
      true
    ),
  });
  assert.equal(afterAllDeleted.researchCases?.length, 0, 'Leeres persistiertes researchCases-Array darf nicht durch veralteten State überschrieben werden');
  assert.equal(loadResearchCases().length, 0);
  assert.equal(loadBrainMeta().logs[0].message, 'Log nach Komplettlöschung');
});

testCase('3. Reload-Verhalten & Snapshot Create / Restore (authoritativeResearchCases)', () => {
  const initialKnowledge = loadKnowledge();
  const c1 = createResearchCase({
    id: 'rcase_snap_1',
    title: 'Bayes-Theorem Diagnostik',
    domain: 'Mathematik',
    researchQuestion: 'Wie beeinflusst die Basisrate den positiven Vorhersagewert?',
  });
  assert.ok(c1);

  // Simuliere veralteten React-State ohne c1, aber readAuthoritativeResearchCases liefert c1 für den Snapshot
  const staleCasesInReact: ResearchCase[] = [];
  const snapshotCases = readAuthoritativeResearchCases(staleCasesInReact);
  assert.equal(snapshotCases.length, 1);

  const snapRes = createBrainSnapshot(
    'Vor Umbau',
    initialKnowledge,
    [],
    [],
    [],
    [],
    DEFAULT_PERSONALITY,
    { researchCases: snapshotCases }
  );
  assert.equal(snapRes.snapshot.researchCases?.length, 1);

  // Nach Snapshot: weiterer Fall angelegt, erster gelöscht
  createResearchCase({
    id: 'rcase_snap_extra',
    title: 'Temporärer Fall',
    domain: 'Informatik',
    researchQuestion: 'Wird beim Restore ersetzt?',
  });
  deleteResearchCase('rcase_snap_1');
  assert.equal(loadResearchCases().map((c) => c.id).join(','), 'rcase_snap_extra');

  // Snapshot-Restore nutzt authoritativeResearchCases: true -> überschreibt gezielt mit Snapshot-Stand
  const restoredObserved: ResearchCase[][] = [];
  const unsub = subscribeResearchCases((cases) => restoredObserved.push(cases));

  const currentMeta = loadBrainMeta();
  const restored = persistBrainMetaSafely(
    {
      ...currentMeta,
      researchCases: sanitizeResearchCases(snapRes.snapshot.researchCases),
    },
    { authoritativeResearchCases: true }
  );

  assert.equal(restored.researchCases?.length, 1);
  assert.equal(restored.researchCases?.[0].id, 'rcase_snap_1');
  assert.equal(restoredObserved.length, 1);
  assert.equal(restoredObserved[0][0].id, 'rcase_snap_1');

  // Simulierter App-Reload
  const afterReloadCases = loadResearchCases();
  const afterReloadMeta = loadBrainMeta();
  const snapshotsAfterReload = listSnapshots();
  assert.equal(afterReloadCases.length, 1);
  assert.equal(afterReloadCases[0].id, 'rcase_snap_1');
  assert.equal(afterReloadMeta.researchCases?.length, 1);
  assert.equal(snapshotsAfterReload.length, 1);

  unsub();
});

testCase('4. Gleichzeitige Änderungen an Knowledge Store und ResearchCases bleiben strikt getrennt & konsistent', () => {
  const meta0 = loadBrainMeta();
  const initialKnowledge = loadKnowledge();
  const initialCount = initialKnowledge.length;

  // Parallele Operationen: Wissens-Update in leonie_v2_knowledge_v1 + ResearchCase + BrainMeta
  const upserted = upsertKnowledgeEntry(initialKnowledge, {
    domain: 'Physik',
    title: 'Satz von Noether',
    content: 'Jeder differenzierbaren Symmetrie entspricht eine Erhaltungsgröße.',
    category: 'fact',
    confidence: 95,
    source: 'Lehrbuch Physik',
    origin: 'user',
  });
  assert.equal(saveKnowledge(upserted.entries), true);

  const research = createResearchCase({
    id: 'rcase_parallel_1',
    title: 'Offene Forschungsfrage zu Nichtgleichgewichts-Thermodynamik',
    domain: 'Physik',
    researchQuestion: 'Welche Grenzen gelten für den Onsager-Reziprozitätssatz?',
  });
  assert.ok(research);

  // Veraltetes BrainMeta (ohne rcase_parallel_1) committet neues Ziel
  persistBrainMetaSafely({
    ...meta0,
    goals: [
      {
        id: 'goal_1',
        domain: 'Physik',
        relatedDomains: ['Mathematik'],
        title: 'Thermodynamik vertiefen',
        rationale: 'Transfer ausbauen',
        importanceScore: 85,
        urgencyScore: 70,
        estimatedApiCalls: 2,
        targetMastery: 80,
        status: 'active',
        linkedTaskIds: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
  });

  // Nach Reload: beide Speicher sind konsistent & sauber getrennt (ResearchCase nicht im Knowledge Store!)
  const reloadedKnowledge = loadKnowledge();
  const reloadedMeta = loadBrainMeta();
  assert.equal(reloadedKnowledge.length, initialCount + 1);
  assert.ok(reloadedKnowledge.some((e) => e.title === 'Satz von Noether'));
  assert.ok(!reloadedKnowledge.some((e) => e.id === 'rcase_parallel_1'));
  assert.equal(reloadedMeta.researchCases?.length, 1);
  assert.equal(reloadedMeta.researchCases?.[0].id, 'rcase_parallel_1');
  assert.equal(reloadedMeta.goals.length, 1);
});

testCase('5. Vollständiges Backup Export / Import (v6) erhält alle BrainMeta-Felder & ResearchCases', () => {
  const kRes = upsertKnowledgeEntry(loadKnowledge(), {
    domain: 'Chemie',
    title: 'Le-Chatelier-Prinzip',
    content: 'Ein gestörtes Gleichgewicht weicht dem äußeren Zwang aus.',
    category: 'fact',
    confidence: 94,
    source: 'Chemie-Lehrbuch',
    origin: 'user',
  });
  saveKnowledge(kRes.entries);

  const createdCase = createResearchCase({
    id: 'rcase_backup_1',
    title: 'Katalyse-Aktivierungsenergie',
    domain: 'Chemie',
    researchQuestion: 'Senkt ein Katalysator die Gleichgewichtskonstante oder nur die Aktivierungsenergie?',
  });
  assert.ok(createdCase);

  const currentBefore = loadBrainMeta();
  const metaBeforeExport = persistBrainMetaSafely({
    ...currentBefore,
    logs: appendLearningLog(currentBefore.logs, 'learned', 'Backup-Testlog', true, 'Chemie'),
  });

  const exportedJson = exportAllData([], [], DEFAULT_PERSONALITY, DEFAULT_VOICE, {
    version: 6,
    knowledge: kRes.entries,
    tasks: metaBeforeExport.tasks,
    errors: metaBeforeExport.errors,
    proposals: metaBeforeExport.proposals,
    snapshots: [],
    lastSelfTest: null,
    quizzes: metaBeforeExport.quizzes,
    logs: metaBeforeExport.logs,
    budget: metaBeforeExport.budget,
    evolutionProposals: metaBeforeExport.evolutionProposals,
    goals: metaBeforeExport.goals,
    verifications: metaBeforeExport.verifications,
    benchmarks: metaBeforeExport.benchmarks,
    pendingChatEvidences: metaBeforeExport.pendingChatEvidences,
    researchCases: readAuthoritativeResearchCases(metaBeforeExport.researchCases),
    progress: {
      totalEntries: kRes.entries.length,
      learnedEntries: 0,
      verifiedEntries: kRes.entries.length,
      completedTasks: 0,
      errorCount: 0,
      lastUpdatedAt: new Date().toISOString(),
    },
  });

  // Alles löschen & abweichenden Zustand erzeugen
  resetStorage();
  createResearchCase({
    id: 'rcase_temp_to_overwrite',
    title: 'Alter Zustand vor Import',
    domain: 'Mathematik',
    researchQuestion: 'Muss durch Backup-Import überschrieben werden.',
  });

  const parsed = parseImportedBackup(exportedJson);
  assert.ok(parsed?.brain, 'Backup v6 muss geparst werden');
  assert.equal(parsed.brain.researchCases?.length, 1);
  assert.equal(parsed.brain.researchCases?.[0].id, 'rcase_backup_1');

  saveKnowledge(parsed.brain.knowledge);
  persistBrainMetaSafely(
    {
      tasks: parsed.brain.tasks,
      errors: parsed.brain.errors,
      proposals: parsed.brain.proposals,
      quizzes: parsed.brain.quizzes ?? [],
      logs: parsed.brain.logs ?? [],
      budget: parsed.brain.budget ?? loadBrainMeta().budget,
      evolutionProposals: parsed.brain.evolutionProposals ?? [],
      goals: parsed.brain.goals ?? [],
      verifications: parsed.brain.verifications ?? [],
      benchmarks: parsed.brain.benchmarks ?? [],
      pendingChatEvidences: parsed.brain.pendingChatEvidences ?? [],
      researchCases: sanitizeResearchCases(parsed.brain.researchCases),
    },
    { authoritativeResearchCases: true }
  );

  const afterImportCases = loadResearchCases();
  const afterImportMeta = loadBrainMeta();
  assert.equal(afterImportCases.length, 1);
  assert.equal(afterImportCases[0].id, 'rcase_backup_1');
  assert.equal(afterImportMeta.logs[0].message, 'Backup-Testlog');
  assert.ok(loadKnowledge().some((e) => e.title === 'Le-Chatelier-Prinzip'));
});

testCase('6. Fehlerfall Storage-Quota: persistBrainMetaSafely wirft keinen Fehler und liefert konsistenten State', () => {
  const created = createResearchCase({
    id: 'rcase_quota_1',
    title: 'Quota-Schutz',
    domain: 'Informatik',
    researchQuestion: 'Verhält sich die Persistenz bei vollem Speicher sicher?',
  });
  assert.ok(created);

  const baseMeta = loadBrainMeta();
  const stale: BrainMetaState = { ...baseMeta, researchCases: [] };
  mockStorage.setFailWrites(true);

  const reconciled = persistBrainMetaSafely({
    ...stale,
    logs: appendLearningLog(stale.logs, 'learned', 'Quota test', true),
  });

  assert.equal(reconciled.researchCases?.length, 1);
  assert.equal(reconciled.researchCases?.[0].id, 'rcase_quota_1');
  mockStorage.setFailWrites(false);
  assert.equal(loadResearchCases().length, 1);
});

// Phase-1 / Brain Self-Tests im isolierten Storage zusätzlich prüfen
resetStorage();
const selfTestReport = runBrainSelfTests(loadKnowledge(), [], DEFAULT_PERSONALITY);
assert.equal(
  selfTestReport.passed,
  selfTestReport.total,
  `Brain SelfTests müssen vollständig bestehen (${selfTestReport.passed}/${selfTestReport.total})`
);
console.log(`  [PASS] 7. Brain SelfTests im Anschluss: ${selfTestReport.passed}/${selfTestReport.total}`);
passed++;

console.log(`\nAlle ${passed}/7 Persistenz- und Phase-1-Regressionsprüfungen bestanden.`);

// Vorherigen globalThis.window-Zustand wiederherstellen
if (typeof previousWindow === 'undefined') {
  delete (globalThis as { window?: unknown }).window;
} else {
  (globalThis as { window: unknown }).window = previousWindow;
}
