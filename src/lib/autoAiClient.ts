// Automatyczny klient AI (po stronie przeglądarki): wybiera dostępny silnik
// w kolejności Claude API → ChatGPT OAuth (serwer) → lokalny pomocnik ChatGPT (2 kroki).
import { helperGenerate } from '../components/chatgptHelper';
import type { ParamValue } from './allegroParams';
import { api, ApiError } from './clientApi';
import { factsToText, type OfferContent, type ProductFacts } from './offerContent';

export type AiRuntime = {
  aiEnabled: boolean;
  chatgpt: 'unconfigured' | 'disconnected' | 'ready';
  helperReady: boolean;
};

type Engine = 'claude' | 'chatgpt' | 'helper' | 'none';

function pickEngine(runtime: AiRuntime): Engine {
  if (runtime.aiEnabled) return 'claude';
  if (runtime.chatgpt === 'ready') return 'chatgpt';
  if (runtime.helperReady) return 'helper';
  return 'none';
}

const NO_AI_MESSAGE =
  'Brak skonfigurowanego silnika AI. Połącz pomocnika ChatGPT albo skonfiguruj klucz ANTHROPIC_API_KEY.';

type LocalPrepared = {
  status: 'prepared';
  instructions: string;
  input: string;
  schema: Record<string, unknown>;
};

type CategorySuggestion = { id: string; name: string; path: string; reason?: string | null };
type CategoryResponse = { suggestions: CategorySuggestion[]; ai?: boolean; cached?: boolean };

function firstCategory(res: CategoryResponse): { id: string; name: string; path: string } {
  const first = res.suggestions?.[0];
  if (!first) throw new ApiError('Allegro nie znalazło pasującej kategorii.', 'NO_MATCH', 404);
  return { id: first.id, name: first.name, path: first.path };
}

export async function autoSelectCategory(opts: {
  accountId: string;
  title: string;
  facts: ProductFacts;
  draftId?: string | null;
  runtime: AiRuntime;
}): Promise<{ id: string; name: string; path: string }> {
  const engine = pickEngine(opts.runtime);
  const base = {
    account: opts.accountId,
    title: opts.title,
    details: factsToText(opts.facts).slice(0, 4000),
    draftId: opts.draftId ?? undefined,
  };

  if (engine === 'none') {
    const res = await api<CategoryResponse>('/api/ai/suggest-categories', {
      json: { ...base, useAi: false },
    });
    return firstCategory(res);
  }

  if (engine === 'claude' || engine === 'chatgpt') {
    const res = await api<CategoryResponse>('/api/ai/suggest-categories', {
      json: { ...base, useAi: true, mode: engine },
    });
    return firstCategory(res);
  }

  const prep = await api<LocalPrepared | ({ status?: 'cached' } & CategoryResponse)>(
    '/api/ai/suggest-categories',
    { json: { ...base, useAi: true, mode: 'local_prepare' } },
  );
  if ('status' in prep && prep.status === 'prepared') {
    const local = await helperGenerate({
      instructions: prep.instructions,
      input: prep.input,
      schema: prep.schema,
    });
    const res = await api<CategoryResponse>('/api/ai/suggest-categories', {
      json: { ...base, useAi: true, mode: 'local_result', local },
    });
    return firstCategory(res);
  }
  return firstCategory(prep as CategoryResponse);
}

type OfferResult =
  | { status: 'ok'; content: OfferContent; cached?: boolean }
  | { status: 'insufficient_data'; missing: string };

type OfferPrepareResponse =
  | LocalPrepared
  | { status: 'cached'; result?: OfferResult; content?: OfferContent }
  | OfferResult;

function normalizeOfferResult(res: OfferResult): OfferResult {
  if (res.status === 'insufficient_data') {
    return { status: 'insufficient_data', missing: res.missing };
  }
  return { status: 'ok', content: res.content, ...(res.cached !== undefined ? { cached: res.cached } : {}) };
}

export async function autoGenerateOffer(opts: {
  facts: ProductFacts;
  draftId?: string | null;
  runtime: AiRuntime;
  force?: boolean;
}): Promise<OfferResult> {
  const engine = pickEngine(opts.runtime);
  if (engine === 'none') {
    throw new ApiError(NO_AI_MESSAGE, 'AI_NOT_CONFIGURED', 503);
  }

  const base = {
    facts: opts.facts,
    draftId: opts.draftId ?? undefined,
    force: opts.force,
  };

  if (engine === 'claude' || engine === 'chatgpt') {
    const res = await api<OfferResult>('/api/ai/generate-offer', {
      json: { ...base, mode: engine === 'claude' ? 'generate' : 'chatgpt' },
    });
    return normalizeOfferResult(res);
  }

  const prep = await api<OfferPrepareResponse>('/api/ai/generate-offer', {
    json: { ...base, mode: 'local_prepare' },
  });
  if (prep.status === 'cached') {
    if (prep.result) return normalizeOfferResult(prep.result);
    if (prep.content) return { status: 'ok', content: prep.content, cached: true };
  }
  if (prep.status === 'ok' || prep.status === 'insufficient_data') {
    return normalizeOfferResult(prep);
  }
  if (prep.status !== 'prepared') {
    throw new ApiError('Nieprawidłowa odpowiedź serwera AI.', 'AI_BAD_RESPONSE', 502);
  }
  const local = await helperGenerate({
    instructions: prep.instructions,
    input: prep.input,
    schema: prep.schema,
  });
  const res = await api<OfferResult>('/api/ai/generate-offer', {
    json: { ...base, mode: 'local_result', local },
  });
  return normalizeOfferResult(res);
}

type ParamsResponse = {
  suggestions: ParamValue[];
  rejected: { name: string; error: string }[];
};

export async function autoSuggestParameters(opts: {
  accountId: string;
  categoryId: string;
  facts: ProductFacts;
  filledIds?: string[];
  draftId?: string | null;
  runtime: AiRuntime;
}): Promise<ParamsResponse> {
  const engine = pickEngine(opts.runtime);
  if (engine === 'none') {
    return { suggestions: [], rejected: [] };
  }

  const base = {
    account: opts.accountId,
    categoryId: opts.categoryId,
    facts: factsToText(opts.facts).slice(0, 15000),
    brand: opts.facts.brand ?? null,
    specs: opts.facts.specs ?? [],
    filledIds: opts.filledIds ?? [],
    draftId: opts.draftId ?? undefined,
  };

  if (engine === 'claude' || engine === 'chatgpt') {
    const res = await api<ParamsResponse>('/api/ai/suggest-parameters', {
      json: { ...base, mode: engine },
    });
    return { suggestions: res.suggestions ?? [], rejected: res.rejected ?? [] };
  }

  const prep = await api<LocalPrepared | ({ status?: 'cached' } & ParamsResponse)>(
    '/api/ai/suggest-parameters',
    { json: { ...base, mode: 'local_prepare' } },
  );
  if ('status' in prep && prep.status === 'prepared') {
    const local = await helperGenerate({
      instructions: prep.instructions,
      input: prep.input,
      schema: prep.schema,
    });
    const res = await api<ParamsResponse>('/api/ai/suggest-parameters', {
      json: { ...base, mode: 'local_result', local },
    });
    return { suggestions: res.suggestions ?? [], rejected: res.rejected ?? [] };
  }
  const direct = prep as ParamsResponse;
  return { suggestions: direct.suggestions ?? [], rejected: direct.rejected ?? [] };
}
