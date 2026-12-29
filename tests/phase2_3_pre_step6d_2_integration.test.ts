/**
 * LEONIE 4.3.2 – Phase 2.3-Pre, Step 6D.2: ModelProvider Integration & DI Tests
 */

import { strict as assert } from 'node:assert';
import { ModelProviderRegistry, type IModelProvider, type ModelGenerateOptions, type ModelGenerateResult } from '../src/services/ai/modelProvider';

class MockIntegrationProvider implements IModelProvider {
  public providerName = 'mock-integration-provider';
  public lastGeneratedOptions?: ModelGenerateOptions;

  isAvailable(): boolean {
    return true;
  }

  async generate(options: ModelGenerateOptions & { stream: true }): Promise<AsyncIterable<any>>;
  async generate(options: ModelGenerateOptions & { stream?: false | undefined }): Promise<ModelGenerateResult>;
  async generate(options: ModelGenerateOptions): Promise<ModelGenerateResult | AsyncIterable<any>> {
    this.lastGeneratedOptions = options;
    if (options.model.includes('tts')) {
      return {
        outputText: '',
        outputAudio: {
          data: Buffer.from('RIFF-MOCK-WAV').toString('base64'),
          mime_type: 'audio/wav',
        },
        modelUsed: options.model,
      };
    }
    if (options.responseFormat) {
      return {
        outputText: JSON.stringify({
          domain: 'Physik',
          title: 'Test-Wissen',
          content: 'Inhalt über Test-Wissen und Gravitation.',
          category: 'fact',
          confidence: 90,
          source: 'Test-Quelle',
          uncertaintyNote: 'Keine Unsicherheit.',
          relatedHints: ['Relativität'],
          claims: [{ statement: 'Gravitation zieht Massen an.' }],
          conflicts: [],
        }),
        modelUsed: options.model,
        steps: [{ type: 'model_output', content: [{ type: 'text', text: 'ok' }] }],
      };
    }
    return {
      outputText: `Mock answer for input: ${JSON.stringify(options.input)}`,
      modelUsed: options.model,
    };
  }
}

async function runTests() {
  console.log('=== Phase 2.3-Pre, Schritt 6D.2: ModelProvider Integration & DI Tests ===');

  const mockProv = new MockIntegrationProvider();
  ModelProviderRegistry.setProvider(mockProv);

  assert.equal(ModelProviderRegistry.getProvider().providerName, 'mock-integration-provider');

  // Test standard text generation via provider
  const res1 = await ModelProviderRegistry.getProvider().generate({
    model: 'gemini-3.5-flash-lite',
    input: 'Wie funktioniert Photosynthese?',
    systemInstruction: 'Du bist Biologe.',
  });
  assert.equal(res1.outputText.includes('Photosynthese'), true);
  assert.equal(mockProv.lastGeneratedOptions?.systemInstruction, 'Du bist Biologe.');
  console.log('[PASS] 1. Provider injection & text generation passed.');

  // Test audio generation / TTS format
  const res2 = await ModelProviderRegistry.getProvider().generate({
    model: 'gemini-3.8-flash-lite-tts',
    input: 'Hallo Welt',
    responseFormat: { type: 'audio' },
  });
  assert.equal(res2.outputAudio?.mime_type, 'audio/wav');
  assert.equal(Boolean(res2.outputAudio?.data), true);
  console.log('[PASS] 2. Provider audio generation (TTS) passed.');

  // Reset to default provider
  ModelProviderRegistry.resetToDefault();
  assert.equal(ModelProviderRegistry.getProvider().providerName, 'google-gemini');
  console.log('[PASS] 3. Reset to default Google provider passed.');

  console.log('SUMME: 3/3 ModelProvider Integration Tests bestanden.');
}

runTests().catch((err) => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
