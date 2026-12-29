import type {
  EpistemicCategory,
  KnowledgeDomain,
  KnowledgeEntry,
  KnowledgeRelation,
  KnowledgeStatus,
  RelationType,
  RevisionEntry,
  ScientificConflictRecord,
  ScientificEpistemicTier,
  ScientificEvidenceRef,
  ScientificKnowledgeMeta,
} from '../../types/brain';
import type { KnowledgeCompetenceRecord } from '../../types/competence';
import { KNOWLEDGE_DOMAINS } from '../../types/brain';
import { SEED_KNOWLEDGE } from './seedKnowledge';
import { migrateKnowledgeEntryCompetence } from './competenceEngine';
import {
  detectClaimConflicts,
  normalizeHttpUrl,
  type GroundedClaimPayload,
  type GroundedConflictPayload,
  type GroundedSourcePayload,
  type GroundingStatus,
} from './researchSourceUtils';

export const KNOWLEDGE_STORAGE_KEY = 'leonie_v2_knowledge_v1';

const STOP_WORDS_DE = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einem', 'einen',
  'und', 'oder', 'aber', 'weil', 'dass', 'wenn', 'dann', 'doch', 'noch', 'schon',
  'auch', 'nur', 'sehr', 'mehr', 'mal', 'mir', 'mich', 'dir', 'dich', 'sich', 'wir',
  'ihr', 'sie', 'uns', 'ist', 'sind', 'war', 'wird', 'kann', 'muss', 'soll', 'hat',
  'haben', 'mit', 'von', 'für', 'auf', 'aus', 'bei', 'nach', 'über', 'unter', 'wie',
  'was', 'wer', 'wo', 'wann', 'warum', 'wieso', 'kannst', 'weißt', 'gibt', 'man',
  'echt', 'wirklich', 'halt', 'einfach', 'bitte', 'sag', 'erklär', 'glaubst',
  'genau', 'eigentlich', 'funktioniert', 'funktionieren', 'bedeutet', 'erkläre',
  'erklären', 'unterschied', 'beispiel', 'etwas', 'alles', 'nichts', 'immer',
  'vielleicht', 'überhaupt', 'sollte', 'könnte', 'würde', 'diese', 'dieser', 'dieses',
]);

function canUseStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function createBrainId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

const UNVERIFIED_SOURCE_RE =
  /(ohne quellenangabe|model-only|reines modellwissen|^\s*modellwissen\s*$|modellwissen\s*\(ohne|vorläufig|prüfbedürftig|nicht belegt|unbelegt|keine quelle)/i;

export function isVerifiableSource(source: string): boolean {
  const trimmed = source.trim();
  if (trimmed.length < 5) return false;
  if (UNVERIFIED_SOURCE_RE.test(trimmed)) return false;
  return true;
}

export function normalizeCategoryStatus(
  category: EpistemicCategory,
  requestedStatus: KnowledgeStatus | undefined,
  source: string,
  confidence: number
): KnowledgeStatus {
  // Strenge Wahrheitstrennung (angeglichen an promoteToVerifiedGate):
  // - Widerlegte Behauptungen bleiben immer 'refuted'.
  // - Ungeklärte Fragen bleiben immer 'needs-review'.
  // - Annahmen und Hypothesen dürfen nicht stillschweigend als 'verified' getarnt werden
  //   (außer eine gut belegte Theorie mit prüfbarer Quelle & Konfidenz >= 90).
  // - Leere, Platzhalter- oder reine Modellquellen dürfen niemals zu 'verified' führen.
  const hasVerifiedSource = isVerifiableSource(source);
  if (category === 'refuted') return 'refuted';
  if (category === 'open-question') return 'needs-review';
  if (category === 'assumption') return requestedStatus === 'needs-review' ? 'needs-review' : 'provisional';
  if (category === 'hypothesis') {
    if (requestedStatus === 'verified' && hasVerifiedSource && confidence >= 90) {
      return 'verified';
    }
    return requestedStatus === 'needs-review' ? 'needs-review' : 'provisional';
  }
  // category === 'fact'
  if (requestedStatus === 'verified') {
    if (!hasVerifiedSource || confidence < 75) {
      return 'provisional';
    }
    return 'verified';
  }
  return requestedStatus ?? (hasVerifiedSource && confidence >= 80 ? 'verified' : 'provisional');
}

export function isValidDomain(value: unknown): value is KnowledgeDomain {
  return typeof value === 'string' && KNOWLEDGE_DOMAINS.includes(value as KnowledgeDomain);
}

export function isValidCategory(value: unknown): value is EpistemicCategory {
  return (
    value === 'fact' ||
    value === 'assumption' ||
    value === 'open-question' ||
    value === 'hypothesis' ||
    value === 'refuted'
  );
}

export function sanitizeKnowledgeEntry(raw: unknown): KnowledgeEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<KnowledgeEntry>;
  const title = typeof o.title === 'string' ? o.title.trim().slice(0, 140) : '';
  const content = typeof o.content === 'string' ? o.content.trim().slice(0, 1200) : '';
  if (!title || !content) return null;

  const domain: KnowledgeDomain = isValidDomain(o.domain) ? o.domain : 'Naturwissenschaften';
  const category: EpistemicCategory = isValidCategory(o.category) ? o.category : 'assumption';
  const confidence =
    typeof o.confidence === 'number' && Number.isFinite(o.confidence)
      ? Math.max(0, Math.min(100, Math.round(o.confidence)))
      : 50;
  const source = typeof o.source === 'string' ? o.source.trim().slice(0, 240) : '';
  const status = normalizeCategoryStatus(category, o.status, source, confidence);
  const now = new Date().toISOString();

  return {
    id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : createBrainId('kn'),
    domain,
    title,
    content,
    category,
    confidence,
    status,
    source: source || 'Ohne Quellenangabe (vorläufig)',
    sourceUrl: typeof o.sourceUrl === 'string' && /^https?:\/\//i.test(o.sourceUrl)
      ? o.sourceUrl.trim().slice(0, 360)
      : undefined,
    relatedIds: Array.isArray(o.relatedIds)
      ? o.relatedIds.filter((id): id is string => typeof id === 'string').slice(0, 12)
      : [],
    origin: o.origin === 'seed' || o.origin === 'learned' || o.origin === 'user' ? o.origin : 'user',
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
    lastReviewedAt: typeof o.lastReviewedAt === 'string' ? o.lastReviewedAt : undefined,
    correctionNote:
      typeof o.correctionNote === 'string' ? o.correctionNote.trim().slice(0, 400) : undefined,
    reviewIntervalDays:
      typeof o.reviewIntervalDays === 'number' && Number.isFinite(o.reviewIntervalDays)
        ? Math.max(1, Math.min(365, Math.round(o.reviewIntervalDays)))
        : undefined,
    nextReviewAt: typeof o.nextReviewAt === 'string' ? o.nextReviewAt : undefined,
    reviewCount:
      typeof o.reviewCount === 'number' && Number.isFinite(o.reviewCount)
        ? Math.max(0, Math.round(o.reviewCount))
        : undefined,
    masteryScore:
      typeof o.masteryScore === 'number' && Number.isFinite(o.masteryScore)
        ? Math.max(0, Math.min(100, Math.round(o.masteryScore)))
        : undefined,
    lastQuizAt: typeof o.lastQuizAt === 'string' ? o.lastQuizAt : undefined,
    relations: Array.isArray(o.relations)
      ? o.relations
          .filter((r): r is KnowledgeRelation => {
            if (!r || typeof r !== 'object') return false;
            const rr = r as Partial<KnowledgeRelation>;
            const validTypes: RelationType[] = [
              'depends-on',
              'explains',
              'applied-in',
              'contradicts',
              'part-of',
              'related',
            ];
            return (
              typeof rr.fromId === 'string' &&
              typeof rr.toId === 'string' &&
              validTypes.includes(rr.type as RelationType)
            );
          })
          .slice(0, 20)
      : undefined,
    revisions: Array.isArray(o.revisions)
      ? o.revisions
          .filter((rev): rev is RevisionEntry => {
            if (!rev || typeof rev !== 'object') return false;
            const rv = rev as Partial<RevisionEntry>;
            return (
              typeof rv.timestamp === 'string' &&
              typeof rv.reason === 'string' &&
              isValidCategory(rv.previousCategory)
            );
          })
          .slice(0, 20)
          .map((rv) => ({
            ...rv,
            ...(typeof rv.previousContent === 'string'
              ? { previousContent: rv.previousContent.slice(0, 1200) }
              : {}),
            ...(typeof rv.previousConfidence === 'number' && Number.isFinite(rv.previousConfidence)
              ? { previousConfidence: Math.max(0, Math.min(100, Math.round(rv.previousConfidence))) }
              : {}),
            ...(typeof rv.previousSource === 'string'
              ? { previousSource: rv.previousSource.slice(0, 240) }
              : {}),
            ...(typeof rv.conflictDetected === 'boolean'
              ? { conflictDetected: rv.conflictDetected }
              : {}),
          }))
      : undefined,
    competence:
      o.competence && typeof o.competence === 'object' && !Array.isArray(o.competence)
        ? o.competence
        : undefined,
    scientificMeta:
      o.scientificMeta && typeof o.scientificMeta === 'object' && !Array.isArray(o.scientificMeta)
        ? {
            ...o.scientificMeta,
            evidenceSources: Array.isArray(o.scientificMeta.evidenceSources)
              ? o.scientificMeta.evidenceSources.filter(
                  (s): s is ScientificEvidenceRef =>
                    Boolean(s && typeof s === 'object' && !Array.isArray(s) && typeof s.title === 'string')
                )
              : [],
            ...(Array.isArray(o.scientificMeta.conflicts)
              ? {
                  conflicts: o.scientificMeta.conflicts.filter(
                    (c): c is ScientificConflictRecord =>
                      Boolean(c && typeof c === 'object' && !Array.isArray(c) && typeof c.summaryDe === 'string')
                  ),
                }
              : {}),
          }
        : undefined,
  };
}

export function loadKnowledge(): KnowledgeEntry[] {
  if (!canUseStorage()) {
    return SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }));
  }

  try {
    const raw = window.localStorage.getItem(KNOWLEDGE_STORAGE_KEY);
    if (!raw) {
      const seeded = SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }));
      saveKnowledge(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }));
    }
    const loaded: KnowledgeEntry[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed) {
      const clean = sanitizeKnowledgeEntry(item);
      if (clean && !seenIds.has(clean.id)) {
        loaded.push(migrateKnowledgeEntryCompetence(clean));
        seenIds.add(clean.id);
      }
    }
    // Non-destructive merge: add missing seed entries without touching user edits/deletions if any entries exist.
    if (loaded.length === 0) {
      const seeded = SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }));
      saveKnowledge(seeded);
      return seeded;
    }
    return loaded;
  } catch {
    return SEED_KNOWLEDGE.map((e) => ({ ...e, relatedIds: [...e.relatedIds] }));
  }
}

export function saveKnowledge(entries: KnowledgeEntry[]): boolean {
  if (!canUseStorage()) return false;
  try {
    window.localStorage.setItem(KNOWLEDGE_STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export interface UpsertKnowledgeInput {
  id?: string;
  domain: KnowledgeDomain;
  title: string;
  content: string;
  category: EpistemicCategory;
  confidence: number;
  status?: KnowledgeStatus;
  source: string;
  sourceUrl?: string;
  relatedIds?: string[];
  origin?: 'seed' | 'learned' | 'user';
  correctionNote?: string;
  reviewIntervalDays?: number;
  nextReviewAt?: string;
  reviewCount?: number;
  masteryScore?: number;
  lastQuizAt?: string;
  relations?: KnowledgeRelation[];
  revisions?: RevisionEntry[];
  revisionReason?: string;
  correctedBy?: RevisionEntry['correctedBy'];
  conflictDetected?: boolean;
  competence?: KnowledgeCompetenceRecord;
  scientificMeta?: ScientificKnowledgeMeta;
}

export function promoteToVerifiedGate(
  entry: Pick<KnowledgeEntry, 'category' | 'source' | 'confidence'>
): { allowed: boolean; reason: string } {
  if (entry.category === 'refuted') {
    return {
      allowed: false,
      reason: 'Widerlegte Behauptungen können nicht als belegter Fakt eingestuft werden.',
    };
  }
  if (entry.category === 'open-question') {
    return {
      allowed: false,
      reason: 'Ungeklärte Fragen müssen offen bleiben, bis belastbare Belege vorliegen.',
    };
  }
  if (entry.category === 'assumption') {
    return {
      allowed: false,
      reason: 'Annahmen dürfen nicht ungeprüft als bewiesener Fakt markiert werden.',
    };
  }
  if (!isVerifiableSource(entry.source)) {
    return {
      allowed: false,
      reason: 'Für den Status „Verifiziert“ ist eine nachvollziehbare Quelle erforderlich.',
    };
  }
  if (entry.confidence < 75) {
    return {
      allowed: false,
      reason: 'Konfidenz unter 75 % reicht nicht für den Status „Verifiziert“.',
    };
  }
  return { allowed: true, reason: 'Geprüfte Kriterien erfüllt.' };
}

export function upsertKnowledgeEntry(
  entries: KnowledgeEntry[],
  input: UpsertKnowledgeInput
): { entries: KnowledgeEntry[]; entry: KnowledgeEntry } {
  const now = new Date().toISOString();
  const title = input.title.trim().slice(0, 140);
  const content = input.content.trim().slice(0, 1200);
  const source = input.source.trim().slice(0, 240) || 'Ohne Quellenangabe (vorläufig)';
  const confidence = Math.max(0, Math.min(100, Math.round(input.confidence)));
  const status = normalizeCategoryStatus(input.category, input.status, source, confidence);

  const existing = input.id
    ? entries.find((e) => e.id === input.id)
    : entries.find(
        (e) => e.title.toLowerCase() === title.toLowerCase() && e.domain === input.domain
      );

  if (existing) {
    const changedSubstance =
      existing.category !== input.category ||
      existing.status !== status ||
      existing.content !== content ||
      existing.confidence !== confidence ||
      existing.source !== source;
    const prevRevs = Array.isArray(existing.revisions) ? existing.revisions : [];
    const nextRevisions: RevisionEntry[] | undefined =
      input.revisions ??
      (changedSubstance || input.revisionReason || input.conflictDetected
        ? [
            {
              timestamp: now,
              previousCategory: existing.category,
              previousStatus: existing.status,
              previousContent: existing.content,
              previousConfidence: existing.confidence,
              previousSource: existing.source,
              ...(input.conflictDetected ? { conflictDetected: true } : {}),
              reason: (
                input.revisionReason ||
                input.correctionNote ||
                'Inhalt oder Einordnung überarbeitet.'
              ).slice(0, 260),
              source,
              correctedBy: input.correctedBy ?? 'user',
            },
            ...prevRevs,
          ].slice(0, 20)
        : prevRevs.length > 0
          ? prevRevs
          : undefined);
    const updated: KnowledgeEntry = {
      ...existing,
      domain: input.domain,
      title,
      content,
      category: input.category,
      confidence,
      status,
      source,
      sourceUrl: input.sourceUrl && /^https?:\/\//i.test(input.sourceUrl)
        ? input.sourceUrl.trim().slice(0, 360)
        : existing.sourceUrl,
      relatedIds: input.relatedIds ?? existing.relatedIds,
      updatedAt: now,
      lastReviewedAt: now,
      correctionNote: input.correctionNote ?? existing.correctionNote,
      reviewIntervalDays: input.reviewIntervalDays ?? existing.reviewIntervalDays,
      nextReviewAt: input.nextReviewAt ?? existing.nextReviewAt,
      reviewCount: input.reviewCount ?? existing.reviewCount,
      masteryScore: input.masteryScore ?? existing.masteryScore,
      lastQuizAt: input.lastQuizAt ?? existing.lastQuizAt,
      relations: input.relations ?? existing.relations,
      revisions: nextRevisions,
      competence: input.competence ?? existing.competence,
      scientificMeta: input.scientificMeta ?? existing.scientificMeta,
    };
    return {
      entries: entries.map((e) => (e.id === existing.id ? updated : e)),
      entry: updated,
    };
  }

  const created: KnowledgeEntry = {
    id: input.id ?? createBrainId('kn'),
    domain: input.domain,
    title,
    content,
    category: input.category,
    confidence,
    status,
    source,
    sourceUrl: input.sourceUrl && /^https?:\/\//i.test(input.sourceUrl)
      ? input.sourceUrl.trim().slice(0, 360)
      : undefined,
    relatedIds: input.relatedIds ?? [],
    origin: input.origin ?? 'user',
    createdAt: now,
    updatedAt: now,
    lastReviewedAt: now,
    correctionNote: input.correctionNote,
    reviewIntervalDays: input.reviewIntervalDays ?? 1,
    nextReviewAt: input.nextReviewAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    reviewCount: input.reviewCount ?? 0,
    masteryScore: input.masteryScore ?? 0,
    lastQuizAt: input.lastQuizAt,
    ...(input.competence ? { competence: input.competence } : {}),
    ...(input.scientificMeta ? { scientificMeta: input.scientificMeta } : {}),
  };
  return {
    entries: [created, ...entries],
    entry: created,
  };
}

export interface LearnedKnowledgeInput {
  domain: KnowledgeDomain;
  title: string;
  content: string;
  category: EpistemicCategory;
  confidence: number;
  source: string;
  sourceUrl?: string;
  usedWebSearch?: boolean;
  cached?: boolean;
  uncertaintyNote?: string;
  relatedHints?: string[];
  retrievedAt?: string;
  groundingStatus?: GroundingStatus;
  insufficientGrounding?: boolean;
  searchQueries?: string[];
  searchError?: boolean;
  sources?: GroundedSourcePayload[];
  claims?: GroundedClaimPayload[];
  conflicts?: GroundedConflictPayload[];
}

export interface IntegrateLearnedKnowledgeResult {
  entries: KnowledgeEntry[];
  entry: KnowledgeEntry;
  action: 'created' | 'updated' | 'conflict-preserved';
  conflictDetected: boolean;
  conflictReasons: string[];
  evidenceSourcesAdded: number;
}

const EXPLICIT_REFUTATION_RE =
  /\b(widerlegt|widerspricht|falsch|stimmt nicht|trifft nicht zu|unkorrekt|widerlegung)\b/i;

function extractCoreSentence(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/^.+?[.!?](?:\s|$)/);
  return (match ? match[0] : cleaned).trim().slice(0, 260);
}

function mergeEvidenceSources(
  existingRefs: ScientificEvidenceRef[] | undefined,
  incomingRefs: ScientificEvidenceRef[]
): { merged: ScientificEvidenceRef[]; addedCount: number } {
  const merged: ScientificEvidenceRef[] = Array.isArray(existingRefs)
    ? existingRefs.map((ref) => ({ ...ref }))
    : [];
  const seenKeys = new Set<string>(
    merged.map((ref) => (ref.url ? `url:${ref.url.toLowerCase()}` : `title:${ref.title.toLowerCase()}`))
  );
  let addedCount = 0;

  for (const ref of incomingRefs) {
    const key = ref.url ? `url:${ref.url.toLowerCase()}` : `title:${ref.title.toLowerCase()}`;
    if (seenKeys.has(key)) {
      if (ref.conflictFlag) {
        const idx = merged.findIndex(
          (item) => (item.url ? `url:${item.url.toLowerCase()}` : `title:${item.title.toLowerCase()}`) === key
        );
        if (idx >= 0) merged[idx] = { ...merged[idx], conflictFlag: true };
      }
      continue;
    }
    seenKeys.add(key);
    merged.push(ref);
    addedCount += 1;
  }

  return { merged: merged.slice(0, 20), addedCount };
}

function mergeConflictRecords(
  existingConflicts: ScientificConflictRecord[] | undefined,
  incomingConflicts: ScientificConflictRecord[]
): ScientificConflictRecord[] {
  const out: ScientificConflictRecord[] = Array.isArray(existingConflicts)
    ? existingConflicts.map((c) => ({ ...c, sourceUrls: [...c.sourceUrls] }))
    : [];
  const seen = new Set<string>(
    out.map((c) => `${c.topicDe.toLowerCase()}::${c.summaryDe.toLowerCase()}`)
  );
  for (const cf of incomingConflicts) {
    const key = `${cf.topicDe.toLowerCase()}::${cf.summaryDe.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      topicDe: cf.topicDe.slice(0, 80),
      summaryDe: cf.summaryDe.slice(0, 320),
      sourceUrls: cf.sourceUrls.slice(0, 6),
      detectedAt: cf.detectedAt,
    });
  }
  return out.slice(0, 12);
}

function defaultEpistemicTierForLearned(
  category: EpistemicCategory,
  hasConflict: boolean,
  hasInsufficientGrounding: boolean
): ScientificEpistemicTier {
  if (category === 'open-question' || hasInsufficientGrounding) {
    return 'open-research-question';
  }
  if (category === 'fact' && !hasConflict) {
    return 'supported-theory';
  }
  return 'hypothesis';
}

function detectEntryContradiction(
  existing: KnowledgeEntry,
  incomingCategory: EpistemicCategory,
  incomingContent: string
): { conflict: boolean; reasonDe?: string } {
  // 1. Category polarity reversal against refuted or verified knowledge
  if (existing.category === 'refuted' && incomingCategory !== 'refuted') {
    return {
      conflict: true,
      reasonDe: `Widerspruch zu widerlegtem Eintrag: Neue Quelle stuft als „${incomingCategory}“ ein.`,
    };
  }
  if (existing.category === 'fact' && incomingCategory === 'refuted') {
    return {
      conflict: true,
      reasonDe: 'Widerspruch zu bestehendem Fakt: Neue Quelle meldet eine Widerlegung.',
    };
  }

  // 2. Explicit refutation wording against existing entry core statement
  const existingCore = extractCoreSentence(existing.content);
  const incomingCore = extractCoreSentence(incomingContent);
  if (EXPLICIT_REFUTATION_RE.test(incomingCore) && !EXPLICIT_REFUTATION_RE.test(existingCore)) {
    return {
      conflict: true,
      reasonDe: 'Neue Quelle enthält explizite Widerspruchs- oder Widerlegungsaussage zum bestehenden Inhalt.',
    };
  }

  // 3. Polarity reversal on overlapping core sentence (reuses detectClaimConflicts)
  const coreConflicts = detectClaimConflicts([
    { statementDe: existingCore, sourceIds: ['existing'] },
    { statementDe: incomingCore, sourceIds: ['incoming'] },
  ]);
  if (coreConflicts.length > 0) {
    return {
      conflict: true,
      reasonDe: coreConflicts[0].reasonDe,
    };
  }

  return { conflict: false };
}

/**
 * Pure, conservative integration of an online learning result into the KnowledgeStore.
 * - Preserves grounding metadata, evidence sources, and conflicts in `scientificMeta`.
 * - Never auto-promotes ungrounded, placeholder, model-only, or newly learned entries to `verified`.
 * - Detects substantive contradictions against existing entries and preserves existing content
 *   instead of silently overwriting it.
 * - Keeps normal enrichments/improvements on provisional or existing entries working cleanly.
 */
export function integrateLearnedKnowledge(
  entries: KnowledgeEntry[],
  learnedResult: LearnedKnowledgeInput
): IntegrateLearnedKnowledgeResult {
  const now = new Date().toISOString();
  const title = learnedResult.title.trim().slice(0, 140);
  const rawBody = learnedResult.uncertaintyNote?.trim()
    ? `${learnedResult.content.trim()}\n\nHinweis: ${learnedResult.uncertaintyNote.trim()}`
    : learnedResult.content.trim();
  const content = rawBody.slice(0, 1200);
  const incomingSource =
    learnedResult.source.trim().slice(0, 240) || 'Ohne Quellenangabe (vorläufig)';
  const validSourceUrl = normalizeHttpUrl(learnedResult.sourceUrl);
  const retrievedAt =
    learnedResult.retrievedAt && !Number.isNaN(Date.parse(learnedResult.retrievedAt))
      ? new Date(learnedResult.retrievedAt).toISOString()
      : now;

  // Build scientific evidence references from structured sources[] (or fallback sourceUrl)
  const incomingEvidenceRefs: ScientificEvidenceRef[] = [];
  if (Array.isArray(learnedResult.sources) && learnedResult.sources.length > 0) {
    for (const s of learnedResult.sources.slice(0, 12)) {
      const url = normalizeHttpUrl(s.url);
      const refTitle = (s.title || url || 'Reines Modellwissen (ohne externe Quelle)')
        .trim()
        .slice(0, 140);
      incomingEvidenceRefs.push({
        title: refTitle,
        ...(url ? { url } : {}),
        // Grounded retrieval alone never equals verified truth
        verified: false,
        ...(s.sourceKind ? { sourceKind: s.sourceKind } : {}),
        retrievedAt:
          s.retrievedAt && !Number.isNaN(Date.parse(s.retrievedAt))
            ? new Date(s.retrievedAt).toISOString()
            : retrievedAt,
        ...(s.conflictFlag ? { conflictFlag: true } : {}),
      });
    }
  } else if (validSourceUrl) {
    incomingEvidenceRefs.push({
      title: incomingSource.slice(0, 140),
      url: validSourceUrl,
      verified: false,
      retrievedAt,
    });
  }

  const hasBackedUrlSource =
    Boolean(validSourceUrl) ||
    Boolean(
      Array.isArray(learnedResult.sources) &&
        learnedResult.sources.some(
          (s) => Boolean(normalizeHttpUrl(s.url)) && s.sourceKind !== 'model-only'
        )
    );

  const hasInsufficientGrounding =
    Boolean(learnedResult.insufficientGrounding) ||
    learnedResult.groundingStatus === 'insufficient' ||
    Boolean(learnedResult.searchError);

  const isModelOnly =
    learnedResult.groundingStatus === 'model-only' ||
    (!learnedResult.usedWebSearch && !hasBackedUrlSource);

  const effectiveGroundingStatus: GroundingStatus =
    learnedResult.groundingStatus ??
    (hasInsufficientGrounding ? 'insufficient' : hasBackedUrlSource ? 'grounded' : 'model-only');

  // Collect source-level & claim-level conflicts
  const payloadConflicts: ScientificConflictRecord[] = [];
  const conflictReasons: string[] = [];
  if (Array.isArray(learnedResult.conflicts)) {
    for (const cf of learnedResult.conflicts.slice(0, 8)) {
      const summary = cf.summaryDe.trim().slice(0, 320);
      if (!summary) continue;
      payloadConflicts.push({
        topicDe: (cf.topicDe || 'Quellenwiderspruch').trim().slice(0, 80),
        summaryDe: summary,
        sourceUrls: Array.isArray(cf.sourceUrls)
          ? cf.sourceUrls.map((u) => normalizeHttpUrl(u)).filter((u): u is string => Boolean(u))
          : [],
        detectedAt: retrievedAt,
      });
      conflictReasons.push(summary);
    }
  }

  if (Array.isArray(learnedResult.claims) && learnedResult.claims.length >= 2) {
    const claimPairs = detectClaimConflicts(
      learnedResult.claims.map((c, idx) => ({
        statementDe: c.statementDe,
        sourceIds: c.sourceUrls.length > 0 ? c.sourceUrls : [`claim_${idx}`],
      }))
    );
    for (const pair of claimPairs) {
      if (!conflictReasons.includes(pair.reasonDe)) {
        const urls = Array.from(
          new Set([
            ...(learnedResult.claims[pair.claimIndexA]?.sourceUrls ?? []),
            ...(learnedResult.claims[pair.claimIndexB]?.sourceUrls ?? []),
          ])
        ).slice(0, 6);
        payloadConflicts.push({
          topicDe: 'Behauptungskonflikt',
          summaryDe: pair.reasonDe,
          sourceUrls: urls,
          detectedAt: retrievedAt,
        });
        conflictReasons.push(pair.reasonDe);
      }
    }
  }

  if (
    payloadConflicts.length === 0 &&
    (learnedResult.sources?.some((s) => s.conflictFlag) ||
      learnedResult.claims?.some((c) => c.verdict === 'contested'))
  ) {
    const reason = 'Mindestens eine Quelle oder Behauptung ist als widersprüchlich/umstritten markiert.';
    payloadConflicts.push({
      topicDe: 'Umstrittene Evidenz',
      summaryDe: reason,
      sourceUrls: [],
      detectedAt: retrievedAt,
    });
    conflictReasons.push(reason);
  }

  const hasSourceConflict = payloadConflicts.length > 0;
  const baseConfidence = Math.max(0, Math.min(100, Math.round(learnedResult.confidence)));
  const clampedConfidence = hasInsufficientGrounding
    ? Math.min(baseConfidence, 55)
    : isModelOnly
      ? Math.min(baseConfidence, 72)
      : baseConfidence;

  const existing = entries.find(
    (e) => e.title.toLowerCase() === title.toLowerCase() && e.domain === learnedResult.domain
  );

  if (existing) {
    const { merged: mergedSources, addedCount } = mergeEvidenceSources(
      existing.scientificMeta?.evidenceSources,
      incomingEvidenceRefs
    );
    const entryContradiction = detectEntryContradiction(
      existing,
      learnedResult.category,
      learnedResult.content
    );
    if (entryContradiction.conflict && entryContradiction.reasonDe) {
      conflictReasons.unshift(entryContradiction.reasonDe);
      payloadConflicts.unshift({
        topicDe: 'Widerspruch zum Bestand',
        summaryDe: entryContradiction.reasonDe,
        sourceUrls: validSourceUrl ? [validSourceUrl] : [],
        detectedAt: retrievedAt,
      });
    }

    const mergedConflicts = mergeConflictRecords(
      existing.scientificMeta?.conflicts,
      payloadConflicts
    );
    const anyConflict = entryContradiction.conflict || hasSourceConflict;

    const nextScientificMeta: ScientificKnowledgeMeta = {
      ...(existing.scientificMeta ?? {
        epistemicTier: defaultEpistemicTierForLearned(
          existing.category,
          anyConflict,
          hasInsufficientGrounding
        ),
        evidenceSources: [],
      }),
      evidenceSources: mergedSources,
      groundingStatus: effectiveGroundingStatus,
      insufficientGrounding: hasInsufficientGrounding,
      ...(typeof learnedResult.searchError === 'boolean'
        ? { searchError: learnedResult.searchError }
        : {}),
      retrievedAt,
      ...(mergedConflicts.length > 0 ? { conflicts: mergedConflicts } : {}),
    };

    // Non-destructive protection:
    // - On substantive conflict with existing entry, OR when an ungrounded/model-only
    //   result arrives for an already verified entry, preserve existing content/category/source/confidence.
    const protectVerifiedFromWeakInput =
      existing.status === 'verified' && (hasInsufficientGrounding || isModelOnly || !hasBackedUrlSource);

    if (entryContradiction.conflict || protectVerifiedFromWeakInput) {
      const reason = entryContradiction.conflict
        ? entryContradiction.reasonDe || 'Widerspruch zu bestehendem Wissenseintrag erkannt.'
        : 'Bestehender verifizierter Eintrag nicht durch unzureichend belegte Quelle überschrieben.';
      const conflictNote = `${reason} Neue Aussage (${incomingSource}): ${learnedResult.content.trim().slice(0, 180)}`.slice(0, 400);
      const nextStatus: KnowledgeStatus =
        existing.category === 'refuted'
          ? 'refuted'
          : entryContradiction.conflict || hasSourceConflict
            ? 'needs-review'
            : existing.status;

      const res = upsertKnowledgeEntry(entries, {
        id: existing.id,
        domain: existing.domain,
        title: existing.title,
        content: existing.content,
        category: existing.category,
        confidence: existing.confidence,
        status: nextStatus,
        source: existing.source,
        sourceUrl: existing.sourceUrl,
        correctionNote: conflictNote,
        revisionReason: reason,
        correctedBy: 'verify',
        conflictDetected: entryContradiction.conflict || hasSourceConflict,
        scientificMeta: nextScientificMeta,
      });

      return {
        entries: res.entries,
        entry: res.entry,
        action: 'conflict-preserved',
        conflictDetected: entryContradiction.conflict || hasSourceConflict,
        conflictReasons: entryContradiction.conflict || hasSourceConflict ? conflictReasons : [reason],
        evidenceSourcesAdded: addedCount,
      };
    }

    // Normal improvement/enrichment without substantive contradiction
    const nextStatus: KnowledgeStatus =
      learnedResult.category === 'refuted'
        ? 'refuted'
        : learnedResult.category === 'open-question' || hasSourceConflict || hasInsufficientGrounding
          ? 'needs-review'
          : existing.status === 'verified' &&
              learnedResult.category === 'fact' &&
              hasBackedUrlSource &&
              isVerifiableSource(incomingSource) &&
              clampedConfidence >= 75
            ? 'verified'
            : 'provisional';

    const improvementNote = hasSourceConflict
      ? `Quellenkonflikt dokumentiert (${payloadConflicts[0].topicDe}): ${payloadConflicts[0].summaryDe}`.slice(0, 400)
      : hasInsufficientGrounding
        ? 'Hinweis: Unzureichende Evidenz / Recherchefehler — bitte vor Verifizierung prüfen.'
        : undefined;

    const res = upsertKnowledgeEntry(entries, {
      id: existing.id,
      domain: existing.domain,
      title: existing.title,
      content,
      category: learnedResult.category,
      confidence: clampedConfidence,
      status: nextStatus,
      source: incomingSource,
      sourceUrl: validSourceUrl,
      ...(improvementNote ? { correctionNote: improvementNote } : {}),
      revisionReason: hasSourceConflict
        ? 'Wissensaktualisierung mit dokumentiertem Quellenkonflikt.'
        : 'Wissenseintrag durch Online-Lernen ergänzt/aktualisiert.',
      correctedBy: hasSourceConflict ? 'verify' : 'self-check',
      ...(hasSourceConflict ? { conflictDetected: true } : {}),
      scientificMeta: nextScientificMeta,
    });

    return {
      entries: res.entries,
      entry: res.entry,
      action: 'updated',
      conflictDetected: hasSourceConflict,
      conflictReasons,
      evidenceSourcesAdded: addedCount,
    };
  }

  // Brand-new learned entry: NEVER auto-start as 'verified'
  const newStatus: KnowledgeStatus =
    learnedResult.category === 'refuted'
      ? 'refuted'
      : learnedResult.category === 'open-question' || hasSourceConflict || hasInsufficientGrounding
        ? 'needs-review'
        : 'provisional';

  const { merged: newSources, addedCount } = mergeEvidenceSources([], incomingEvidenceRefs);
  const newScientificMeta: ScientificKnowledgeMeta = {
    epistemicTier: defaultEpistemicTierForLearned(
      learnedResult.category,
      hasSourceConflict,
      hasInsufficientGrounding
    ),
    evidenceSources: newSources,
    groundingStatus: effectiveGroundingStatus,
    insufficientGrounding: hasInsufficientGrounding,
    ...(typeof learnedResult.searchError === 'boolean'
      ? { searchError: learnedResult.searchError }
      : {}),
    retrievedAt,
    ...(payloadConflicts.length > 0 ? { conflicts: payloadConflicts } : {}),
  };

  const newCorrectionNote = hasSourceConflict
    ? `Quellenkonflikt erkannt: ${payloadConflicts[0].summaryDe}`.slice(0, 400)
    : hasInsufficientGrounding
      ? 'Unzureichende Evidenz bei der Recherche — vorläufig als prüfbedürftig gespeichert.'
      : isModelOnly
        ? 'Ohne externe Quelle (reines Modellwissen) — vorläufig gespeichert.'
        : undefined;

  const created = upsertKnowledgeEntry(entries, {
    domain: learnedResult.domain,
    title,
    content,
    category: learnedResult.category,
    confidence: clampedConfidence,
    status: newStatus,
    source: incomingSource,
    sourceUrl: validSourceUrl,
    origin: 'learned',
    reviewCount: 0,
    ...(newCorrectionNote ? { correctionNote: newCorrectionNote } : {}),
    scientificMeta: newScientificMeta,
  });

  return {
    entries: created.entries,
    entry: created.entry,
    action: 'created',
    conflictDetected: hasSourceConflict,
    conflictReasons,
    evidenceSourcesAdded: addedCount,
  };
}

export function deleteKnowledgeEntry(entries: KnowledgeEntry[], id: string): KnowledgeEntry[] {
  return entries
    .filter((e) => e.id !== id)
    .map((e) =>
      e.relatedIds.includes(id)
        ? { ...e, relatedIds: e.relatedIds.filter((rid) => rid !== id) }
        : e
    );
}

function tokenizeDe(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-zäöüß0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP_WORDS_DE.has(w));
}

export function findRelevantKnowledge(
  query: string,
  entries: KnowledgeEntry[],
  limit = 4
): KnowledgeEntry[] {
  const tokens = tokenizeDe(query);
  const lowerQuery = query.toLowerCase();
  if (tokens.length === 0 && lowerQuery.length < 4) return [];

  const scored = entries
    .map((entry) => {
      const hayTitle = entry.title.toLowerCase();
      const hayBody = entry.content.toLowerCase();
      const hayDomain = entry.domain.toLowerCase();
      let score = 0;

      if (lowerQuery.includes(hayDomain)) score += 3;

      for (const tok of tokens) {
        const stem = tok.length >= 7 ? tok.slice(0, tok.length - 2) : null;
        if (hayTitle.includes(tok)) {
          score += 5;
        } else if (stem && stem.length >= 5 && hayTitle.includes(stem)) {
          score += 3;
        }
        if (hayBody.includes(tok)) {
          score += 2;
        } else if (stem && stem.length >= 5 && hayBody.includes(stem)) {
          score += 1;
        }
      }

      // Bonus for core refuted entries when common myths are mentioned
      if (entry.id === 'seed_phys_perpetuum' && /perpetuum|ewige[rs]?\s*maschine|energie aus dem nichts|über 100\s*%/.test(lowerQuery)) {
        score += 12;
      }
      if (entry.id === 'seed_astro_flat_earth' && /flache\s*erde|scheibe/.test(lowerQuery)) {
        score += 12;
      }
      if (entry.id === 'seed_chem_phlogiston' && /phlogiston/.test(lowerQuery)) {
        score += 12;
      }

      return { entry, score };
    })
    .filter((x) => x.score >= 4)
    .sort((a, b) => b.score - a.score);

  const picked = scored.slice(0, limit).map((x) => x.entry);
  return picked;
}

export function getKnowledgePartitionCounts(entries: KnowledgeEntry[]) {
  const verifiedScientific = entries.filter(
    (e) => e.status === 'verified' && e.category === 'fact'
  ).length;
  const learnedCount = entries.filter((e) => e.origin === 'learned').length;
  const provisionalAssumptions = entries.filter(
    (e) =>
      e.category === 'assumption' ||
      e.category === 'hypothesis' ||
      e.category === 'open-question' ||
      e.status === 'provisional' ||
      e.status === 'needs-review'
  ).length;
  const refutedCount = entries.filter((e) => e.category === 'refuted').length;
  const domainCoverage = KNOWLEDGE_DOMAINS.map((domain) => ({
    domain,
    count: entries.filter((e) => e.domain === domain).length,
  }));

  return {
    total: entries.length,
    verifiedScientific,
    learnedCount,
    provisionalAssumptions,
    refutedCount,
    domainCoverage,
  };
}

export function linkKnowledgeEntries(
  entries: KnowledgeEntry[],
  idA: string,
  idB: string
): KnowledgeEntry[] {
  if (idA === idB) return entries;
  return entries.map((e) => {
    if (e.id === idA && !e.relatedIds.includes(idB)) {
      return { ...e, relatedIds: [...e.relatedIds, idB].slice(0, 12) };
    }
    if (e.id === idB && !e.relatedIds.includes(idA)) {
      return { ...e, relatedIds: [...e.relatedIds, idA].slice(0, 12) };
    }
    return e;
  });
}
