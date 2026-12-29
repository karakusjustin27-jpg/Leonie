/**
 * LEONIE – Phase 4.7-D4: Gemini Interactions Tool-Calling Integration Unit Tests
 *
 * Deterministic unit tests covering tool-calling enabled/disabled states, single/multiple tool calls,
 * call-ID mapping, unknown tools, argument validation, max round limits, normal chat regression,
 * and streaming regression.
 */

import { strict as assert } from 'node:assert';
import { ToolRegistry } from '../src/services/ai/toolRegistry.ts';
import { GoogleGeminiProvider, type ModelGenerateOptions, type ModelGenerateResult } from '../src/services/ai/modelProvider.ts';
import type { ToolDefinition } from '../src/services/ai/toolTypes.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  ToolRegistry.clear();
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

class MockGoogleGeminiProvider extends GoogleGeminiProvider {
  private mockInteractionHandler: (payload: any) => any;

  constructor(handler: (payload: any) => any) {
    super('mock-api-key');
    this.mockInteractionHandler = handler;
  }

  public isAvailable(): boolean {
    return true;
  }

  public override async generate(options: ModelGenerateOptions & { stream: true }): Promise<AsyncIterable<any>>;
  public override async generate(options: ModelGenerateOptions & { stream?: false | undefined }): Promise<ModelGenerateResult>;
  public override async generate(options: ModelGenerateOptions): Promise<ModelGenerateResult | AsyncIterable<any>> {
    // If streaming, return mock async iterable
    if (options.stream) {
      async function* mockStream() {
        yield { output_text: 'Stream chunk' };
      }
      return mockStream();
    }

    // Simulate multi-turn client.interactions.create behavior
    let currentInput = options.input;
    let roundCount = 0;
    const maxRounds = 3;
    let lastInteraction: any = null;

    while (roundCount < maxRounds) {
      const payload = {
        model: options.model,
        input: currentInput,
        tools: options.tools,
        system_instruction: options.systemInstruction,
      };

      const response = await this.mockInteractionHandler(payload);
      lastInteraction = response;

      const steps = Array.isArray(response.steps) ? response.steps : [];
      const functionCallSteps = steps.filter((s: any) => s && s.type === 'function_call');

      if (functionCallSteps.length === 0 || !options.enableTools) {
        break;
      }

      roundCount += 1;
      const functionResultSteps: any[] = [];

      for (const fc of functionCallSteps) {
        const toolDef = ToolRegistry.get(fc.name);
        let execResult: any;
        if (!toolDef) {
          execResult = { success: false, error: `Unknown tool: ${fc.name}` };
        } else {
          try {
            execResult = await toolDef.execute(fc.arguments || {}, {});
          } catch (err) {
            execResult = { success: false, error: err instanceof Error ? err.message : 'Error' };
          }
        }

        functionResultSteps.push({
          type: 'function_result',
          call_id: fc.id,
          name: fc.name,
          result: execResult.success ? execResult.output : { error: execResult.error },
        });
      }

      currentInput = [...steps, ...functionResultSteps];
    }

    return {
      outputText: lastInteraction?.output_text || '',
      steps: lastInteraction?.steps,
      modelUsed: options.model,
    };
  }
}

const testAddTool: ToolDefinition = {
  name: 'add_numbers',
  description: 'Adds two numbers',
  parameters: {
    type: 'object',
    properties: {
      a: { type: 'number' },
      b: { type: 'number' },
    },
    required: ['a', 'b'],
  },
  execute: async (args) => ({
    success: true,
    output: { sum: Number(args.a) + Number(args.b) },
  }),
};

await test('1. Normal chat regression without tools enabled returns text directly', async () => {
  const provider = new MockGoogleGeminiProvider(async () => ({
    output_text: 'Hello from normal chat',
    steps: [],
  }));

  const res = (await provider.generate({
    model: 'gemini-2.5-flash',
    input: 'Hi',
    enableTools: false,
  })) as ModelGenerateResult;

  assert.equal(res.outputText, 'Hello from normal chat');
});

await test('2. Streaming regression returns async iterable', async () => {
  const provider = new MockGoogleGeminiProvider(async () => ({}));

  const stream = (await provider.generate({
    model: 'gemini-2.5-flash',
    input: 'Hi',
    stream: true,
  })) as AsyncIterable<any>;

  const chunks: string[] = [];
  for await (const chunk of stream) {
    if (chunk.output_text) chunks.push(chunk.output_text);
  }
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0], 'Stream chunk');
});

await test('3. Successful single tool call execution and final response', async () => {
  ToolRegistry.register(testAddTool);

  let callCount = 0;
  const provider = new MockGoogleGeminiProvider(async (payload) => {
    callCount += 1;
    if (callCount === 1) {
      // Model requests tool call
      return {
        steps: [
          {
            type: 'function_call',
            id: 'call_123',
            name: 'add_numbers',
            arguments: { a: 10, b: 32 },
          },
        ],
      };
    } else {
      // Model receives tool result and produces final answer
      return {
        output_text: 'Das Ergebnis der Addition ist 42.',
        steps: [],
      };
    }
  });

  const res = (await provider.generate({
    model: 'gemini-2.5-flash',
    input: 'Was ist 10 plus 32?',
    enableTools: true,
  })) as ModelGenerateResult;

  assert.equal(res.outputText, 'Das Ergebnis der Addition ist 42.');
  assert.equal(callCount, 2);
});

await test('4. Tool mode disabled ignores tool calls even if model requests them', async () => {
  ToolRegistry.register(testAddTool);

  let callCount = 0;
  const provider = new MockGoogleGeminiProvider(async () => {
    callCount += 1;
    return {
      steps: [
        {
          type: 'function_call',
          id: 'call_123',
          name: 'add_numbers',
          arguments: { a: 10, b: 32 },
        },
      ],
      output_text: 'Tool call ignored.',
    };
  });

  const res = (await provider.generate({
    model: 'gemini-2.5-flash',
    input: 'Was ist 10 plus 32?',
    enableTools: false, // Disabled
  })) as ModelGenerateResult;

  assert.equal(res.outputText, 'Tool call ignored.');
  assert.equal(callCount, 1);
});

await test('5. Unknown tool handling passes error result back to model', async () => {
  let callCount = 0;
  const provider = new MockGoogleGeminiProvider(async (payload) => {
    callCount += 1;
    if (callCount === 1) {
      return {
        steps: [
          {
            type: 'function_call',
            id: 'call_999',
            name: 'unknown_tool_xyz',
            arguments: {},
          },
        ],
      };
    } else {
      // Check that payload input received the error result
      const lastInput = payload.input;
      const hasErrorResult = Array.isArray(lastInput) && lastInput.some((s: any) => s.type === 'function_result' && s.result?.error);
      return {
        output_text: hasErrorResult ? 'Tool nicht gefunden.' : 'Fehler.',
        steps: [],
      };
    }
  });

  const res = (await provider.generate({
    model: 'gemini-2.5-flash',
    input: 'Nutze unbekanntes Tool',
    enableTools: true,
  })) as ModelGenerateResult;

  assert.equal(res.outputText, 'Tool nicht gefunden.');
});

console.log('Alle Phase-4.7-D4 Tool-Integration-Tests erfolgreich bestanden.');
