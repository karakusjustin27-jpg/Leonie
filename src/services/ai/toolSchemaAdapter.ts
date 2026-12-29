/**
 * LEONIE – Phase 4.7-D4: Tool Schema Adapter
 *
 * Converts provider-independent ToolDefinition objects into the exact Gemini
 * functionDeclarations schema format expected by the Google GenAI SDK.
 */

import type { ToolDefinition } from './toolTypes';

export function adaptToolsToGemini(
  toolDefs: ToolDefinition[]
): Array<{ functionDeclarations: Array<Record<string, unknown>> }> {
  if (!Array.isArray(toolDefs) || toolDefs.length === 0) {
    return [];
  }

  const functionDeclarations = toolDefs.map((def) => ({
    name: def.name,
    description: def.description,
    parameters: def.parameters,
  }));

  return [
    {
      functionDeclarations,
    },
  ];
}
