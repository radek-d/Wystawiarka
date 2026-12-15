import 'server-only';
// Wywołania Google Gemini API (po stronie serwera) przez @google/genai Interactions API:
// generowanie treści oferty, porządkowanie kategorii i podpowiedzi parametrów,
// z pamięcią podręczną identycznych zadań w ai_jobs i zapisem zużycia tokenów.
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  aiInputHash,
  cachedAiOutput,
  GeneratedOffer,
  offerPrompt,
  toGenerateResult,
  type AiKind,
  type GenerateResult,
} from '@/lib/aiOfferGenerator';
import { extractJson, jsonSchemaOf } from '@/lib/chatgptPlan';
import type { ProductFacts } from '@/lib/offerContent';
import { ConfigError, HttpError, supabaseServer } from '@/lib/supabase';

export type ServerAiProvider = 'claude' | 'gemini' | null;

export const geminiEnabled = () => !!process.env.GEMINI_API_KEY;

export const activeServerAiProvider = (): ServerAiProvider =>
  process.env.ANTHROPIC_API_KEY ? 'claude' : process.env.GEMINI_API_KEY ? 'gemini' : null;

export const geminiModels = () => ({
  main: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
  fast: process.env.GEMINI_FAST_MODEL || 'gemini-3.5-flash-lite',
});

let client: GoogleGenAI | null = null;
function gemini(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new ConfigError(
      'Generowanie z Gemini nie jest włączone. Użyj pomocnika ChatGPT albo poproś administratora o włączenie AI.',
    );
  }
  client ??= new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 120_000 },
  });
  return client;
}

/** Zamienia błędy SDK Gemini na komunikaty dla użytkownika (bez szczegółów technicznych). */
export function mapGeminiError(e: unknown): never {
  if (e instanceof HttpError || e instanceof ConfigError) throw e;
  const err = e as { status?: number; statusCode?: number; code?: string; message?: string } | null;
  const status = typeof err?.status === 'number'
    ? err.status
    : typeof err?.statusCode === 'number'
      ? err.statusCode
      : undefined;
  const msg = String(err?.message ?? '');

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED/i.test(msg)) {
    throw new HttpError(503, 'Klucz Gemini API jest nieprawidłowy lub nie ma wymaganych uprawnień.', 'AI_AUTH');
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg)) {
    throw new HttpError(429, 'Przekroczony limit Gemini API. Spróbuj ponownie za chwilę.', 'AI_RATE_LIMIT');
  }
  if (status === 503 || status === 504 || /UNAVAILABLE|OVERLOADED|DEADLINE_EXCEEDED|service_unavailable/i.test(msg)) {
    throw new HttpError(503, 'Gemini API jest chwilowo przeciążone. Spróbuj ponownie.', 'AI_OVERLOADED');
  }
  throw new HttpError(502, `Błąd Gemini API (${status ?? 'brak statusu'})`, 'AI_ERROR');
}

/** Model główny przeciążony, z wyczerpanym limitem albo zbyt wolny: przechodzimy na model zapasowy. */
function isTransientOverload(e: unknown): boolean {
  const err = e as { status?: number; statusCode?: number; message?: string; name?: string } | null;
  const status = typeof err?.status === 'number' ? err.status : err?.statusCode;
  if (/RequestTimeoutError|RequestAbortedError|ConnectionError/.test(String(err?.name))) return true;
  return status === 429 || status === 503 || status === 504
    || /UNAVAILABLE|OVERLOADED|service_unavailable|high demand|RESOURCE_EXHAUSTED|rate limit|timeout|timed out|abort/i.test(String(err?.message ?? ''));
}

/**
 * Model główny z zapasowym: jedna próba, najwyżej 60 s, bez ponowień SDK (domyślnie SDK ponawia 429/5xx
 * i czeka), żeby po błędzie lub braku odpowiedzi zdążyć z modelem zapasowym przed limitem funkcji Vercel.
 */
const PRIMARY_REQUEST = { timeout_ms: 60_000, retries: { strategy: 'none' as const } };

type RunGeminiOpts<T extends z.ZodType> = {
  kind: AiKind;
  model: string;
  fallbackModel?: string;
  system: string;
  user: string;
  schema: T;
  maxTokens: number;
  draftId?: string | null;
  force?: boolean;
};

/** Wykonuje zadanie Gemini z walidacją schematu JSON; identyczne wejście tego samego użytkownika zwraca zapisany wynik. */
export async function runGeminiJob<T extends z.ZodType>(
  o: RunGeminiOpts<T>,
): Promise<{ output: z.infer<T>; cached: boolean }> {
  const sb = await supabaseServer();
  const modelTag = `gemini/${o.model}`;
  const inputHash = aiInputHash(o.kind, modelTag, o.system, o.user);

  if (!o.force) {
    const userId = (await sb.auth.getClaims()).data?.claims?.sub;
    const hit = userId ? await cachedAiOutput(o.kind, inputHash, o.schema, userId) : null;
    if (hit !== null) return { output: hit, cached: true };
  }

  const log = (row: Record<string, unknown>) =>
    sb.from('ai_jobs').insert({ kind: o.kind, model: modelTag, input_hash: inputHash, draft_id: o.draftId ?? null, ...row });

  const schema = jsonSchemaOf(o.schema);
  let activeModel = o.model;
  let activeModelTag = modelTag;
  const callModel = (model: string, primary = false) => {
    const generationConfig: { max_output_tokens: number; thinking_level?: 'low' } = {
      max_output_tokens: Math.max(o.maxTokens, 4096),
    };
    if (model.startsWith('gemini-4')) {
      generationConfig.thinking_level = 'low';
    }
    return gemini().interactions.create({
      model,
      store: false,
      system_instruction: o.system,
      input: o.user,
      generation_config: generationConfig,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    }, primary ? PRIMARY_REQUEST : undefined);
  };

  let res;
  try {
    res = await callModel(activeModel, !!o.fallbackModel && o.fallbackModel !== activeModel);
  } catch (e) {
    if (o.fallbackModel && o.fallbackModel !== activeModel && isTransientOverload(e)) {
      activeModel = o.fallbackModel;
      activeModelTag = `gemini/${activeModel}`;
      try {
        res = await callModel(activeModel);
      } catch (e2) {
        await sb.from('ai_jobs').insert({
          kind: o.kind, model: activeModelTag, input_hash: inputHash, draft_id: o.draftId ?? null,
          error: e2 instanceof Error ? e2.message.slice(0, 300) : 'error',
        });
        mapGeminiError(e2);
      }
    } else {
      await log({ error: e instanceof Error ? e.message.slice(0, 300) : 'error' });
      mapGeminiError(e);
    }
  }

  const usage = {
    input_tokens: res.usage?.total_input_tokens ?? null,
    output_tokens: res.usage?.total_output_tokens ?? null,
  };

  if (res.status === 'failed' || res.status === 'cancelled') {
    await log({ ...usage, error: `status:${res.status}` });
    throw new HttpError(502, 'Gemini przerwało generowanie. Spróbuj ponownie.', 'AI_ERROR');
  }

  const rawText = res.output_text ?? '';
  const parsedJson = extractJson(rawText);
  const checked = o.schema.safeParse(parsedJson);
  if (res.status === 'incomplete' || !checked.success) {
    await log({ ...usage, error: `schema:${res.status ?? 'invalid'}` });
    throw new HttpError(502, 'Odpowiedź Gemini nie pasuje do schematu. Spróbuj ponownie.', 'AI_SCHEMA');
  }

  await sb.from('ai_jobs').insert({
    kind: o.kind, model: activeModelTag, input_hash: inputHash, draft_id: o.draftId ?? null,
    ...usage, output: checked.data,
  });
  return { output: checked.data, cached: false };
}

export async function generateOfferWithGemini(
  facts: ProductFacts,
  opts: { draftId?: string | null; force?: boolean } = {},
): Promise<GenerateResult> {
  const { system, user } = await offerPrompt(facts);
  const { output, cached } = await runGeminiJob({
    kind: 'generate_offer',
    model: geminiModels().main,
    fallbackModel: geminiModels().fast,
    system,
    user,
    schema: GeneratedOffer,
    maxTokens: 8192,
    ...opts,
  });
  return toGenerateResult(output, cached);
}
