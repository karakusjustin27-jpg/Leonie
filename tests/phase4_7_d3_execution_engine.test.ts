/**
 * LEONIE – Phase 4.7-D3: ToolExecutionEngine Unit Tests
 *
 * Deterministic tests for ToolExecutionEngine validation, unknown tools, exceptions,
 * timeouts, AbortSignals, result size truncation (max 4000 chars), recursion prevention,
 * and parallel/repeated executions.
 */

import { strict as assert } from 'node:assert';
import { ToolRegistry } from '../src/services/ai/toolRegistry.ts';
import { ToolExecutionEngine } from '../src/services/ai/toolExecutionEngine.ts';
import type { ToolDefinition } from '../src/services/ai/toolTypes.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  ToolRegistry.clear();
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

await test('1. Successful tool execution returns structured response with data and durationMs', async () => {
  const sampleTool: ToolDefinition = {
    name: 'echo_tool',
    description: 'Echoes back the input argument',
    parameters: {
      type: 'object',
      properties: {
        msg: { type: 'string' },
      },
      required: ['msg'],
    },
    execute: async (args) => ({
      success: true,
      output: { echoed: args.msg },
    }),
  };
  ToolRegistry.register(sampleTool);

  const res = await ToolExecutionEngine.executeTool({
    toolName: 'echo_tool',
    args: { msg: 'Hello Leonie' },
  });

  assert.equal(res.success, true);
  assert.equal(res.toolName, 'echo_tool');
  assert.deepEqual(res.data, { echoed: 'Hello Leonie' });
  assert.equal(typeof res.durationMs, 'number');
  assert.ok(res.durationMs >= 0);
});

await test('2. Unknown tool rejection returns success: false with clean error', async () => {
  const res = await ToolExecutionEngine.executeTool({
    toolName: 'nonexistent_tool',
    args: {},
  });

  assert.equal(res.success, false);
  assert.ok(res.error?.includes('Unbekanntes oder nicht registriertes Tool'));
  assert.equal(res.toolName, 'nonexistent_tool');
});

await test('3. Missing required parameters fails validation', async () => {
  const requiredTool: ToolDefinition = {
    name: 'calc_tool',
    description: 'Requires a number',
    parameters: {
      type: 'object',
      properties: {
        val: { type: 'integer' },
      },
      required: ['val'],
    },
    execute: async (args) => ({ success: true, output: args.val }),
  };
  ToolRegistry.register(requiredTool);

  const res = await ToolExecutionEngine.executeTool({
    toolName: 'calc_tool',
    args: {},
  });

  assert.equal(res.success, false);
  assert.ok(res.error?.includes('Pflichtparameter "val" fehlt'));
});

await test('4. Tool exception is caught safely without leaking stack traces', async () => {
  const faultyTool: ToolDefinition = {
    name: 'faulty_tool',
    description: 'Throws an error',
    parameters: { type: 'object' },
    execute: async () => {
      throw new Error('Database connection failed / internal secret stack trace');
    },
  };
  ToolRegistry.register(faultyTool);

  const res = await ToolExecutionEngine.executeTool({
    toolName: 'faulty_tool',
    args: {},
  });

  assert.equal(res.success, false);
  assert.equal(res.error, 'Database connection failed / internal secret stack trace');
});

await test('5. Timeout handling triggers on slow tools', async () => {
  const slowTool: ToolDefinition = {
    name: 'slow_tool',
    description: 'Takes too long',
    parameters: { type: 'object' },
    execute: async (_args, context) => {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 2000);
        context.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error(context.signal?.reason instanceof Error ? context.signal.reason.message : 'Aborted'));
        });
      });
      return { success: true };
    },
  };
  ToolRegistry.register(slowTool);

  const res = await ToolExecutionEngine.executeTool({
    toolName: 'slow_tool',
    args: {},
    timeoutMs: 150,
  });

  assert.equal(res.success, false);
  assert.ok(res.error);
});

await test('6. Result size limitation truncates outputs exceeding 4000 characters', async () => {
  const largeTool: ToolDefinition = {
    name: 'large_tool',
    description: 'Returns huge text',
    parameters: { type: 'object' },
    execute: async () => ({
      success: true,
      output: 'A'.repeat(6000),
    }),
  };
  ToolRegistry.register(largeTool);

  const res = await ToolExecutionEngine.executeTool({
    toolName: 'large_tool',
    args: {},
  });

  assert.equal(res.success, true);
  assert.ok(typeof res.data === 'string');
  assert.ok((res.data as string).length <= 4100);
  assert.ok((res.data as string).includes('[abgeschnitten'));
});

await test('7. Recursive execution prevention blocks re-entrant calls', async () => {
  let recursionAttempted = false;
  const recursiveTool: ToolDefinition = {
    name: 'recursive_tool',
    description: 'Calls itself',
    parameters: { type: 'object' },
    execute: async () => {
      recursionAttempted = true;
      return await ToolExecutionEngine.executeTool({
        toolName: 'recursive_tool',
        args: {},
      });
    },
  };
  ToolRegistry.register(recursiveTool);

  const res = await ToolExecutionEngine.executeTool({
    toolName: 'recursive_tool',
    args: {},
  });

  assert.equal(recursionAttempted, true);
  assert.equal(res.success, false);
  assert.ok(res.error?.includes('Rekursive oder reentrante Ausführung'));
});

await test('8. Parallel and repeated executions work correctly', async () => {
  const repeatTool: ToolDefinition = {
    name: 'repeat_tool',
    description: 'Repeats value',
    parameters: {
      type: 'object',
      properties: { n: { type: 'integer' } },
      required: ['n'],
    },
    execute: async (args) => ({ success: true, output: Number(args.n) * 2 }),
  };
  ToolRegistry.register(repeatTool);

  const promises = [1, 2, 3, 4, 5].map((n) =>
    ToolExecutionEngine.executeTool({
      toolName: 'repeat_tool',
      args: { n },
    })
  );

  const results = await Promise.all(promises);
  assert.equal(results.length, 5);
  for (let i = 0; i < 5; i++) {
    assert.equal(results[i].success, true);
    assert.equal(results[i].data, (i + 1) * 2);
  }
});

console.log('Alle Phase-4.7-D3 Tool-Execution-Engine-Tests erfolgreich bestanden.');
