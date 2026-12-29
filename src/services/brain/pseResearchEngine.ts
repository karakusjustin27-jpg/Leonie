/**
 * LEONIE 4.3.2 – Phase 2.2: Multi-Source Research & Evidence Staging Engine
 *
 * Executes structured single-shot research via the existing `/api/brain/learn`
 * backend (or an injected fetcher for deterministic testing) and stages all
 * retrieved sources, claims, and conflicts inside the target `ResearchCase`.
 *
 * Strict Phase 2.2 boundaries:
 * - NO automatic promotion into the verified Knowledge Store (`knowledge`).
 * - NO Scientist/Critic/Developer/Examiner orchestrator.
 * - NO background daemon or autonomous multi-step loops.
 * - Every staged source and claim starts `provisional: true`.
 * - Sources without a valid http(s) URL are strictly classified `model-only`.
 * - Failed research NEVER pretends to be successful.
 */

import type { KnowledgeDomain } from '../../types/brain';
import type {
  ResearchCase,
  ResearchErrorEntry,
  ResearchEvidenceClaim,
  ResearchSource,
} from '../../types/pse';
import { createBrainId } from './knowledgeStore';
import { runOnlineLearningTask, type OnlineLearnResult } from './learningEngine';
import { getResearchCase, sanitizeResearchCase, updateResearchCase } from './pseStore';
import {
  classifySourceKindFromUrl,
  computeSourceConfidenceCap,
  detectClaimConflicts,
  extractDomainHostFromUrl,
  normalizeHttpUrl,
} from './researchSourceUtils';

export type ResearchFetcher = (
  question: string,
  domain: KnowledgeDomain,
  verifyMode?: 'auto' | 'fast' | 'search'
) => Promise<OnlineLearnResult>;

export interface StageResearchOptions {
  /** Explicit staging timestamp fallback ONLY if server omitted `retrievedAt`. */
  fallbackTimestampIso?: string;
  noteDe?: string;
}

export interface StageResearchOutput {
  researchCase: ResearchCase;
  addedSources: ResearchSource[];
  addedClaims: ResearchEvidenceClaim[];
  insufficientGrounding: boolean;
  conflictCount: number;
}

export interface ConductCaseResearchOptions {
  verifyMode?: 'auto' | 'fast' | 'search';
  query?: string;
  domain?: KnowledgeDomain;
  fetcher?: ResearchFetcher;
}

export interface ConductCaseResearchResult {
  ok: boolean;
  researchCase: ResearchCase | null;
  result?: OnlineLearnResult;
  addedSources: ResearchSource[];
  addedClaims: ResearchEvidenceClaim[];
  insufficientGrounding: boolean;
  conflictCount: number;
  error?: string;
  budgetBlocked?: boolean;
}

function safeIsoOrUndefined(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? undefined : new Date(ts).toISOString();
}

function resolveSourceKind(rawKind: unknown, validUrl: string | undefined, title: string) {
  if (!validUrl) return 'model-only' as const;
  const allowed = new Set(['official', 'primary-paper', 'textbook', 'web', 'model-only']);
  if (typeof rawKind === 'string' && allowed.has(rawKind) && rawKind !== 'model-only') {
    return rawKind as ResearchSource['sourceKind'];
  }
  return classifySourceKindFromUrl(validUrl, title);
}

/**
 * Pure, deterministic staging of an `OnlineLearnResult` into an existing `ResearchCase`.
 * Never writes to `knowledge` and never invents external URLs or verification scores.
 */
export function stageResearchResultIntoCase(
  researchCase: ResearchCase,
  result: OnlineLearnResult,
  options?: StageResearchOptions
): StageResearchOutput {
  const retrievedAtIso =
    safeIsoOrUndefined(result.retrievedAt) ??
    safeIsoOrUndefined(options?.fallbackTimestampIso) ??
    new Date().toISOString();

  const existingSources = [...researchCase.sources];
  const sourceIdByNormUrl = new Map<string, string>();
  for (const s of existingSources) {
    const norm = normalizeHttpUrl(s.url);
    if (norm) sourceIdByNormUrl.set(norm, s.id);
  }

  const incomingRawSources = Array.isArray(result.sources) ? result.sources : [];
  const addedSources: ResearchSource[] = [];
  const allNewOrMatchedSourceIdsByUrl = new Map<string, string>();
  let hasValidExternalSource = false;

  // 1. Collect all valid external sources (must carry a verified http(s) URL)
  for (const rawSrc of incomingRawSources) {
    if (!rawSrc || typeof rawSrc !== 'object') continue;
    const validUrl = normalizeHttpUrl(rawSrc.url);
    if (!validUrl) {
      // Sources without a valid URL MUST NOT be disguised as external sources.
      continue;
    }
    hasValidExternalSource = true;
    const title =
      typeof rawSrc.title === 'string' && rawSrc.title.trim()
        ? rawSrc.title.trim().slice(0, 140)
        : extractDomainHostFromUrl(validUrl) || validUrl.slice(0, 120);
    const kind = resolveSourceKind(rawSrc.sourceKind, validUrl, title);
    const capLimit = computeSourceConfidenceCap(kind);
    const confidenceCap =
      typeof rawSrc.confidenceCap === 'number' && Number.isFinite(rawSrc.confidenceCap)
        ? Math.max(0, Math.min(capLimit, Math.round(rawSrc.confidenceCap)))
        : capLimit;
    const srcRetrievedAt = safeIsoOrUndefined(rawSrc.retrievedAt) ?? retrievedAtIso;
    const srcClaims = Array.isArray(rawSrc.claims)
      ? rawSrc.claims.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 8)
      : [];

    const existingId = sourceIdByNormUrl.get(validUrl);
    if (existingId) {
      allNewOrMatchedSourceIdsByUrl.set(validUrl, existingId);
      const idx = existingSources.findIndex((s) => s.id === existingId);
      if (idx !== -1) {
        const mergedClaims = Array.from(new Set([...existingSources[idx].claims, ...srcClaims])).slice(0, 8);
        existingSources[idx] = {
          ...existingSources[idx],
          provisional: true,
          conflictFlag: existingSources[idx].conflictFlag || Boolean(rawSrc.conflictFlag),
          claims: mergedClaims,
        };
      }
      continue;
    }

    const newSrc: ResearchSource = {
      id: createBrainId('rsrc'),
      url: validUrl,
      title,
      domainHost: extractDomainHostFromUrl(validUrl),
      sourceKind: kind,
      retrievedAt: srcRetrievedAt,
      provisional: true,
      confidenceCap,
      claims: srcClaims,
      conflictFlag: Boolean(rawSrc.conflictFlag),
    };
    sourceIdByNormUrl.set(validUrl, newSrc.id);
    allNewOrMatchedSourceIdsByUrl.set(validUrl, newSrc.id);
    existingSources.push(newSrc);
    addedSources.push(newSrc);
  }

  // Fallback compatibility: if legacy caller returned only `result.sourceUrl` with no `sources[]`
  if (!hasValidExternalSource && result.usedWebSearch) {
    const legacyUrl = normalizeHttpUrl(result.sourceUrl);
    if (legacyUrl) {
      hasValidExternalSource = true;
      const existingId = sourceIdByNormUrl.get(legacyUrl);
      if (existingId) {
        allNewOrMatchedSourceIdsByUrl.set(legacyUrl, existingId);
      } else {
        const title = (result.source || extractDomainHostFromUrl(legacyUrl) || 'Webquelle').slice(0, 140);
        const kind = classifySourceKindFromUrl(legacyUrl, title);
        const newSrc: ResearchSource = {
          id: createBrainId('rsrc'),
          url: legacyUrl,
          title,
          domainHost: extractDomainHostFromUrl(legacyUrl),
          sourceKind: kind,
          retrievedAt: retrievedAtIso,
          provisional: true,
          confidenceCap: computeSourceConfidenceCap(kind),
          claims: [],
          conflictFlag: false,
        };
        sourceIdByNormUrl.set(legacyUrl, newSrc.id);
        allNewOrMatchedSourceIdsByUrl.set(legacyUrl, newSrc.id);
        existingSources.push(newSrc);
        addedSources.push(newSrc);
      }
    }
  }

  // 2. If NO grounded external URL exists, explicitly create/reuse a `model-only` entry.
  const insufficientGrounding =
    !hasValidExternalSource || Boolean(result.insufficientGrounding) || Boolean(result.searchError);
  let modelOnlySourceId: string | undefined;

  if (!hasValidExternalSource) {
    const modelSourceTitle = result.searchError
      ? 'Modellwissen (Websuche fehlgeschlagen — keine externe Quelle)'
      : result.usedWebSearch
        ? 'Modellwissen (Grounding lieferte keine überprüfbare URL)'
        : 'Reines Modellwissen (ohne externe Quelle)';
    const modelSrc: ResearchSource = {
      id: createBrainId('rsrc'),
      title: modelSourceTitle,
      sourceKind: 'model-only',
      retrievedAt: retrievedAtIso,
      provisional: true,
      confidenceCap: computeSourceConfidenceCap('model-only'),
      claims: result.title ? [result.title.slice(0, 240)] : [],
      conflictFlag: false,
    };
    modelOnlySourceId = modelSrc.id;
    existingSources.push(modelSrc);
    addedSources.push(modelSrc);
  }

  // 3. Stage claims linked strictly to verified source IDs
  const existingClaims = [...researchCase.evidenceClaims];
  const addedClaims: ResearchEvidenceClaim[] = [];
  const rawClaims = Array.isArray(result.claims) ? result.claims : [];

  const buildClaimFromRaw = (
    statementDe: string,
    rawSourceUrls: unknown,
    rawVerdict?: string,
    noteDe?: string
  ): ResearchEvidenceClaim | null => {
    const cleanStatement = statementDe.trim().slice(0, 500);
    if (!cleanStatement) return null;

    const matchedIds: string[] = [];
    if (Array.isArray(rawSourceUrls)) {
      for (const u of rawSourceUrls) {
        const norm = normalizeHttpUrl(u);
        if (!norm) continue;
        const sid = allNewOrMatchedSourceIdsByUrl.get(norm) ?? sourceIdByNormUrl.get(norm);
        if (sid && !matchedIds.includes(sid)) {
          matchedIds.push(sid);
        }
      }
    }

    // If no external source URL matched, attach to `model-only` fallback if present — never invent links.
    if (matchedIds.length === 0 && modelOnlySourceId) {
      matchedIds.push(modelOnlySourceId);
    }

    let verdict: ResearchEvidenceClaim['verdict'] = 'provisional';
    if (rawVerdict === 'contested') {
      verdict = 'contested';
    } else if (rawVerdict === 'insufficient' || matchedIds.length === 0 || (!hasValidExternalSource && result.usedWebSearch)) {
      verdict = 'insufficient';
    }

    const noteParts = [noteDe, options?.noteDe].filter((s): s is string => Boolean(s && s.trim()));
    if (!hasValidExternalSource && result.usedWebSearch) {
      noteParts.push('Grounding lieferte keine externe URL; Aussage bleibt unzureichend belegt.');
    }

    return {
      id: createBrainId('rclm'),
      statementDe: cleanStatement,
      sourceIds: matchedIds,
      provisional: true,
      verdict,
      validationMethod: hasValidExternalSource && matchedIds.length > 1 ? 'multi-source' : 'online-llm',
      recordedAt: retrievedAtIso,
      ...(noteParts.length > 0 ? { noteDe: noteParts.join(' ').slice(0, 240) } : {}),
    };
  };

  if (rawClaims.length > 0) {
    for (const rc of rawClaims) {
      if (!rc || typeof rc !== 'object') continue;
      const built = buildClaimFromRaw(
        typeof rc.statementDe === 'string' ? rc.statementDe : '',
        rc.sourceUrls,
        rc.verdict,
        rc.noteDe
      );
      if (built) {
        addedClaims.push(built);
      }
    }
  } else if (result.content && result.content.trim()) {
    // Fallback: stage the summary content as one provisional claim tied to all retrieved sources
    const fallbackUrls = hasValidExternalSource
      ? Array.from(allNewOrMatchedSourceIdsByUrl.keys())
      : [];
    const built = buildClaimFromRaw(
      result.content,
      fallbackUrls,
      insufficientGrounding && result.usedWebSearch ? 'insufficient' : 'provisional',
      result.uncertaintyNote || undefined
    );
    if (built) {
      addedClaims.push(built);
    }
  }

  // 4. Document explicit server-reported conflicts AND conservative local conflicts
  const conflictedSourceIds = new Set<string>();
  const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
  let conflictCount = 0;

  for (const cf of conflicts) {
    if (!cf || typeof cf !== 'object' || !cf.summaryDe?.trim()) continue;
    conflictCount += 1;
    const cfSourceIds: string[] = [];
    if (Array.isArray(cf.sourceUrls)) {
      for (const u of cf.sourceUrls) {
        const norm = normalizeHttpUrl(u);
        if (!norm) continue;
        const sid = sourceIdByNormUrl.get(norm);
        if (sid) {
          cfSourceIds.push(sid);
          conflictedSourceIds.add(sid);
        }
      }
    }
    const conflictClaim: ResearchEvidenceClaim = {
      id: createBrainId('rclm'),
      statementDe: `Konflikt (${cf.topicDe || 'Quellenvergleich'}): ${cf.summaryDe}`.slice(0, 500),
      sourceIds: Array.from(new Set(cfSourceIds)),
      provisional: true,
      verdict: 'contested',
      validationMethod: cfSourceIds.length >= 2 ? 'multi-source' : 'online-llm',
      recordedAt: retrievedAtIso,
      noteDe: 'Dokumentierter Widerspruch zwischen Recherchequellen (vorläufig, noch nicht aufgelöst).',
    };
    addedClaims.push(conflictClaim);
  }

  // Local polarity-conflict check across staged claims (existing + newly added)
  const allClaimsForCheck = [...existingClaims, ...addedClaims];
  const localConflicts = detectClaimConflicts(allClaimsForCheck);
  for (const pair of localConflicts) {
    const a = allClaimsForCheck[pair.claimIndexA];
    const b = allClaimsForCheck[pair.claimIndexB];
    if (!a || !b) continue;
    conflictCount += 1;
    a.verdict = 'contested';
    b.verdict = 'contested';
    if (!a.noteDe?.includes(pair.reasonDe)) {
      a.noteDe = [a.noteDe, pair.reasonDe].filter(Boolean).join(' ').slice(0, 240);
    }
    if (!b.noteDe?.includes(pair.reasonDe)) {
      b.noteDe = [b.noteDe, pair.reasonDe].filter(Boolean).join(' ').slice(0, 240);
    }
    for (const sid of [...a.sourceIds, ...b.sourceIds]) {
      conflictedSourceIds.add(sid);
    }
  }

  // Propagate conflictFlag to every involved source
  for (let i = 0; i < existingSources.length; i += 1) {
    if (conflictedSourceIds.has(existingSources[i].id)) {
      existingSources[i] = { ...existingSources[i], conflictFlag: true };
    }
  }
  for (let i = 0; i < addedSources.length; i += 1) {
    if (conflictedSourceIds.has(addedSources[i].id)) {
      addedSources[i] = { ...addedSources[i], conflictFlag: true };
    }
  }

  // 5. Link claims back onto their matching sources for quick inspection
  const finalClaims = [...existingClaims, ...addedClaims];
  for (let i = 0; i < existingSources.length; i += 1) {
    const src = existingSources[i];
    const matchingSnippets = addedClaims
      .filter((cl) => cl.sourceIds.includes(src.id))
      .map((cl) => cl.statementDe.slice(0, 240));
    if (matchingSnippets.length > 0) {
      existingSources[i] = {
        ...src,
        claims: Array.from(new Set([...src.claims, ...matchingSnippets])).slice(0, 8),
      };
    }
  }

  // 6. Advance stage conservatively — NEVER auto-promote to `validated` or `integrated`
  const nextStage: ResearchCase['stage'] =
    hasValidExternalSource && !result.searchError
      ? 'evidence-collected'
      : 'parked-insufficient';

  const sanitized = sanitizeResearchCase({
    ...researchCase,
    updatedAt: retrievedAtIso,
    stage: nextStage,
    sources: existingSources,
    evidenceClaims: finalClaims,
  });

  if (!sanitized) {
    throw new Error('Forschungsfall konnte nach dem Staging nicht bereinigt werden.');
  }

  return {
    researchCase: sanitized,
    addedSources,
    addedClaims,
    insufficientGrounding,
    conflictCount,
  };
}

/**
 * Records a failed research attempt honestly without claiming research success.
 */
export function recordResearchFailureInCase(
  researchCase: ResearchCase,
  errorMessage: string,
  options?: { incrementApiCalls?: boolean; recoverable?: boolean }
): ResearchCase {
  const nowIso = new Date().toISOString();
  const entry: ResearchErrorEntry = {
    id: createBrainId('rerr'),
    timestamp: nowIso,
    stage: 'researching',
    message: errorMessage.trim().slice(0, 240) || 'Recherche fehlgeschlagen.',
    recoverable: options?.recoverable !== false,
  };

  const keepStage =
    researchCase.stage === 'evidence-collected' ||
    researchCase.stage === 'hypothesis-formed' ||
    researchCase.stage === 'critiqued'
      ? researchCase.stage
      : 'parked-insufficient';

  const sanitized = sanitizeResearchCase({
    ...researchCase,
    updatedAt: nowIso,
    stage: keepStage,
    apiCallsUsed: options?.incrementApiCalls
      ? researchCase.apiCallsUsed + 1
      : researchCase.apiCallsUsed,
    errorHistory: [entry, ...researchCase.errorHistory],
  });

  return sanitized ?? researchCase;
}

/**
 * Executes a single bounded research request for a persisted `ResearchCase`
 * and stores all sources, provisional claims, and conflicts inside that case.
 * Never touches the verified Knowledge Store.
 */
export async function conductCaseResearch(
  caseId: string,
  options?: ConductCaseResearchOptions
): Promise<ConductCaseResearchResult> {
  const researchCase = getResearchCase(caseId);
  if (!researchCase) {
    return {
      ok: false,
      researchCase: null,
      addedSources: [],
      addedClaims: [],
      insufficientGrounding: true,
      conflictCount: 0,
      error: `Forschungsfall „${caseId}“ wurde nicht gefunden.`,
    };
  }

  if (researchCase.apiCallsUsed >= researchCase.maxApiCalls) {
    const budgetMsg = `API-Budget des Forschungsfalls erschöpft (${researchCase.apiCallsUsed}/${researchCase.maxApiCalls}).`;
    const failed = recordResearchFailureInCase(researchCase, budgetMsg, {
      incrementApiCalls: false,
      recoverable: false,
    });
    const saved = updateResearchCase(caseId, failed) ?? failed;
    return {
      ok: false,
      researchCase: saved,
      addedSources: [],
      addedClaims: [],
      insufficientGrounding: true,
      conflictCount: 0,
      budgetBlocked: true,
      error: budgetMsg,
    };
  }

  const query = (options?.query ?? researchCase.researchQuestion).trim();
  const domain = options?.domain ?? researchCase.domain;
  const verifyMode = options?.verifyMode ?? 'search';
  const fetcher: ResearchFetcher = options?.fetcher ?? runOnlineLearningTask;

  // Mark case as actively researching and reserve 1 API call budget slot honestly.
  const reserved = updateResearchCase(caseId, {
    stage: 'researching',
    apiCallsUsed: researchCase.apiCallsUsed + 1,
  });
  const activeCase = reserved ?? {
    ...researchCase,
    stage: 'researching' as const,
    apiCallsUsed: researchCase.apiCallsUsed + 1,
  };

  try {
    const result = await fetcher(query, domain, verifyMode);
    const latestCase = getResearchCase(caseId);
    if (reserved !== null && !latestCase) {
      return {
        ok: false,
        researchCase: null,
        addedSources: [],
        addedClaims: [],
        insufficientGrounding: true,
        conflictCount: 0,
        error: 'Forschungsfall wurde während der Recherche entfernt.',
      };
    }
    const baseCase = latestCase
      ? {
          ...latestCase,
          apiCallsUsed: Math.max(latestCase.apiCallsUsed, activeCase.apiCallsUsed),
        }
      : activeCase;
    const staged = stageResearchResultIntoCase(baseCase, result);
    const saved = updateResearchCase(caseId, staged.researchCase) ?? staged.researchCase;
    return {
      ok: true,
      researchCase: saved,
      result,
      addedSources: staged.addedSources,
      addedClaims: staged.addedClaims,
      insufficientGrounding: staged.insufficientGrounding,
      conflictCount: staged.conflictCount,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Recherche fehlgeschlagen (unerwarteter Fehler).';
    const latestCase = getResearchCase(caseId);
    if (reserved !== null && !latestCase) {
      return {
        ok: false,
        researchCase: null,
        addedSources: [],
        addedClaims: [],
        insufficientGrounding: true,
        conflictCount: 0,
        error: msg,
      };
    }
    const baseCase = latestCase
      ? {
          ...latestCase,
          apiCallsUsed: Math.max(latestCase.apiCallsUsed, activeCase.apiCallsUsed),
        }
      : activeCase;
    const failed = recordResearchFailureInCase(baseCase, msg, {
      incrementApiCalls: false, // already reserved above
      recoverable: true,
    });
    const saved = updateResearchCase(caseId, failed) ?? failed;
    return {
      ok: false,
      researchCase: saved,
      addedSources: [],
      addedClaims: [],
      insufficientGrounding: true,
      conflictCount: 0,
      error: msg,
    };
  }
}
