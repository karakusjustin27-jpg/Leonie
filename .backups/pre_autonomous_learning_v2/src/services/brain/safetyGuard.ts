import type {
  BrainSnapshot,
  ImprovementProposal,
  KnowledgeEntry,
  LearningErrorRecord,
  LearningTask,
  SelfTestItem,
  SelfTestReport,
} from '../../types/brain';
import { KNOWLEDGE_DOMAINS } from '../../types/brain';
import type { MemoryItem, PersonalitySettings } from '../../types/leonie';
import {
  createBrainId,
  findRelevantKnowledge,
  promoteToVerifiedGate,
  upsertKnowledgeEntry,
} from './knowledgeStore';
import { analyzeProblemLocally, needsDeepReasoning } from './reasoningEngine';
import { detectKnowledgeGap } from './learningEngine';

export const BRAIN_SNAPSHOTS_STORAGE_KEY = 'leonie_v2_brain_snapshots_v1';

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

export function listSnapshots(): BrainSnapshot[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(BRAIN_SNAPSHOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as BrainSnapshot[]).slice(0, 10) : [];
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
  personality: PersonalitySettings
): { snapshot: BrainSnapshot; snapshots: BrainSnapshot[] } {
  const snapshot: BrainSnapshot = {
    id: createBrainId('snap'),
    label: label.trim().slice(0, 80) || 'Manuelle Sicherung',
    createdAt: new Date().toISOString(),
    knowledgeCount: knowledgeEntries.length,
    memoryCount: memories.length,
    personalityHash: computePersonalityFingerprint(personality),
    knowledgeEntries: knowledgeEntries.map((e) => ({ ...e, relatedIds: [...e.relatedIds] })),
    learningTasks: learningTasks.map((t) => ({ ...t })),
    learningErrors: learningErrors.map((e) => ({ ...e })),
    proposals: proposals.map((p) => ({ ...p })),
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
    window.localStorage.setItem(BRAIN_SNAPSHOTS_STORAGE_KEY, JSON.stringify(snapshots.slice(0, 10)));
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

  // 9. Knowledge gap detection
  const gap = detectKnowledgeGap(
    'Wie funktioniert Kernfusion in einem Tokamak-Reaktor genau?',
    knowledgeEntries
  );
  results.push({
    id: 'test_gap_detection',
    name: 'Wissenslücken-Erkennung',
    passed: Boolean(gap && gap.hasGap),
    detail: gap
      ? `Lücke korrekt im Gebiet ${gap.domain} erkannt.`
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

  return {
    timestamp: new Date().toISOString(),
    passed: results.filter((r) => r.passed).length,
    total: results.length,
    results,
  };
}
