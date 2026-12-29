import type {
  EpistemicCategory,
  KnowledgeDomain,
  KnowledgeEntry,
  KnowledgeRelation,
  KnowledgeStatus,
  RelationType,
  RevisionEntry,
  ScientificKnowledgeMeta,
} from '../../types/brain';
import type { KnowledgeCompetenceRecord } from '../../types/competence';
import { KNOWLEDGE_DOMAINS } from '../../types/brain';
import { SEED_KNOWLEDGE } from './seedKnowledge';
import { migrateKnowledgeEntryCompetence } from './competenceEngine';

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

export function normalizeCategoryStatus(
  category: EpistemicCategory,
  requestedStatus: KnowledgeStatus | undefined,
  source: string,
  confidence: number
): KnowledgeStatus {
  // Strenge Wahrheitstrennung:
  // - Widerlegte Behauptungen bleiben immer 'refuted'.
  // - Ungeklärte Fragen, Annahmen und Hypothesen dürfen nicht stillschweigend als 'verified' getarnt werden
  //   (außer eine gut belegte Theorie mit hoher Konfidenz & Quelle).
  if (category === 'refuted') return 'refuted';
  if (category === 'open-question') return 'needs-review';
  if (category === 'assumption') return requestedStatus === 'needs-review' ? 'needs-review' : 'provisional';
  if (category === 'hypothesis') {
    if (requestedStatus === 'verified' && source.trim().length >= 5 && confidence >= 90) {
      return 'verified';
    }
    return requestedStatus === 'needs-review' ? 'needs-review' : 'provisional';
  }
  // category === 'fact'
  if (requestedStatus === 'verified') {
    if (source.trim().length < 5 || confidence < 70) {
      return 'provisional';
    }
    return 'verified';
  }
  return requestedStatus ?? (source.trim().length >= 5 && confidence >= 80 ? 'verified' : 'provisional');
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
      : undefined,
    competence:
      o.competence && typeof o.competence === 'object' ? o.competence : undefined,
    scientificMeta:
      o.scientificMeta && typeof o.scientificMeta === 'object'
        ? o.scientificMeta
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
  if (entry.source.trim().length < 5 || /ohne quellenangabe/i.test(entry.source)) {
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
      existing.content !== content;
    const prevRevs = Array.isArray(existing.revisions) ? existing.revisions : [];
    const nextRevisions: RevisionEntry[] | undefined =
      input.revisions ??
      (changedSubstance || input.revisionReason
        ? [
            {
              timestamp: now,
              previousCategory: existing.category,
              previousStatus: existing.status,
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
