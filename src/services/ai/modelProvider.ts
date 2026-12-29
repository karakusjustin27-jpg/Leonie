/**
 * LEONIE 4.3.2 – ModelProvider Abstraction, Google Gemini Adapter & Provider Registry
 *
 * Provides a clean, provider-agnostic interface (IModelProvider) for LLM generation (unary and streaming),
 * a concrete Google Gemini adapter with controlled tool-calling support, and a central registry.
 */

import { GoogleGenAI } from '@google/genai';
import { ToolRegistry } from './toolRegistry';
import { ToolExecutionEngine } from './toolExecutionEngine';
import { adaptToolsToGemini } from './toolSchemaAdapter';

export interface ModelGenerateOptions {
  model: string;
  systemInstruction?: string;
  input: string | Array<Record<string, unknown>> | Array<unknown>;
  tools?: Array<Record<string, unknown>>;
  enableTools?: boolean;
  toolNames?: string[];
  responseFormat?: Record<string, unknown>;
  generationConfig?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  stream?: boolean;
  store?: boolean;
  signal?: AbortSignal;
  apiVersion?: string;
}

export interface ModelGenerateResult {
  outputText: string;
  outputAudio?: {
    data: string;
    mime_type?: string;
  };
  steps?: unknown[];
  modelUsed: string;
}

export interface IModelProvider {
  readonly providerName: string;
  isAvailable(): boolean;
  generate(options: ModelGenerateOptions & { stream: true }): Promise<AsyncIterable<any>>;
  generate(options: ModelGenerateOptions & { stream?: false | undefined }): Promise<ModelGenerateResult>;
  generate(options: ModelGenerateOptions): Promise<ModelGenerateResult | AsyncIterable<any>>;
}

export class GoogleGeminiProvider implements IModelProvider {
  public readonly providerName = 'google-gemini';
  private apiKeyOverride?: string;
  private apiVersionOverride?: string;

  constructor(apiKey?: string, apiVersion?: string) {
    this.apiKeyOverride = apiKey;
    this.apiVersionOverride = apiVersion;
  }

  public isAvailable(): boolean {
    const key = this.apiKeyOverride || process.env.GEMINI_API_KEY;
    return Boolean(typeof key === 'string' && key.trim().length > 0);
  }

  private getClient(apiVersion?: string): GoogleGenAI | null {
    const key = (this.apiKeyOverride || process.env.GEMINI_API_KEY)?.trim();
    if (!key) return null;
    return new GoogleGenAI({
      apiKey: key,
      ...(apiVersion || this.apiVersionOverride ? { apiVersion: apiVersion || this.apiVersionOverride } : {}),
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        retryOptions: { attempts: 1 },
      },
    });
  }

  public async generate(options: ModelGenerateOptions & { stream: true }): Promise<AsyncIterable<any>>;
  public async generate(options: ModelGenerateOptions & { stream?: false | undefined }): Promise<ModelGenerateResult>;
  public async generate(options: ModelGenerateOptions): Promise<ModelGenerateResult | AsyncIterable<any>> {
    const client = this.getClient(options.apiVersion);
    if (!client) {
      throw new Error('Google Gemini API key is not configured.');
    }

    // Resolve tools if explicitly enabled
    let geminiTools = options.tools;
    if (!geminiTools && options.enableTools) {
      const registeredDefs = options.toolNames && options.toolNames.length > 0
        ? options.toolNames.map((n) => ToolRegistry.get(n)).filter((t): t is NonNullable<typeof t> => Boolean(t))
        : ToolRegistry.list();
      if (registeredDefs.length > 0) {
        geminiTools = adaptToolsToGemini(registeredDefs);
      }
    }

    const interactionPayload: Record<string, unknown> = {
      model: options.model,
      input: options.input,
      store: options.store !== undefined ? options.store : false,
      ...(options.stream ? { stream: true } : {}),
    };

    if (options.systemInstruction) {
      interactionPayload.system_instruction = options.systemInstruction;
    }
    if (geminiTools && geminiTools.length > 0) {
      interactionPayload.tools = geminiTools;
    }
    if (options.responseFormat) {
      interactionPayload.response_format = options.responseFormat;
    }

    const genConfig: Record<string, unknown> = {
      ...(options.generationConfig || {}),
    };
    if (options.temperature !== undefined) {
      genConfig.temperature = options.temperature;
    }
    if (options.maxOutputTokens !== undefined) {
      genConfig.max_output_tokens = options.maxOutputTokens;
    }
    if (Object.keys(genConfig).length > 0) {
      interactionPayload.generation_config = genConfig;
    }

    const callOpts = options.signal ? { signal: options.signal } : undefined;

    // If streaming, execute standard single interaction stream
    if (options.stream) {
      const interaction = await client.interactions.create(
        interactionPayload as Parameters<typeof client.interactions.create>[0],
        callOpts
      );
      return interaction as AsyncIterable<any>;
    }

    // Unary generation with optional controlled tool-calling loop (max 3 rounds)
    let currentInput: unknown = options.input;
    let finalInteraction: unknown = null;
    let roundCount = 0;
    const maxToolRounds = 3;
    const seenCallIds = new Set<string>();

    while (roundCount < maxToolRounds) {
      const currentPayload = {
        ...interactionPayload,
        input: currentInput,
      };

      const interaction = await client.interactions.create(
        currentPayload as Parameters<typeof client.interactions.create>[0],
        callOpts
      );
      finalInteraction = interaction;

      const resObj = interaction as {
        output_text?: string;
        output_audio?: { data: string; mime_type?: string };
        steps?: Array<any>;
      };

      const steps = Array.isArray(resObj.steps) ? resObj.steps : [];
      const functionCallSteps = steps.filter((s) => s && s.type === 'function_call');

      // If no tool calls requested by model, we are done
      if (functionCallSteps.length === 0 || !options.enableTools) {
        break;
      }

      roundCount += 1;
      const functionResultSteps: Array<Record<string, unknown>> = [];

      for (const fc of functionCallSteps) {
        const callId = typeof fc.id === 'string' ? fc.id.trim() : '';
        const toolName = typeof fc.name === 'string' ? fc.name.trim() : '';
        const args = fc.arguments && typeof fc.arguments === 'object' ? fc.arguments : {};

        if (!callId || seenCallIds.has(callId)) {
          functionResultSteps.push({
            type: 'function_result',
            call_id: callId || `fallback_${Math.random()}`,
            name: toolName || 'unknown',
            result: { error: 'Fehlende oder doppelte Call-ID in Funktionsaufruf.' },
          });
          continue;
        }
        seenCallIds.add(callId);

        // Execute tool via ToolExecutionEngine
        const execRes = await ToolExecutionEngine.executeTool({
          toolName,
          args: args as Record<string, unknown>,
          signal: options.signal,
        });

        functionResultSteps.push({
          type: 'function_result',
          call_id: callId,
          name: toolName,
          result: execRes.success ? (execRes.data ?? { status: 'success' }) : { error: execRes.error || 'Tool execution failed' },
        });
      }

      // Build follow-up input consisting of existing steps + new function result steps
      currentInput = [...steps, ...functionResultSteps];
    }

    const resObj = finalInteraction as {
      output_text?: string;
      output_audio?: { data: string; mime_type?: string };
      steps?: unknown[];
    };

    const outputText = typeof resObj.output_text === 'string' ? resObj.output_text : '';
    const outputAudio = resObj.output_audio
      ? {
          data: resObj.output_audio.data,
          mime_type: resObj.output_audio.mime_type,
        }
      : undefined;

    return {
      outputText,
      outputAudio,
      steps: Array.isArray(resObj.steps) ? resObj.steps : undefined,
      modelUsed: options.model,
    };
  }
}

/**
 * Central ModelProvider Registry & Dependency Injection manager
 */
export class ModelProviderRegistry {
  private static activeProvider: IModelProvider = new GoogleGeminiProvider();
  private static registeredProviders = new Map<string, IModelProvider>();

  static {
    ModelProviderRegistry.registeredProviders.set('google-gemini', ModelProviderRegistry.activeProvider);
  }

  public static getProvider(): IModelProvider {
    return ModelProviderRegistry.activeProvider;
  }

  public static setProvider(provider: IModelProvider): void {
    ModelProviderRegistry.activeProvider = provider;
  }

  public static register(name: string, provider: IModelProvider): void {
    ModelProviderRegistry.registeredProviders.set(name, provider);
  }

  public static resetToDefault(): void {
    ModelProviderRegistry.activeProvider = new GoogleGeminiProvider();
  }
}

// Default singleton instance connected to server process.env
export const defaultGoogleProvider = new GoogleGeminiProvider();
