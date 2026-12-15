// Kroki automatycznej kolejki szkiców przez zwykłe zapytania HTTP, nie akcje serwera:
// trwająca akcja serwera wstrzymuje w Next.js każdą nawigację, więc kolejka blokowałaby przełączanie stron.
import { z } from 'zod';
import { claimQueuedDraft, createQueuedDrafts, saveAmazonDelivery, updateAutoQueueStage } from '@/app/(app)/drafts/actions';
import { draftImages, saveDraft } from '@/app/(app)/lister/actions';
import { errorResponse, readJson, requireSession } from '@/lib/supabase';

export const maxDuration = 120;

const Body = z.object({ op: z.enum(['claim', 'stage', 'images', 'save', 'create', 'delivery']), input: z.unknown() });

/** Walidację danych i dostęp do konta sprawdzają same akcje (jak przy wywołaniu z formularza). */
export async function POST(req: Request) {
  try {
    await requireSession();
    const { op, input } = await readJson(req, Body);
    /* eslint-disable @typescript-eslint/no-explicit-any -- dane sprawdza schemat zod wewnątrz każdej akcji */
    const r = op === 'claim' ? await claimQueuedDraft(input as any)
      : op === 'stage' ? await updateAutoQueueStage(input as any)
      : op === 'images' ? await draftImages(String(input))
      : op === 'save' ? await saveDraft(input as any)
      : op === 'create' ? await createQueuedDrafts(input as any)
      : await saveAmazonDelivery(input as any);
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return Response.json(r ?? null);
  } catch (e) {
    return errorResponse(e);
  }
}
