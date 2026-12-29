/**
 * LEONIE 4.3.2 – Phase 2.3-Pre, Step 6D: ModelProvider Abstraction & Google Adapter Tests
 */

import { strict as assert } from 'node:assert';
import { GoogleGeminiProvider, type IModelProvider, type ModelGenerateOptions, type ModelGenerateResult } from '../src/services/ai/modelProvider';

class MockTestProvider implements IModelProvider {
  public readonly providerName = 'mock-test-provider';
  public lastOptions?: ModelGenerateOptions;

  isAvailable(): boolean {
    return true;
  }

  async generate(options: ModelGenerateOptions & { stream: true }): Promise<AsyncIterable<any>>;
  async generate(options: ModelGenerateOptions & { stream?: false | undefined }): Promise<ModelGenerateResult>;
  async generate(options: ModelGenerateOptions): Promise<ModelGenerateResult | AsyncIterable<any>> {
    this.lastOptions = options;
    return {
      outputText: `Mock response for: ${JSON.stringify(options.input)}`,
      modelUsed: options.model,
      steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Mock response' }] }],
    };
  }
}

async function runTests() {
  console.log('=== Phase 2.3-Pre, Schritt 6D: ModelProvider & Google Adapter Tests ===');

  // 1. Test Mock Provider (Interface compliance)
  const mockProv = new MockTestProvider();
  assert.equal(mockProv.providerName, 'mock-test-provider');
  assert.equal(mockProv.isAvailable(), true);

  const mockRes = await mockProv.generate({
    model: 'test-model',
    input: 'Was ist Gravitation?',
    systemInstruction: 'Du bist ein Physiker.',
  });

  assert.equal(mockRes.modelUsed, 'test-model');
  assert.equal(mockRes.outputText.includes('Was ist Gravitation?'), true);
  assert.equal(mockProv.lastOptions?.model, 'test-model');
  console.log('[PASS] 1. IModelProvider interface & MockTestProvider execution passed.');

  // 2. Test GoogleGeminiProvider initialization and missing API key check
  const unconfiguredProvider = new GoogleGeminiProvider('   ');
  assert.equal(unconfiguredProvider.isAvailable(), false);
  assert.equal(unconfiguredProvider.providerName, 'google-gemini');

  let errorCaught = false;
  try {
    await unconfiguredProvider.generate({
      model: 'gemini-3.5-flash-lite',
      input: 'Test',
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('API key is not configured')) {
      errorCaught = true;
    }
  }
  assert.equal(errorCaught, true);
  console.log('[PASS] 2. GoogleGeminiProvider handles unconfigured API key correctly.');

  // 3. Test GoogleGeminiProvider with valid mock API key structure
  const configuredProvider = new GoogleGeminiProvider('AIzaSyMockTestKeyForLeonieStep6D');
  assert.equal(configuredProvider.isAvailable(), true);
  console.log('[PASS] 3. GoogleGeminiProvider availability detection with API key passed.');

  console.log('SUMME: 3/3 ModelProvider Tests bestanden.');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
