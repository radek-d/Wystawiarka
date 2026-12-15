// Historia cen oferty z decyzji i operacji Allegro (czysta logika, testowana w priceHistory.test.ts).
export type PriceOperation = { id: string; kind: string; status: string; allegro_offer_id: string | null; created_at: string; scope: unknown };
export type PriceChange = { id: string; at: string; allegroOfferId: string; from: number; to: number; status: string };

type Scope = { new_price?: number; offers?: { allegro_offer_id: string; old_price: number }[]; before?: { price?: number }; after?: { price?: number } };

/** Zmiany ceny z okna akceptacji (change_price) i z edycji oferty (edit_offer); edycje bez zmiany ceny pomijamy. */
export function priceChanges(ops: PriceOperation[]): PriceChange[] {
  return ops.flatMap((o) => {
    const s = (o.scope ?? {}) as Scope;
    const from = o.kind === 'change_price' ? s.offers?.find((x) => x.allegro_offer_id === o.allegro_offer_id)?.old_price : s.before?.price;
    const to = o.kind === 'change_price' ? s.new_price : s.after?.price;
    if (!o.allegro_offer_id || from == null || to == null || Math.abs(from - to) < 0.005) return [];
    return [{ id: o.id, at: o.created_at, allegroOfferId: o.allegro_offer_id, from, to, status: o.status }];
  });
}
