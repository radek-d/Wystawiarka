// Kategorie Allegro dla wybranego konta: ?id= (szczegóły i ścieżka, z parametrami gdy parameters=1),
// ?parent= (drzewo; bez parent — kategorie główne), ?q= (pasujące kategorie).
import type { NextRequest } from 'next/server';
import { category, categoryChildren, categoryParameters, matchingCategories } from '@/lib/allegroClient';
import { errorResponse, HttpError, requireSession } from '@/lib/supabase';

export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams;
    const account = q.get('account');
    if (!account) throw new HttpError(400, 'Brak konta Allegro');
    await requireSession({ accountId: account });
    const id = q.get('id')?.trim();
    if (id) {
      if (!/^\d{1,12}$/.test(id)) throw new HttpError(400, 'Numer kategorii składa się z cyfr');
      const info = await category(account, id);
      const parameters = q.get('parameters') === '1' && info.leaf ? await categoryParameters(account, id) : undefined;
      return Response.json({ category: info, parameters });
    }
    const text = q.get('q')?.trim().slice(0, 200);
    if (text) return Response.json({ categories: await matchingCategories(account, text) });
    const parent = q.get('parent')?.trim() || undefined;
    if (parent && !/^\d{1,12}$/.test(parent)) throw new HttpError(400, 'Numer kategorii nadrzędnej składa się z cyfr');
    return Response.json({ categories: await categoryChildren(account, parent) });
  } catch (e) {
    return errorResponse(e);
  }
}
