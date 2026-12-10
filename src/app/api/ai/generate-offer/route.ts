// Generuj z Claude (mode=generate) albo przygotuj prompt do ręcznego wklejenia w Claude Chat (mode=prompt).
import { z } from 'zod';
import { chatPrompt, generateOffer } from '@/lib/aiOfferGenerator';
import { factsTooShort, validateOfferContent } from '@/lib/offerContent';
import { errorResponse, readJson, requireSession } from '@/lib/supabase';

export const maxDuration = 120;

const Facts = z.object({
  title: z.string().max(500).optional(),
  brand: z.string().max(200).nullish(),
  bullets: z.array(z.string().max(1000)).max(30).optional(),
  description: z.string().max(10000).optional(),
  specs: z.array(z.object({ name: z.string().max(200), value: z.string().max(500) })).max(80).optional(),
  notes: z.string().max(5000).optional(),
});
const Body = z.object({
  mode: z.enum(['generate', 'prompt']).default('generate'),
  facts: Facts,
  draftId: z.uuid().nullish(),
  force: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    await requireSession();
    const { mode, facts, draftId, force } = await readJson(req, Body);
    if (mode === 'prompt') return Response.json({ prompt: await chatPrompt(facts) });
    if (factsTooShort(facts)) {
      return Response.json({ status: 'insufficient_data', missing: 'Za mało danych o produkcie. Dodaj opis, cechy lub parametry z karty produktu.' });
    }
    const r = await generateOffer(facts, { draftId, force });
    if (r.status !== 'ok') return Response.json(r);
    return Response.json({ ...r, issues: validateOfferContent(r.content, { brand: facts.brand }) });
  } catch (e) {
    return errorResponse(e);
  }
}
