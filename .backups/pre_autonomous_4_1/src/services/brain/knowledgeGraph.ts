import type {
  KnowledgeDomain,
  KnowledgeEntry,
  KnowledgeRelation,
  RelationType,
  VerificationRecord,
} from '../../types/brain';
import { CORE_SCIENCE_DOMAINS, RELATION_LABELS_DE } from '../../types/brain';
import { SEED_KNOWLEDGE } from './seedKnowledge';

const CORE_V3_SEED_IDS = new Set([
  'seed_chem_conservation',
  'seed_bio_cell_respiration',
  'seed_astro_kepler',
  'seed_cs_encryption',
]);

export interface ResolvedRelation {
  fromId: string;
  toId: string;
  targetTitle: string;
  targetDomain: KnowledgeDomain;
  type: RelationType;
  labelDe: string;
  note?: string;
  confidence: number;
  origin: 'seed' | 'auto' | 'user';
}

export interface CrossDomainPath {
  fromDomain: KnowledgeDomain;
  toDomain: KnowledgeDomain;
  steps: Array<{
    entryId: string;
    title: string;
    domain: KnowledgeDomain;
    viaRelation?: RelationType;
  }>;
  summary: string;
}

export interface DomainMaturityStat {
  domain: KnowledgeDomain;
  totalEntries: number;
  verifiedEntries: number;
  crossDomainLinks: number;
  avgMastery: number;
  verificationPassRate: number | null;
  maturityScore: number; // 0..100
}

const DEFAULT_SEED_RELATIONS: KnowledgeRelation[] = [
  {
    fromId: 'seed_math_primes',
    toId: 'seed_cs_encryption',
    type: 'depends-on',
    note: 'Sicherheit asymmetrischer Verfahren beruht auf der Faktorisierung großer Produkte aus Primzahlen.',
    confidence: 100,
    origin: 'seed',
  },
  {
    fromId: 'seed_math_pythagoras',
    toId: 'seed_phys_energy',
    type: 'related',
    note: 'Geometrische Zerlegung von Vektoren und Kräften unterstützt mechanische Energieberechnungen.',
    confidence: 95,
    origin: 'seed',
  },
  {
    fromId: 'seed_phys_relativity',
    toId: 'seed_tech_gps',
    type: 'applied-in',
    note: 'Zeitdilatation durch Gravitation und Geschwindigkeit wird in Navigationssatelliten korrigiert.',
    confidence: 100,
    origin: 'seed',
  },
  {
    fromId: 'seed_phys_relativity',
    toId: 'seed_astro_kepler',
    type: 'explains',
    note: 'Verfeinert Newtons und Keplers Bahnbeschreibung bei starken Gravitationsfeldern.',
    confidence: 98,
    origin: 'seed',
  },
  {
    fromId: 'seed_phys_energy',
    toId: 'seed_phys_perpetuum',
    type: 'contradicts',
    note: 'Ein Perpetuum mobile verletzt die Energieerhaltung und ist physikalisch unmöglich.',
    confidence: 100,
    origin: 'seed',
  },
  {
    fromId: 'seed_phys_energy',
    toId: 'seed_tech_efficiency',
    type: 'explains',
    note: 'Reibung und Abwärme begrenzen reale Energiewandler unter 100 % Wirkungsgrad.',
    confidence: 100,
    origin: 'seed',
  },
  {
    fromId: 'seed_phys_energy',
    toId: 'seed_bio_cell_respiration',
    type: 'applied-in',
    note: 'Chemische Energie aus Glukose wird unter Energieerhaltung in ATP umgewandelt.',
    confidence: 98,
    origin: 'seed',
  },
  {
    fromId: 'seed_chem_conservation',
    toId: 'seed_chem_phlogiston',
    type: 'contradicts',
    note: 'Lavoisiers Massenbilanz widerlegte die Annahme eines entweichenden Phlogistons.',
    confidence: 99,
    origin: 'seed',
  },
  {
    fromId: 'seed_chem_water',
    toId: 'seed_bio_dna',
    type: 'explains',
    note: 'Wasserstoffbrückenbindungen stabilisieren die Doppelhelix-Struktur der DNA.',
    confidence: 96,
    origin: 'seed',
  },
  {
    fromId: 'seed_chem_conservation',
    toId: 'seed_bio_cell_respiration',
    type: 'depends-on',
    note: 'Die Stoffbilanz von Glukose, Sauerstoff, CO₂ und Wasser bleibt erhalten.',
    confidence: 99,
    origin: 'seed',
  },
  {
    fromId: 'seed_astro_earth_shape',
    toId: 'seed_astro_flat_earth',
    type: 'contradicts',
    note: 'Satellitenbahnen, Zeitzonen und Schattenwürfe widerlegen eine flache Erdform.',
    confidence: 100,
    origin: 'seed',
  },
  {
    fromId: 'seed_astro_kepler',
    toId: 'seed_tech_gps',
    type: 'applied-in',
    note: 'Satellitenorbits folgen den Gesetzen der Bahnmechanik.',
    confidence: 98,
    origin: 'seed',
  },
  {
    fromId: 'seed_cs_complexity',
    toId: 'seed_cs_encryption',
    type: 'explains',
    note: 'Hoher asymptotischer Rechenaufwand schützt kryptografische Verfahren gegen Durchsuchen.',
    confidence: 97,
    origin: 'seed',
  },
];

const INVERSE_RELATION_TYPE: Record<RelationType, RelationType> = {
  'depends-on': 'explains',
  explains: 'depends-on',
  'applied-in': 'depends-on',
  contradicts: 'contradicts',
  'part-of': 'related',
  related: 'related',
};

function hasSameRelation(list: KnowledgeRelation[], fromId: string, toId: string, type: RelationType): boolean {
  return list.some((r) => r.fromId === fromId && r.toId === toId && r.type === type);
}

export function addTypedRelation(
  entries: KnowledgeEntry[],
  fromId: string,
  toId: string,
  type: RelationType,
  note?: string,
  confidence = 85,
  origin: KnowledgeRelation['origin'] = 'user'
): KnowledgeEntry[] {
  if (!fromId || !toId || fromId === toId) return entries;
  const fromEntry = entries.find((e) => e.id === fromId);
  const toEntry = entries.find((e) => e.id === toId);
  if (!fromEntry || !toEntry) return entries;

  const cleanConf = Math.max(0, Math.min(100, Math.round(confidence)));
  const cleanNote = note?.trim().slice(0, 240);
  const inverseType = INVERSE_RELATION_TYPE[type];

  return entries.map((entry) => {
    if (entry.id === fromId) {
      const prevRel = Array.isArray(entry.relations) ? entry.relations : [];
      const nextRel = hasSameRelation(prevRel, fromId, toId, type)
        ? prevRel
        : [
            ...prevRel,
            { fromId, toId, type, note: cleanNote, confidence: cleanConf, origin },
          ].slice(0, 20);
      const nextIds = entry.relatedIds.includes(toId)
        ? entry.relatedIds
        : [...entry.relatedIds, toId].slice(0, 12);
      return { ...entry, relatedIds: nextIds, relations: nextRel };
    }
    if (entry.id === toId) {
      const prevRel = Array.isArray(entry.relations) ? entry.relations : [];
      const nextRel = hasSameRelation(prevRel, toId, fromId, inverseType)
        ? prevRel
        : [
            ...prevRel,
            {
              fromId: toId,
              toId: fromId,
              type: inverseType,
              note: cleanNote,
              confidence: cleanConf,
              origin,
            },
          ].slice(0, 20);
      const nextIds = entry.relatedIds.includes(fromId)
        ? entry.relatedIds
        : [...entry.relatedIds, fromId].slice(0, 12);
      return { ...entry, relatedIds: nextIds, relations: nextRel };
    }
    return entry;
  });
}

// Non-destructive enrichment for existing Brain 2.0 localStorage stores
export function ensureCoreScienceSeedEntries(entries: KnowledgeEntry[]): KnowledgeEntry[] {
  const existingIds = new Set(entries.map((e) => e.id));
  const missing = SEED_KNOWLEDGE.filter(
    (seed) => CORE_V3_SEED_IDS.has(seed.id) && !existingIds.has(seed.id)
  ).map((seed) => ({ ...seed, relatedIds: [...seed.relatedIds] }));
  return missing.length > 0 ? [...entries, ...missing] : entries;
}

export function ensureSeedCrossDomainRelations(entries: KnowledgeEntry[]): KnowledgeEntry[] {
  let next = ensureCoreScienceSeedEntries(entries);
  const ids = new Set(next.map((e) => e.id));
  for (const rel of DEFAULT_SEED_RELATIONS) {
    if (ids.has(rel.fromId) && ids.has(rel.toId)) {
      next = addTypedRelation(
        next,
        rel.fromId,
        rel.toId,
        rel.type,
        rel.note,
        rel.confidence,
        rel.origin
      );
    }
  }
  return next;
}

export function getEntryRelations(
  entry: KnowledgeEntry,
  allEntries: KnowledgeEntry[]
): ResolvedRelation[] {
  const byId = new Map(allEntries.map((e) => [e.id, e]));
  const typed = Array.isArray(entry.relations) ? entry.relations : [];
  const seen = new Set<string>();
  const resolved: ResolvedRelation[] = [];

  for (const rel of typed) {
    const target = byId.get(rel.toId);
    if (!target || seen.has(`${rel.toId}:${rel.type}`)) continue;
    seen.add(`${rel.toId}:${rel.type}`);
    resolved.push({
      fromId: entry.id,
      toId: target.id,
      targetTitle: target.title,
      targetDomain: target.domain,
      type: rel.type,
      labelDe: RELATION_LABELS_DE[rel.type],
      note: rel.note,
      confidence: rel.confidence,
      origin: rel.origin,
    });
  }

  for (const relId of entry.relatedIds) {
    const already = resolved.some((r) => r.toId === relId);
    if (already) continue;
    const target = byId.get(relId);
    if (!target) continue;
    resolved.push({
      fromId: entry.id,
      toId: target.id,
      targetTitle: target.title,
      targetDomain: target.domain,
      type: 'related',
      labelDe: RELATION_LABELS_DE.related,
      confidence: 70,
      origin: 'auto',
    });
  }

  return resolved;
}

export function findCrossDomainPath(
  entries: KnowledgeEntry[],
  fromDomain: KnowledgeDomain,
  toDomain: KnowledgeDomain
): CrossDomainPath | null {
  if (fromDomain === toDomain) return null;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const starts = entries.filter((e) => e.domain === fromDomain);
  if (starts.length === 0) return null;

  type NodeState = {
    entryId: string;
    path: CrossDomainPath['steps'];
  };

  const queue: NodeState[] = starts.map((e) => ({
    entryId: e.id,
    path: [{ entryId: e.id, title: e.title, domain: e.domain }],
  }));
  const visited = new Set<string>(starts.map((e) => e.id));

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.path.length > 5) continue;
    const entry = byId.get(cur.entryId);
    if (!entry) continue;
    const rels = getEntryRelations(entry, entries);

    for (const rel of rels) {
      if (visited.has(rel.toId)) continue;
      const nextStep = {
        entryId: rel.toId,
        title: rel.targetTitle,
        domain: rel.targetDomain,
        viaRelation: rel.type,
      };
      const nextPath = [...cur.path, nextStep];
      if (rel.targetDomain === toDomain) {
        const summary = nextPath
          .map((s, idx) =>
            idx === 0
              ? `${s.domain} (${s.title})`
              : `—[${s.viaRelation ? RELATION_LABELS_DE[s.viaRelation] : 'verknüpft'}]→ ${s.domain} (${s.title})`
          )
          .join(' ');
        return { fromDomain, toDomain, steps: nextPath, summary };
      }
      visited.add(rel.toId);
      queue.push({ entryId: rel.toId, path: nextPath });
    }
  }

  return null;
}

export function detectGraphContradictions(
  entries: KnowledgeEntry[]
): Array<{ fromTitle: string; toTitle: string; note: string }> {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const hits: Array<{ fromTitle: string; toTitle: string; note: string }> = [];

  for (const e of entries) {
    const rels = Array.isArray(e.relations) ? e.relations : [];
    for (const r of rels) {
      if (r.type !== 'contradicts') continue;
      const pairKey = [r.fromId, r.toId].sort().join('::');
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      const other = byId.get(r.toId);
      if (!other) continue;
      hits.push({
        fromTitle: e.title,
        toTitle: other.title,
        note: r.note || 'Explizit als Widerspruch im Wissensgraph markiert.',
      });
    }
  }
  return hits;
}

export function countTotalTypedRelations(entries: KnowledgeEntry[]): number {
  const seen = new Set<string>();
  for (const e of entries) {
    for (const r of e.relations ?? []) {
      seen.add([r.fromId, r.toId].sort().join('::') + '::' + r.type);
    }
  }
  return seen.size;
}

export function getDomainMaturityStats(
  entries: KnowledgeEntry[],
  verifications: VerificationRecord[] = []
): DomainMaturityStat[] {
  const byId = new Map(entries.map((e) => [e.id, e]));

  return CORE_SCIENCE_DOMAINS.map((domain) => {
    const list = entries.filter((e) => e.domain === domain);
    const verified = list.filter((e) => e.status === 'verified').length;
    let crossLinks = 0;
    for (const e of list) {
      const targetIds = new Set<string>([
        ...e.relatedIds,
        ...(e.relations ?? []).map((r) => r.toId),
      ]);
      for (const tid of targetIds) {
        const target = byId.get(tid);
        if (target && target.domain !== domain) crossLinks += 1;
      }
    }
    const avgMastery =
      list.length > 0
        ? Math.round(list.reduce((acc, e) => acc + (e.masteryScore ?? 0), 0) / list.length)
        : 0;
    const domVer = verifications.filter((v) => v.domain === domain);
    const passRate =
      domVer.length > 0
        ? Math.round(
            (domVer.filter((v) => v.outcome === 'passed').length / domVer.length) * 100
          )
        : null;

    // Weighted maturity: coverage (40), cross-domain links (25), mastery/verification (35)
    const coveragePart = Math.min(40, verified * 15);
    const linkPart = Math.min(25, crossLinks * 8);
    const masteryPart = Math.round(((passRate ?? avgMastery) / 100) * 35);
    const maturityScore = Math.max(0, Math.min(100, coveragePart + linkPart + masteryPart));

    return {
      domain,
      totalEntries: list.length,
      verifiedEntries: verified,
      crossDomainLinks: crossLinks,
      avgMastery,
      verificationPassRate: passRate,
      maturityScore,
    };
  });
}

export function formatCrossDomainContext(
  entries: KnowledgeEntry[],
  detectedDomains: KnowledgeDomain[]
): string {
  if (detectedDomains.length < 2) return '';
  const path = findCrossDomainPath(entries, detectedDomains[0], detectedDomains[1]);
  if (!path) return '';
  return `QUERVERBINDUNG IM WISSENSGRAPH (${path.fromDomain} ↔ ${path.toDomain}):\n- ${path.summary}`.slice(
    0,
    520
  );
}
