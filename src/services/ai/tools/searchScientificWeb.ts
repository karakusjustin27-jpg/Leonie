/**
 * LEONIE – Phase 4.7-D2: search_scientific_web Tool
 *
 * Implements Leonie's first real read-only tool for independent scientific and web research
 * using `runResearchPipeline`. Adheres strictly to safety boundaries: does not modify
 * KnowledgeStore, PSE, or local state.
 */

import type { ToolDefinition, ToolExecutionContext, ToolExecutionResult } from '../toolTypes';
import { ToolRegistry } from '../toolRegistry';
import { runResearchPipeline, type ResearchPipelineResult } from '../../web/researchPipeline';

export interface SearchScientificWebArgs {
  query?: unknown;
  maxSources?: unknown;
  domain?: unknown;
}

export const searchScientificWebTool: ToolDefinition = {
  name: 'search_scientific_web',
  description:
    'Recherchiert wissenschaftliche, akademische und allgemeine Quellen im Web (Wikipedia, arXiv, OpenAlex, SearXNG) über eine sichere SSRF-geschützte Pipeline. Liefert strukturierte Titel, URLs, Textauszüge und Quellenbewertungen zurück. Verändert niemals den KnowledgeStore oder PSE-Fälle.',
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Die präzise Suchanfrage für die wissenschaftliche oder allgemeine Recherche.',
      },
      maxSources: {
        type: 'integer',
        description: 'Maximale Anzahl abzurufender und bewerteter Quellen (1 bis 6, Standard: 4).',
      },
      domain: {
        type: 'string',
        description: 'Optionaler Wissensbereich / Fachbereich (z. B. Naturwissenschaften, Informatik, Geschichte).',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
  execute: async (rawArgs: Record<string, unknown>, context: ToolExecutionContext): Promise<ToolExecutionResult> => {
    const args = rawArgs as SearchScientificWebArgs;
    const query = typeof args.query === 'string' ? args.query.trim() : '';

    if (!query) {
      return {
        success: false,
        error: 'Ungültige oder fehlende Suchanfrage ("query"). Der Parameter "query" muss ein nicht-leerer String sein.',
      };
    }

    const maxSourcesNum =
      typeof args.maxSources === 'number' && Number.isFinite(args.maxSources)
        ? Math.max(1, Math.min(6, Math.round(args.maxSources)))
        : 4;

    const domainStr = typeof args.domain === 'string' && args.domain.trim() ? args.domain.trim() : undefined;

    try {
      const pipelineResult: ResearchPipelineResult = await runResearchPipeline({
        query,
        maxFetchUrls: maxSourcesNum,
        maxSearchHits: maxSourcesNum + 2,
        ...(domainStr ? { domain: domainStr } : {}),
        ...(context.signal ? { signal: context.signal } : {}),
      });

      const structuredSources = pipelineResult.usableSources.map((src) => ({
        title: src.title,
        url: src.url || src.canonicalUrl || '',
        sourceClass: src.sourceClass,
        researchSourceKind: src.mappedResearchSourceKind,
        rankingScore: src.rankingScore,
        publishedAt: src.publishedAt || null,
        author: src.author || null,
        uncertaintyFlags: src.uncertaintyFlags,
        rankingReasons: src.rankingReasons.slice(0, 3),
        excerpt:
          src.candidate.extraction?.extractedText?.slice(0, 1200) ||
          src.extractedTextPreview ||
          src.candidate.searchHit?.snippet ||
          '',
      }));

      return {
        success: true,
        output: {
          query: pipelineResult.query,
          status: pipelineResult.status,
          sourcesCount: structuredSources.length,
          sources: structuredSources,
          discardedCount: pipelineResult.discardedSources.length,
          warnings: pipelineResult.warnings,
          retrievedAt: pipelineResult.retrievedAt,
        },
      };
    } catch (err) {
      if (context.signal?.aborted) {
        return {
          success: false,
          error: 'Die Recherche wurde abgebrochen oder hat das Zeitlimit überschritten.',
        };
      }
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Unbekannter Fehler während der Web-Recherche.',
      };
    }
  },
};

// Auto-register upon import
try {
  if (!ToolRegistry.has(searchScientificWebTool.name)) {
    ToolRegistry.register(searchScientificWebTool);
  }
} catch {
  // Ignore registration conflicts if re-imported
}
