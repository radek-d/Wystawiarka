import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
const helperGenerateMock = vi.fn();

vi.mock('./clientApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./clientApi')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

vi.mock('../components/chatgptHelper', () => ({
  helperGenerate: (...args: unknown[]) => helperGenerateMock(...args),
}));

import { autoGenerateOffer, autoSelectCategory, autoSuggestParameters, type AiRuntime } from './autoAiClient';
import type { OfferContent, ProductFacts } from './offerContent';

const sampleFacts: ProductFacts = {
  title: 'Słuchawki bezprzewodowe X100',
  brand: 'Acme',
  bullets: ['Bluetooth 5.3', 'Czas pracy 30h'],
  specs: [{ name: 'Kolor', value: 'czarny' }],
};

const sampleOffer: OfferContent = {
  title: 'SŁUCHAWKI BEZPRZEWODOWE BLUETOOTH 30H CZARNE',
  benefits: [
    { heading: '🎧 DŁUGI CZAS PRACY', body: 'Zdanie 1. Zdanie 2. Zdanie 3.' },
    { heading: '🔋 SZYBKIE ŁADOWANIE', body: 'Zdanie 1. Zdanie 2. Zdanie 3.' },
    { heading: '🎵 CZYSTY DŹWIĘK', body: 'Zdanie 1. Zdanie 2. Zdanie 3.' },
    { heading: '🪶 LEKKA KONSTRUKCJA', body: 'Zdanie 1. Zdanie 2. Zdanie 3.' },
  ],
  specification: [{ name: 'Kolor', value: 'czarny' }],
  faq: [],
};

const sampleCategory = { id: '12345', name: 'Słuchawki', path: 'Elektronika > Audio > Słuchawki' };

describe('autoAiClient', () => {
  beforeEach(() => {
    apiMock.mockReset();
    helperGenerateMock.mockReset();
  });

  describe('1. runtime.aiEnabled === true (Claude mode)', () => {
    const runtime: AiRuntime = { aiEnabled: true, chatgpt: 'ready', helperReady: true };

    it('autoSelectCategory calls server in claude mode without helperGenerate', async () => {
      apiMock.mockResolvedValueOnce({ suggestions: [{ ...sampleCategory, reason: 'Najlepsza' }], ai: true });

      const cat = await autoSelectCategory({
        accountId: 'acc-1',
        title: sampleFacts.title!,
        facts: sampleFacts,
        draftId: 'draft-1',
        runtime,
      });

      expect(cat).toEqual(sampleCategory);
      expect(helperGenerateMock).not.toHaveBeenCalled();
      expect(apiMock).toHaveBeenCalledTimes(1);
      expect(apiMock).toHaveBeenCalledWith(
        '/api/ai/suggest-categories',
        expect.objectContaining({
          json: expect.objectContaining({
            account: 'acc-1',
            title: sampleFacts.title,
            draftId: 'draft-1',
            useAi: true,
            mode: 'claude',
          }),
        }),
      );
    });

    it('autoGenerateOffer calls server in generate mode without helperGenerate', async () => {
      apiMock.mockResolvedValueOnce({ status: 'ok', content: sampleOffer, cached: false });

      const res = await autoGenerateOffer({ facts: sampleFacts, draftId: 'draft-1', runtime, force: true });

      expect(res).toEqual({ status: 'ok', content: sampleOffer, cached: false });
      expect(helperGenerateMock).not.toHaveBeenCalled();
      expect(apiMock).toHaveBeenCalledWith(
        '/api/ai/generate-offer',
        expect.objectContaining({
          json: expect.objectContaining({ mode: 'generate', facts: sampleFacts, draftId: 'draft-1', force: true }),
        }),
      );
    });

    it('autoSuggestParameters calls server in claude mode without helperGenerate', async () => {
      apiMock.mockResolvedValueOnce({
        suggestions: [{ id: '11323', valuesIds: ['11323_1'], origin: 'template' }],
        rejected: [],
      });

      const res = await autoSuggestParameters({
        accountId: 'acc-1',
        categoryId: '12345',
        facts: sampleFacts,
        filledIds: ['225693'],
        draftId: 'draft-1',
        runtime,
      });

      expect(res.suggestions).toHaveLength(1);
      expect(res.rejected).toEqual([]);
      expect(helperGenerateMock).not.toHaveBeenCalled();
      expect(apiMock).toHaveBeenCalledWith(
        '/api/ai/suggest-parameters',
        expect.objectContaining({
          json: expect.objectContaining({
            account: 'acc-1',
            categoryId: '12345',
            filledIds: ['225693'],
            draftId: 'draft-1',
            mode: 'claude',
            brand: 'Acme',
            specs: sampleFacts.specs,
          }),
        }),
      );
    });
  });

  describe('2. aiEnabled === false && chatgpt === ready (ChatGPT server mode)', () => {
    const runtime: AiRuntime = { aiEnabled: false, chatgpt: 'ready', helperReady: true };

    it('routes autoSelectCategory, autoGenerateOffer, and autoSuggestParameters with mode: chatgpt', async () => {
      apiMock
        .mockResolvedValueOnce({ suggestions: [{ ...sampleCategory, reason: 'Pasuje' }], ai: true })
        .mockResolvedValueOnce({ status: 'ok', content: sampleOffer, cached: true })
        .mockResolvedValueOnce({ suggestions: [{ id: '10', values: ['czarny'], origin: 'ai' }], rejected: [] });

      const cat = await autoSelectCategory({ accountId: 'acc-1', title: sampleFacts.title!, facts: sampleFacts, runtime });
      const offer = await autoGenerateOffer({ facts: sampleFacts, runtime });
      const params = await autoSuggestParameters({ accountId: 'acc-1', categoryId: '12345', facts: sampleFacts, runtime });

      expect(cat).toEqual(sampleCategory);
      expect(offer).toEqual({ status: 'ok', content: sampleOffer, cached: true });
      expect(params.suggestions).toHaveLength(1);
      expect(helperGenerateMock).not.toHaveBeenCalled();

      expect(apiMock).toHaveBeenNthCalledWith(
        1,
        '/api/ai/suggest-categories',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'chatgpt', useAi: true }) }),
      );
      expect(apiMock).toHaveBeenNthCalledWith(
        2,
        '/api/ai/generate-offer',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'chatgpt' }) }),
      );
      expect(apiMock).toHaveBeenNthCalledWith(
        3,
        '/api/ai/suggest-parameters',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'chatgpt' }) }),
      );
    });
  });

  describe('3. aiEnabled === false && chatgpt !== ready && helperReady === true (local helper 2-step)', () => {
    const runtime: AiRuntime = { aiEnabled: false, chatgpt: 'disconnected', helperReady: true };

    it('runs local_prepare -> helperGenerate -> local_result for autoSelectCategory', async () => {
      const prepared = { status: 'prepared', instructions: 'sys', input: 'usr', schema: { type: 'object' } };
      const localOut = { text: '{"ranking":[]}', model: 'gpt-6.2-sol', usage: { input_tokens: 10, output_tokens: 5 } };
      apiMock
        .mockResolvedValueOnce(prepared)
        .mockResolvedValueOnce({ suggestions: [{ ...sampleCategory, reason: 'OK' }], ai: true });
      helperGenerateMock.mockResolvedValueOnce(localOut);

      const cat = await autoSelectCategory({ accountId: 'acc-1', title: sampleFacts.title!, facts: sampleFacts, runtime });

      expect(cat).toEqual(sampleCategory);
      expect(helperGenerateMock).toHaveBeenCalledWith({
        instructions: 'sys',
        input: 'usr',
        schema: { type: 'object' },
      });
      expect(apiMock).toHaveBeenNthCalledWith(
        1,
        '/api/ai/suggest-categories',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'local_prepare', useAi: true }) }),
      );
      expect(apiMock).toHaveBeenNthCalledWith(
        2,
        '/api/ai/suggest-categories',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'local_result', local: localOut }) }),
      );
    });

    it('runs local_prepare -> helperGenerate -> local_result for autoGenerateOffer', async () => {
      const prepared = { status: 'prepared', instructions: 'sys-offer', input: 'usr-offer', schema: { type: 'object' } };
      const localOut = { text: '{}', model: 'gpt-6.2-sol', usage: { input_tokens: 100, output_tokens: 50 } };
      apiMock
        .mockResolvedValueOnce(prepared)
        .mockResolvedValueOnce({ status: 'ok', content: sampleOffer, cached: false });
      helperGenerateMock.mockResolvedValueOnce(localOut);

      const res = await autoGenerateOffer({ facts: sampleFacts, draftId: 'd-1', runtime });

      expect(res).toEqual({ status: 'ok', content: sampleOffer, cached: false });
      expect(helperGenerateMock).toHaveBeenCalledWith({
        instructions: 'sys-offer',
        input: 'usr-offer',
        schema: { type: 'object' },
      });
      expect(apiMock).toHaveBeenNthCalledWith(
        1,
        '/api/ai/generate-offer',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'local_prepare', facts: sampleFacts, draftId: 'd-1' }) }),
      );
      expect(apiMock).toHaveBeenNthCalledWith(
        2,
        '/api/ai/generate-offer',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'local_result', local: localOut }) }),
      );
    });

    it('short-circuits autoGenerateOffer when local_prepare returns status: cached without calling helperGenerate', async () => {
      apiMock.mockResolvedValueOnce({ status: 'cached', result: { status: 'ok', content: sampleOffer, cached: true } });

      const res = await autoGenerateOffer({ facts: sampleFacts, runtime });

      expect(res).toEqual({ status: 'ok', content: sampleOffer, cached: true });
      expect(helperGenerateMock).not.toHaveBeenCalled();
      expect(apiMock).toHaveBeenCalledTimes(1);
    });

    it('short-circuits autoGenerateOffer when local_prepare returns cached ok payload directly', async () => {
      apiMock.mockResolvedValueOnce({ status: 'ok', content: sampleOffer, cached: true });

      const res = await autoGenerateOffer({ facts: sampleFacts, runtime });

      expect(res).toEqual({ status: 'ok', content: sampleOffer, cached: true });
      expect(helperGenerateMock).not.toHaveBeenCalled();
      expect(apiMock).toHaveBeenCalledTimes(1);
    });

    it('runs local_prepare -> helperGenerate -> local_result for autoSuggestParameters', async () => {
      const prepared = { status: 'prepared', instructions: 'sys-p', input: 'usr-p', schema: { type: 'object' } };
      const localOut = { text: '{"suggestions":[]}', model: 'gpt-6.2-sol', usage: null };
      apiMock
        .mockResolvedValueOnce(prepared)
        .mockResolvedValueOnce({ suggestions: [{ id: '1', values: ['czarny'], origin: 'ai' }], rejected: [{ name: 'Waga', error: 'Brak' }] });
      helperGenerateMock.mockResolvedValueOnce(localOut);

      const res = await autoSuggestParameters({ accountId: 'acc-1', categoryId: '12345', facts: sampleFacts, runtime });

      expect(res.suggestions).toHaveLength(1);
      expect(res.rejected).toEqual([{ name: 'Waga', error: 'Brak' }]);
      expect(helperGenerateMock).toHaveBeenCalledWith({
        instructions: 'sys-p',
        input: 'usr-p',
        schema: { type: 'object' },
      });
      expect(apiMock).toHaveBeenNthCalledWith(
        1,
        '/api/ai/suggest-parameters',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'local_prepare' }) }),
      );
      expect(apiMock).toHaveBeenNthCalledWith(
        2,
        '/api/ai/suggest-parameters',
        expect.objectContaining({ json: expect.objectContaining({ mode: 'local_result', local: localOut }) }),
      );
    });
  });

  describe('4. no AI engine ready', () => {
    const runtime: AiRuntime = { aiEnabled: false, chatgpt: 'unconfigured', helperReady: false };

    it('autoSelectCategory returns Allegro first leaf category via useAi: false', async () => {
      apiMock.mockResolvedValueOnce({ suggestions: [{ ...sampleCategory, reason: null }], ai: false });

      const cat = await autoSelectCategory({ accountId: 'acc-1', title: sampleFacts.title!, facts: sampleFacts, runtime });

      expect(cat).toEqual(sampleCategory);
      expect(helperGenerateMock).not.toHaveBeenCalled();
      expect(apiMock).toHaveBeenCalledWith(
        '/api/ai/suggest-categories',
        expect.objectContaining({ json: expect.objectContaining({ useAi: false }) }),
      );
    });

    it('autoGenerateOffer throws a Polish configuration error mentioning ChatGPT helper and ANTHROPIC_API_KEY', async () => {
      await expect(autoGenerateOffer({ facts: sampleFacts, runtime })).rejects.toThrow(/ChatGPT.*ANTHROPIC_API_KEY|ANTHROPIC_API_KEY.*ChatGPT/i);
      expect(apiMock).not.toHaveBeenCalled();
      expect(helperGenerateMock).not.toHaveBeenCalled();
    });
  });
});
