// Generuj z Claude/Gemini (mode=generate|gemini), z planu ChatGPT użytkownika (mode=chatgpt) albo przygotuj prompt do ręcznego wklejenia w Claude Chat (mode=prompt).
import { z } from 'zod';
import { chatPrompt, generateOffer } from '@/lib/aiOfferGenerator';
import { acceptLocal, generateOfferWithChatGPT, prepareLocal } from '@/lib/chatgptClient';
import { geminiEnabled, generateOfferWithGemini } from '@/lib/geminiClient';
import { factsTooShort, validateOfferContent } from '@/lib/offerContent';
import { errorResponse, HttpError, readJson, requireSession } from '@/lib/supabase';

export const maxDuration = 120;

const Facts = z.object({
  title: z.string().max(500).optional(),
  brand: z.string().max(200).nullish(),
  bullets: z.array(z.string().max(1000)).max(30).optional(),
  description: z.string().max(10000).optional(),
  specs: z.array(z.object({ name: z.string().max(500), value: z.string().max(5000) })).max(80).optional(),
  notes: z.string().max(5000).optional(),
});
const Body = z.object({
  mode: z.enum(['generate', 'gemini', 'chatgpt', 'local_prepare', 'local_result', 'prompt']).default('generate'),
  facts: Facts,
  draftId: z.uuid().nullish(),
  force: z.boolean().optional(),
  // Wynik z lokalnego pomocnika ChatGPT (mode=local_result).
  local: z.object({
    text: z.string().max(60000),
    model: z.string().max(100).optional(),
    usage: z.object({ input_tokens: z.number().int().nonnegative().optional(), output_tokens: z.number().int().nonnegative().optional() }).nullish(),
  }).optional(),
});

export async function POST(req: Request) {
  try {
    const s = await requireSession();
    const { mode, facts, draftId, force, local } = await readJson(req, Body);
    if (mode === 'prompt') return Response.json({ prompt: await chatPrompt(facts) });
    if (factsTooShort(facts)) {
      return Response.json({ status: 'insufficient_data', missing: 'Za mało danych o produkcie. Dodaj opis, cechy lub parametry z karty produktu.' });
    }
    if (mode === 'local_prepare') {
      const p = await prepareLocal(facts, s.userId, force);
      if (p.status === 'prepared') return Response.json(p);
      const c = p.result;
      return Response.json(c.status === 'ok' ? { ...c, issues: validateOfferContent(c.content, { brand: facts.brand }) } : c);
    }
    if (mode === 'local_result' && !local) throw new HttpError(400, 'Brak wyniku z pomocnika', 'BAD_REQUEST');
    const useGemini = mode === 'gemini' || (mode === 'generate' && !process.env.ANTHROPIC_API_KEY && geminiEnabled());
    const r = mode === 'local_result' ? await acceptLocal(facts, local!, draftId)
      : mode === 'chatgpt'
      ? await generateOfferWithChatGPT(facts, s.userId, { draftId, force })
      : useGemini
      ? await generateOfferWithGemini(facts, { draftId, force })
      : await generateOffer(facts, { draftId, force });
    if (r.status !== 'ok') return Response.json(r);
    return Response.json({ ...r, issues: validateOfferContent(r.content, { brand: facts.brand }) });
  } catch (e) {
    return errorResponse(e);
  }
}
