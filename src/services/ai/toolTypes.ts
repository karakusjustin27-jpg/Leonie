/**
 * LEONIE – Phase 4.7-D1: Provider-Independent Tool Types
 *
 * Defines core interfaces and types for tool registration, execution context,
 * parameter schemas, and results, completely independent of any specific LLM provider SDK.
 */

export interface ToolParametersSchema {
  type: string;
  properties?: Record<string, {
    type: string;
    description?: string;
    enum?: string[];
    items?: Record<string, unknown>;
    properties?: Record<string, unknown>;
    required?: string[];
  }>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolExecutionContext {
  signal?: AbortSignal;
  timeoutMs?: number;
  metadata?: Record<string, unknown>;
}

export interface ToolExecutionResult {
  success: boolean;
  output?: unknown;
  error?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: ToolParametersSchema;
  execute: (args: Record<string, unknown>, context: ToolExecutionContext) => Promise<ToolExecutionResult>;
}
