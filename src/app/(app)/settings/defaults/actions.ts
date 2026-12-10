'use server';
// Ustawienia sprzedawcy dla konta: listy z Allegro (z przyczyną błędu przy polu) i zapis wartości domyślnych.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { allegro } from '@/lib/allegroClient';
import { ConfigError, HttpError, requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

export type DefaultKey = 'shipping_rates' | 'handling_time' | 'return_policy' | 'implied_warranty' | 'warranty' | 'responsible_person' | 'responsible_producer'
  | 'invoice' | 'tax_subject' | 'tax_rate_cz' | 'wholesale_price_list' | 'additional_services' | 'stock';
export type Option = { id: string; name: string };
export type OptionList = { key: DefaultKey; options: Option[]; error: string | null };

const HANDLING: Option[] = [
  { id: 'PT0S', name: 'Natychmiast' }, { id: 'PT24H', name: '24 godziny' }, { id: 'PT48H', name: '2 dni' },
  { id: 'PT72H', name: '3 dni' }, { id: 'PT96H', name: '4 dni' }, { id: 'PT120H', name: '5 dni' }, { id: 'PT168H', name: '7 dni' },
];

// Listy stałe (wartości słownikowe Allegro), bez zapytania do API.
const STATIC: OptionList[] = [
  { key: 'invoice', error: null, options: [{ id: 'VAT', name: 'Faktura VAT' }, { id: 'VAT_MARGIN', name: 'Faktura VAT marża' }, { id: 'WITHOUT_VAT', name: 'Faktura bez VAT' }, { id: 'NO_INVOICE', name: 'Nie wystawiam faktury' }] },
  { key: 'tax_subject', error: null, options: [{ id: 'GOODS', name: 'Towar' }, { id: 'SERVICE', name: 'Usługa' }] },
  { key: 'tax_rate_cz', error: null, options: [{ id: '21.00', name: '21%' }, { id: '12.00', name: '12%' }, { id: '0.00', name: '0%' }] },
  { key: 'stock', error: null, options: ['1', '5', '10', '20', '50', '100', '200', '500'].map((n) => ({ id: n, name: `${n} szt.` })) },
];

type Src = { key: DefaultKey; path: string; field: string; sellerParam?: boolean; query?: Record<string, string> };
const SOURCES: Src[] = [
  { key: 'shipping_rates', path: '/sale/shipping-rates', field: 'shippingRates' },
  { key: 'return_policy', path: '/after-sales-service-conditions/return-policies', field: 'returnPolicies', sellerParam: true },
  { key: 'implied_warranty', path: '/after-sales-service-conditions/implied-warranties', field: 'impliedWarranties', sellerParam: true },
  { key: 'warranty', path: '/after-sales-service-conditions/warranties', field: 'warranties', sellerParam: true },
  { key: 'responsible_person', path: '/sale/responsible-persons', field: 'responsiblePersons' },
  { key: 'responsible_producer', path: '/sale/responsible-producers', field: 'responsibleProducers' },
  { key: 'wholesale_price_list', path: '/sale/loyalty/promotions', field: 'promotions', query: { promotionType: 'WHOLESALE_PRICE_LIST' } },
  { key: 'additional_services', path: '/sale/offer-additional-services/groups', field: 'additionalServicesGroups' },
];

const reason = (e: unknown) => {
  if (e instanceof HttpError || e instanceof ConfigError) {
    if ((e as HttpError).code === 'FORBIDDEN') return 'Brak uprawnienia aplikacji do tej listy';
    return e.message;
  }
  return 'Nie udało się pobrać listy z Allegro';
};

export async function loadSellerOptions(accountId: string): Promise<OptionList[]> {
  await requireSession({ accountId: z.uuid().parse(accountId) });
  let sellerId: string | null = null;
  try {
    const { data } = await supabaseAdmin().from('allegro_connections').select('seller_id').eq('allegro_account_id', accountId).maybeSingle();
    sellerId = data?.seller_id ?? null;
  } catch (e) {
    return [{ key: 'handling_time', options: HANDLING, error: null }, ...STATIC, ...SOURCES.map((s) => ({ key: s.key, options: [], error: reason(e) }))];
  }
  const lists = await Promise.all(SOURCES.map(async (s): Promise<OptionList> => {
    try {
      type Item = { id: string; name?: string; personalData?: { name?: string }; benefits?: { specification?: { name?: string } }[] };
      const { data } = await allegro<Record<string, Item[]>>(accountId, s.path,
        { query: { ...(s.sellerParam && sellerId ? { 'seller.id': sellerId } : {}), limit: '60', ...s.query } });
      const opts = (data[s.field] ?? []).map((o) => ({ id: o.id, name: o.name ?? o.personalData?.name ?? o.benefits?.[0]?.specification?.name ?? o.id }));
      return { key: s.key, options: opts, error: opts.length ? null : 'Lista na koncie Allegro jest pusta — dodaj wartość w panelu Allegro' };
    } catch (e) {
      return { key: s.key, options: [], error: reason(e) };
    }
  }));
  return [{ key: 'handling_time', options: HANDLING, error: null }, ...STATIC, ...lists];
}

const Values = z.array(z.object({
  key: z.enum(['shipping_rates', 'handling_time', 'return_policy', 'implied_warranty', 'warranty', 'responsible_person', 'responsible_producer',
    'invoice', 'tax_subject', 'tax_rate_cz', 'wholesale_price_list', 'additional_services', 'stock']),
  id: z.string().min(1).max(100), name: z.string().min(1).max(300),
})).max(20);

export async function saveSellerDefaults(accountId: string, raw: z.input<typeof Values>): Promise<{ ok: boolean; error?: string }> {
  try {
    const s = await requireSession({ accountId: z.uuid().parse(accountId), fullAccess: true });
    const values = Values.parse(raw);
    // Identyfikatory muszą pochodzić z list tego konta (ochrona przed wartościami z drugiego konta).
    const lists = await loadSellerOptions(accountId);
    for (const v of values) {
      const list = lists.find((l) => l.key === v.key);
      if (!list?.options.some((o) => o.id === v.id)) return { ok: false, error: `Wartość „${v.name}” nie należy do list konta` };
    }
    const sb = await supabaseServer();
    const { error } = await sb.from('seller_defaults').upsert(values.map((v) => ({
      allegro_account_id: accountId, key: v.key, value_id: v.id, value_name: v.name, updated_by: s.userId, updated_at: new Date().toISOString(),
    })));
    if (error) return { ok: false, error: 'Nie udało się zapisać ustawień' };
    revalidatePath('/settings/defaults');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof HttpError ? e.message : 'Nie udało się zapisać ustawień' };
  }
}
