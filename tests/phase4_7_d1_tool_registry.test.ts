/**
 * LEONIE – Phase 4.7-D1: Tool Registry Unit Tests
 *
 * Deterministic tests for ToolRegistry registration, retrieval, listing,
 * duplicate handling, and validation.
 */

import { strict as assert } from 'node:assert';
import { ToolRegistry } from '../src/services/ai/toolRegistry.ts';
import type { ToolDefinition } from '../src/services/ai/toolTypes.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  ToolRegistry.clear();
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

const dummyTool: ToolDefinition = {
  name: 'test_tool',
  description: 'A test tool for unit testing.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Query string' },
    },
    required: ['query'],
  },
  execute: async (args) => ({
    success: true,
    output: { echoed: args.query },
  }),
};

await test('1. Tool registration and retrieval', async () => {
  assert.equal(ToolRegistry.has('test_tool'), false);
  assert.equal(ToolRegistry.get('test_tool'), undefined);

  ToolRegistry.register(dummyTool);

  assert.equal(ToolRegistry.has('test_tool'), true);
  const found = ToolRegistry.get('test_tool');
  assert.ok(found);
  assert.equal(found?.name, 'test_tool');
  assert.equal(found?.description, 'A test tool for unit testing.');
});

await test('2. Tool listing returns all registered tools', async () => {
  assert.equal(ToolRegistry.list().length, 0);

  ToolRegistry.register(dummyTool);
  ToolRegistry.register({
    name: 'second_tool',
    description: 'Second tool',
    parameters: { type: 'object' },
    execute: async () => ({ success: true }),
  });

  const list = ToolRegistry.list();
  assert.equal(list.length, 2);
  assert.ok(list.some((t) => t.name === 'test_tool'));
  assert.ok(list.some((t) => t.name === 'second_tool'));
});

await test('3. Duplicate tool registration throws an error', async () => {
  ToolRegistry.register(dummyTool);

  assert.throws(() => {
    ToolRegistry.register(dummyTool);
  }, /already registered/i);
});

await test('4. Invalid tool definition (empty name or missing execute) throws an error', async () => {
  assert.throws(() => {
    ToolRegistry.register({
      name: '',
      description: 'Invalid',
      parameters: { type: 'object' },
      execute: async () => ({ success: true }),
    });
  }, /valid non-empty name/i);

  assert.throws(() => {
    ToolRegistry.register({
      name: 'no_execute',
      description: 'Invalid',
      parameters: { type: 'object' },
      execute: null as unknown as ToolDefinition['execute'],
    });
  }, /execute function/i);
});

await test('5. Unknown tool retrieval returns undefined', async () => {
  assert.equal(ToolRegistry.get('nonexistent'), undefined);
  assert.equal(ToolRegistry.has('nonexistent'), false);
});

console.log('Alle 5 Phase-4.7-D1 Tool-Registry-Tests erfolgreich bestanden.');
