/**
 * LEONIE – Phase 4.7-D3: Controlled Tool Execution Engine
 *
 * Provides robust, secure, and provider-independent execution of registered tools.
 * Includes argument validation, schema checking, timeout control, AbortSignal handling,
 * result size limitation (max 4,000 chars), recursion guards via AsyncLocalStorage,
 * and structured error responses.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { ToolRegistry } from './toolRegistry';
import type { ToolExecutionContext, ToolExecutionResult } from './toolTypes';

export interface ToolExecutionRequest {
  toolName: string;
  args: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
  metadata?: Record<string, unknown>;
}

export interface ToolExecutionResponse {
  success: boolean;
  data?: unknown;
  error?: string;
  toolName: string;
  durationMs: number;
}

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_ARG_STRING_LEN = 10000;
const MAX_RESULT_CHAR_LEN = 4000;

// AsyncLocalStorage to track execution stack per async flow (permits parallel calls, blocks recursion/re-entrancy)
const executionContextStorage = new AsyncLocalStorage<Set<string>>();

function sanitizeAndTruncateOutput(output: unknown): unknown {
  if (output === undefined || output === null) return output;
  try {
    const jsonStr = typeof output === 'string' ? output : JSON.stringify(output);
    if (jsonStr.length <= MAX_RESULT_CHAR_LEN) {
      return output;
    }
    if (typeof output === 'string') {
      return output.slice(0, MAX_RESULT_CHAR_LEN) + '... [abgeschnitten: max 4000 Zeichen erreicht]';
    }
    const truncatedStr = jsonStr.slice(0, MAX_RESULT_CHAR_LEN) + '... [abgeschnitten: max 4000 Zeichen erreicht]';
    try {
      return JSON.parse(truncatedStr);
    } catch {
      return truncatedStr;
    }
  } catch {
    return String(output).slice(0, MAX_RESULT_CHAR_LEN);
  }
}

function validateArguments(args: Record<string, unknown>, parameters: ToolDefinitionParams): string | null {
  if (!parameters || typeof parameters !== 'object') return null;

  if (Array.isArray(parameters.required)) {
    for (const reqKey of parameters.required) {
      if (args[reqKey] === undefined || args[reqKey] === null || args[reqKey] === '') {
        return `Pflichtparameter "${reqKey}" fehlt oder ist leer.`;
      }
    }
  }

  if (parameters.properties && typeof parameters.properties === 'object') {
    for (const [key, propDef] of Object.entries(parameters.properties)) {
      const val = args[key];
      if (val !== undefined && val !== null && propDef && typeof propDef === 'object') {
        const expectedType = (propDef as { type?: string }).type;
        if (expectedType === 'string' && typeof val !== 'string') {
          return `Parameter "${key}" muss vom Typ String sein.`;
        }
        if ((expectedType === 'integer' || expectedType === 'number') && typeof val !== 'number') {
          return `Parameter "${key}" muss eine Zahl sein.`;
        }
        if (expectedType === 'boolean' && typeof val !== 'boolean') {
          return `Parameter "${key}" muss ein Boolean sein.`;
        }
        if (expectedType === 'object' && (typeof val !== 'object' || Array.isArray(val))) {
          return `Parameter "${key}" muss ein Objekt sein.`;
        }
      }
    }
  }

  return null;
}

interface ToolDefinitionParams {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
}

export class ToolExecutionEngine {
  /**
   * Executes a registered tool with full security guards (validation, timeout, abort,
   * recursion check via AsyncLocalStorage, result size limiting, and exception isolation).
   */
  public static async executeTool(request: ToolExecutionRequest): Promise<ToolExecutionResponse> {
    const startTime = Date.now();
    const toolName = typeof request.toolName === 'string' ? request.toolName.trim() : '';

    if (!toolName) {
      return {
        success: false,
        error: 'Kein Tool-Name angegeben.',
        toolName: 'unknown',
        durationMs: Date.now() - startTime,
      };
    }

    const tool = ToolRegistry.get(toolName);
    if (!tool) {
      return {
        success: false,
        error: `Unbekanntes oder nicht registriertes Tool: "${toolName}".`,
        toolName,
        durationMs: Date.now() - startTime,
      };
    }

    // Recursion / Reentrancy protection via AsyncLocalStorage
    const currentStack = executionContextStorage.getStore() ?? new Set<string>();
    if (currentStack.has(toolName)) {
      return {
        success: false,
        error: `Sicherheitsfehler: Rekursive oder reentrante Ausführung des Tools "${toolName}" ist nicht zulässig.`,
        toolName,
        durationMs: Date.now() - startTime,
      };
    }

    const args = request.args && typeof request.args === 'object' && !Array.isArray(request.args)
      ? request.args
      : {};

    // Argument size protection
    try {
      const argStr = JSON.stringify(args);
      if (argStr.length > MAX_ARG_STRING_LEN) {
        return {
          success: false,
          error: `Argumente überschreiten die Maximallänge von ${MAX_ARG_STRING_LEN} Zeichen.`,
          toolName,
          durationMs: Date.now() - startTime,
        };
      }
    } catch {
      return {
        success: false,
        error: 'Ungültige, nicht serialisierbare Argumente übergeben.',
        toolName,
        durationMs: Date.now() - startTime,
      };
    }

    // Argument schema validation
    const validationError = validateArguments(args, tool.parameters);
    if (validationError) {
      return {
        success: false,
        error: validationError,
        toolName,
        durationMs: Date.now() - startTime,
      };
    }

    // Setup Timeout and AbortSignal
    const timeoutMs = typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs)
      ? Math.max(500, Math.min(30000, request.timeoutMs))
      : DEFAULT_TIMEOUT_MS;

    const controller = new AbortController();
    const combinedSignal = controller.signal;

    if (request.signal) {
      if (request.signal.aborted) {
        return {
          success: false,
          error: 'Die Ausführung wurde vor dem Start abgebrochen.',
          toolName,
          durationMs: Date.now() - startTime,
        };
      }
      request.signal.addEventListener('abort', () => controller.abort(request.signal?.reason), { once: true });
    }

    const timer = setTimeout(() => {
      controller.abort(new DOMException('Tool execution timed out', 'TimeoutError'));
    }, timeoutMs);

    const context: ToolExecutionContext = {
      signal: combinedSignal,
      timeoutMs,
      ...(request.metadata ? { metadata: request.metadata } : {}),
    };

    const nextStack = new Set(currentStack);
    nextStack.add(toolName);

    return executionContextStorage.run(nextStack, async () => {
      try {
        const executionPromise = tool.execute(args, context);
        const timeoutPromise = new Promise<never>((_, reject) => {
          combinedSignal.addEventListener('abort', () => {
            if (combinedSignal.aborted) {
              reject(new Error(combinedSignal.reason instanceof Error ? combinedSignal.reason.message : 'Tool execution timed out or was aborted.'));
            }
          }, { once: true });
        });

        const result: ToolExecutionResult = await Promise.race([executionPromise, timeoutPromise]);
        clearTimeout(timer);

        const durationMs = Date.now() - startTime;

        if (!result.success) {
          return {
            success: false,
            error: result.error || 'Das Tool hat einen Fehler gemeldet.',
            toolName,
            durationMs,
          };
        }

        return {
          success: true,
          data: sanitizeAndTruncateOutput(result.output),
          toolName,
          durationMs,
        };
      } catch (err) {
        clearTimeout(timer);
        const durationMs = Date.now() - startTime;
        const errorMessage = err instanceof Error ? err.message : 'Unbekannter Ausführungsfehler im Tool.';

        return {
          success: false,
          error: errorMessage,
          toolName,
          durationMs,
        };
      }
    });
  }
}
