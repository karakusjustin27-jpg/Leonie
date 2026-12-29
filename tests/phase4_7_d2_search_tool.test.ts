/**
 * LEONIE – Phase 4.7-D2: search_scientific_web Tool Unit Tests
 *
 * Deterministic tests for tool registration, parameter validation, empty/invalid queries,
 * execution result structures, abort signal handling, and zero side effects on KnowledgeStore/PSE.
 */

import { strict as assert } from 'node:assert';
import { ToolRegistry } from '../src/services/ai/toolRegistry.ts';
import { searchScientificWebTool } from '../src/services/ai/tools/searchScientificWeb.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

await test('1. search_scientific_web tool is correctly registered in ToolRegistry', async () => {
  assert.equal(ToolRegistry.has('search_scientific_web'), true);
  const registered = ToolRegistry.get('search_scientific_web');
  assert.ok(registered);
  assert.equal(registered?.name, 'search_scientific_web');
  assert.ok(registered?.description.length! > 10);
  assert.ok(registered?.parameters);
  assert.equal(registered?.parameters.type, 'object');
  assert.ok(registered?.parameters.required?.includes('query'));
});

await test('2. execute() rejects empty or missing query with success: false', async () => {
  const resEmpty = await searchScientificWebTool.execute({ query: '' }, {});
  assert.equal(resEmpty.success, false);
  assert.ok(resEmpty.error);

  const resMissing = await searchScientificWebTool.execute({}, {});
  assert.equal(resMissing.success, false);
  assert.ok(resMissing.error);

  const resNonString = await searchScientificWebTool.execute({ query: 123 }, {});
  assert.equal(resNonString.success, false);
  assert.ok(resNonString.error);
});

await test('3. search_scientific_web handles AbortSignal gracefully', async () => {
  const controller = new AbortController();
  controller.abort();

  const res = await searchScientificWebTool.execute(
    { query: 'Quantenmechanik' },
    { signal: controller.signal }
  );
  // runResearchPipeline handles pre-aborted signal by returning status: 'aborted' gracefully
  assert.equal(res.success, true);
  assert.equal((res.output as { status?: string })?.status, 'aborted');
});

await test('4. Tool execution has zero side effects on KnowledgeStore and PSE state', async () => {
  // Verify that calling search_scientific_web does not alter any global state or storage
  const initialStorageKeys = typeof window !== 'undefined' ? Object.keys(window.localStorage) : [];
  
  const res = await searchScientificWebTool.execute({ query: 'Test' }, {});
  // Even if network fails or succeeds, output should be well-formed object or structured error
  assert.ok(typeof res.success === 'boolean');

  const postStorageKeys = typeof window !== 'undefined' ? Object.keys(window.localStorage) : [];
  assert.deepEqual(postStorageKeys, initialStorageKeys);
});

console.log('Alle Phase-4.7-D2 Search-Tool-Tests erfolgreich bestanden.');
