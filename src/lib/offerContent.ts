// Treść oferty: model danych, walidacja reguł z message.txt, parser 5 bloków `writing`
// (tryb ręczny przez Claude Chat) i budowa opisu w formacie sekcji Allegro.
import { z } from 'zod';

export const OfferContentSchema = z.object({
  title: z.string(),
  benefits: z.array(z.object({ heading: z.string(), body: z.string() })),
  specification: z.array(z.object({ name: z.string(), value: z.string() })),
  packageContents: z.array(z.string()).optional(),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })),
});
export type OfferContent = z.infer<typeof OfferContentSchema>;

export type Issue = { field: string; message: string };

// Granice słowa przez \p{L}/\p{N}, bo \b zna tylko ASCII i nie wykrywał NOWOŚĆ (Ś, Ć). SUPERMOCNA nie jest zakazane.
const FORBIDDEN_TITLE_WORDS = /(?<![\p{L}\p{N}])(ZESTAW\p{L}*|HIT|BESTSELLER|PROMOCJA|NOWOŚĆ|SUPER|MEGA|IDEALN\p{L}*)(?![\p{L}\p{N}])/u;
/** „KOMPLET” odmienia się jak „ZESTAW”, więc reszta tytułu („FIGUREK KOLEKCJONERSKICH”) zostaje poprawna. */
const SET_FORMS: Record<string, string> = {
  ZESTAW: 'KOMPLET', ZESTAWU: 'KOMPLETU', ZESTAWOWI: 'KOMPLETOWI', ZESTAWEM: 'KOMPLETEM', ZESTAWIE: 'KOMPLECIE',
  ZESTAWY: 'KOMPLETY', ZESTAWÓW: 'KOMPLETÓW', ZESTAWOM: 'KOMPLETOM', ZESTAWAMI: 'KOMPLETAMI', ZESTAWACH: 'KOMPLETACH',
};
export const hasForbiddenTitleWord = (title: string) => FORBIDDEN_TITLE_WORDS.test(title.toLocaleUpperCase('pl'));

/** Tytuł bez zakazanych słów: ZESTAW zamienia na KOMPLET, pozostałe usuwa. Tytuł bez takich słów wraca bez zmian. */
export function withoutForbiddenWords(title: string): string {
  if (!hasForbiddenTitleWord(title)) return title;
  let hasSet = /KOMPLE[TC]/iu.test(title);
  let out = title.replace(new RegExp(FORBIDDEN_TITLE_WORDS.source, 'giu'), (w) => {
    const form = SET_FORMS[w.toLocaleUpperCase('pl')];
    if (!form || hasSet) return '';
    hasSet = true;
    return form;
  }).replace(/\s+/g, ' ').trim();
  // KOMPLET jest o literę dłuższy: przy pełnym limicie odpada ostatnie słowo, razem z wiszącym przyimkiem lub liczbą.
  if ([...title.trim()].length <= 75) while ([...out].length > 75) out = out.replace(/\s+\S+$/u, '').replace(/(?:\s+(?:DLA|DO|NA|OD|POD|PRZY|BEZ|I|W|Z|ZE|\d+))+$/iu, '');
  return out;
}
const EMOJI = /\p{Extended_Pictographic}/gu;
const sentences = (t: string) => t.split(/[.!?…]+(?:\s|$)/u).map((s) => s.trim()).filter((s) => s.length > 1);

/** Sprawdza reguły z promptu ofert. Zwraca listę problemów (pusta = zgodna). */
export function validateOfferContent(c: OfferContent, opts: { brand?: string | null } = {}): Issue[] {
  const issues: Issue[] = [];
  const title = c.title.trim();
  if (!title) issues.push({ field: 'title', message: 'Tytuł jest pusty' });
  if ([...title].length > 75) issues.push({ field: 'title', message: `Tytuł ma ${[...title].length} znaków (maks. 75)` });
  if (title !== title.toLocaleUpperCase('pl')) issues.push({ field: 'title', message: 'Tytuł musi być wielkimi literami' });
  if (hasForbiddenTitleWord(title)) issues.push({ field: 'title', message: 'Tytuł zawiera zakazane słowo (np. ZESTAW, HIT, SUPER)' });
  if (/\b(19|20)\d{2}\b/.test(title)) issues.push({ field: 'title', message: 'Tytuł nie może zawierać roku' });
  const words = title.toLocaleUpperCase('pl').split(/\s+/).filter((w) => w.length > 2);
  if (new Set(words).size !== words.length) issues.push({ field: 'title', message: 'Tytuł powtarza słowa' });

  if (c.benefits.length !== 4) issues.push({ field: 'benefits', message: `Wymagane 4 sekcje korzyści (jest ${c.benefits.length})` });
  c.benefits.forEach((b, i) => {
    const f = `benefits.${i}`;
    const emojis = b.heading.match(EMOJI) ?? [];
    if (emojis.length !== 1) issues.push({ field: f, message: `Nagłówek sekcji ${i + 1} musi mieć dokładnie jedno emoji` });
    const letters = b.heading.replace(EMOJI, '');
    if (letters !== letters.toLocaleUpperCase('pl')) issues.push({ field: f, message: `Nagłówek sekcji ${i + 1} musi być wielkimi literami` });
    if (sentences(b.body).length < 3) issues.push({ field: f, message: `Sekcja ${i + 1} musi mieć co najmniej 3 zdania` });
  });
  if (c.specification.length === 0) issues.push({ field: 'specification', message: 'Specyfikacja jest pusta' });
  if (c.faq.length > 3) issues.push({ field: 'faq', message: 'FAQ może mieć maksymalnie 3 pytania' });

  const all = [title, ...c.benefits.flatMap((b) => [b.heading, b.body]), ...c.specification.flatMap((s) => [s.name, s.value]),
    ...(c.packageContents ?? []), ...c.faq.flatMap((f) => [f.question, f.answer])].join('\n');
  if (/amazon/i.test(all)) issues.push({ field: 'content', message: 'Treść wspomina Amazon' });
  if (/https?:\/\/|(?<!\p{L})www\.[a-z0-9-]+\.[a-z]{2,}/iu.test(all)) {
    issues.push({ field: 'content', message: 'Treść zawiera adres strony internetowej' });
  }
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(all)) {
    issues.push({ field: 'content', message: 'Treść zawiera adres e-mail' });
  }
  // Marka (np. Barbie) może być w opisie, ale nie w tytule (decyzja Tomka z 17.12.2026).
  if (opts.brand && opts.brand.trim().length > 1 && title.toLowerCase().includes(opts.brand.trim().toLowerCase())) {
    issues.push({ field: 'title', message: `Tytuł zawiera markę „${opts.brand}” (w opisie może zostać)` });
  }
  return issues;
}

// ---------- Tryb ręczny: 5 bloków writing z Claude Chat ----------

export type ParseResult = { ok: true; content: OfferContent } | { ok: false; error: string };

const stripBold = (s: string) => s.replace(/\*\*/g, '').trim();

function parseSections(block: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string }[] = [];
  for (const line of block.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const h = t.match(/^(?:#+\s*)?\*\*(.+?)\*\*$/);
    if (h) out.push({ heading: h[1].trim(), body: '' });
    else if (out.length) out[out.length - 1].body = `${out[out.length - 1].body} ${t}`.trim();
  }
  return out;
}

export function parseWritingBlocks(text: string): ParseResult {
  const blocks = [...text.matchAll(/:::writing\{id="(\d{5})"\}\s*\r?\n([\s\S]*?)\r?\n:::/g)];
  if (blocks.length !== 5) return { ok: false, error: `Oczekiwano 5 bloków writing, znaleziono ${blocks.length}` };
  if (new Set(blocks.map((b) => b[1])).size !== 5) return { ok: false, error: 'Bloki muszą mieć różne identyfikatory' };
  const [b1, b2, b3, b4, b5] = blocks.map((b) => b[2].trim());

  const title = withoutForbiddenWords(stripBold(b1.split(/\r?\n/)[0]));
  const benefits = [...parseSections(b2), ...parseSections(b3)];

  const specLines = b4.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!/SPECYFIKACJA TECHNICZNA/.test(specLines[0] ?? '')) return { ok: false, error: 'Blok 4 musi zaczynać się od „SPECYFIKACJA TECHNICZNA”' };
  const specification: OfferContent['specification'] = [];
  const packageContents: string[] = [];
  let inPackage = false;
  for (const l of specLines.slice(1)) {
    if (/^\*\*Zawartość opakowania:?\*\*:?$/i.test(l)) { inPackage = true; continue; }
    const item = l.replace(/^[-*•]\s+/, '');
    if (inPackage) { packageContents.push(stripBold(item)); continue; }
    const m = item.match(/^\*\*(.+?):?\*\*:?\s*(.*)$/);
    if (m) specification.push({ name: m[1].replace(/:$/, '').trim(), value: m[2].trim() });
  }

  const faq: OfferContent['faq'] = [];
  const faqLines = b5.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!/NAJCZĘŚCIEJ ZADAWANE PYTANIA/.test(faqLines[0] ?? '')) return { ok: false, error: 'Blok 5 musi zaczynać się od „NAJCZĘŚCIEJ ZADAWANE PYTANIA”' };
  for (const l of faqLines.slice(1)) {
    const q = l.match(/^\*\*\d+\.\s*(.+?)\*\*$/);
    if (q) faq.push({ question: q[1].trim(), answer: '' });
    else if (faq.length) faq[faq.length - 1].answer = `${faq[faq.length - 1].answer} ${l}`.trim();
  }
  return { ok: true, content: { title, benefits, specification, packageContents: packageContents.length ? packageContents : undefined, faq } };
}

// ---------- Fakty o produkcie i prompt ----------

export type ProductFacts = {
  title?: string;
  brand?: string | null;
  bullets?: string[];
  description?: string;
  specs?: { name: string; value: string }[];
  notes?: string; // dane dodane przez pracownika
};

// Liczby w tekście: „36”, „12,5”, „1.5” (nie część słowa ani dłuższej liczby).
const NUMBERS = /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)?(?![\p{N}]|[.,]\d)/gu;
const numbersIn = (s: string) => [...s.matchAll(NUMBERS)].map((m) => Number(m[0].replace(',', '.')));
// Ta sama wartość w innej jednostce: lata↔miesiące, cm↔mm, m↔cm, kg↔g, l↔ml.
const SCALES = [1, 12, 1 / 12, 10, 0.1, 100, 0.01, 1000, 0.001];

/**
 * Ostrzeżenia przeciw zmyślaniu: liczby w treści (wiek, wymiary, moc, liczba sztuk…), których nie ma w danych produktu,
 * także po przeliczeniu jednostek. Nie blokują publikacji, pracownik sprawdza je przed akceptacją.
 */
export function unverifiedNumbers(c: OfferContent, f: ProductFacts): Issue[] {
  const known = numbersIn(factsToText(f));
  const ok = (n: number) => SCALES.some((k) => known.some((x) => Math.abs(x - n * k) < 1e-6));
  const fields: [string, string][] = [
    ['title', c.title],
    ...c.benefits.map((b, i): [string, string] => [`benefits.${i}`, `${b.heading} ${b.body}`]),
    ...c.specification.map((s): [string, string] => ['specification', s.value]),
    ...(c.packageContents ?? []).map((p): [string, string] => ['content', p]),
    ...c.faq.map((q): [string, string] => ['faq', q.answer]),
  ];
  const out: Issue[] = [];
  for (const [field, text] of fields) {
    const bad = [...new Set(numbersIn(text).filter((n) => !ok(n)))];
    if (bad.length) out.push({ field, message: `Sprawdź: ${bad.join(', ')} — tej liczby nie ma w danych produktu (możliwe zmyślenie).` });
  }
  return out;
}

export function factsToText(f: ProductFacts): string {
  const parts = [
    f.title && `Nazwa z karty produktu: ${f.title}`,
    f.brand && `Marka (nie używać w tytule, w opisie wolno): ${f.brand}`,
    f.bullets?.length && `Cechy:\n${f.bullets.map((b) => `- ${b}`).join('\n')}`,
    f.description && `Opis:\n${f.description}`,
    f.specs?.length && `Parametry:\n${f.specs.map((s) => `- ${s.name}: ${s.value}`).join('\n')}`,
    f.notes && `Dane dodane przez pracownika:\n${f.notes}`,
  ].filter(Boolean);
  return parts.join('\n\n');
}

/** Minimalna ilość materiału do rzetelnej oferty (reszta zależy od oceny Claude). */
export function factsTooShort(f: ProductFacts) {
  return factsToText(f).replace(/\s+/g, ' ').length < 200;
}

/** Neutralizuje tagi XML o podanej nazwie w danych przekazywanych do promptu (ochrona przed prompt injection). */
export function escapeXmlTag(text: string, tag: string): string {
  return text.replace(new RegExp(`</?\\s*${tag}\\b[^>]*>`, 'gi'), `[${tag}]`);
}

// ---------- Opis w formacie Allegro (sekcje IMAGE + TEXT, jak opiswzor.png) ----------

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export type DescriptionSection = { items: ({ type: 'TEXT'; content: string } | { type: 'IMAGE'; url: string })[] };

/** Tytuł, potem 4 wiersze: korzyści 1–2 + zdjęcie 1, korzyści 3–4 + zdjęcie 2, specyfikacja + zdjęcie 3, FAQ + zdjęcie 4. */
export function buildDescriptionRows(c: OfferContent) {
  const benefit = (b: OfferContent['benefits'][number]) => `<p><b>${esc(b.heading)}</b></p><p>${esc(b.body)}</p>`;
  const spec = `<h2>SPECYFIKACJA TECHNICZNA</h2><ul>${c.specification.map((s) => `<li><b>${esc(s.name)}:</b> ${esc(s.value)}</li>`).join('')}</ul>` +
    (c.packageContents?.length ? `<p><b>Zawartość opakowania:</b></p><ul>${c.packageContents.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '');
  const faq = `<h2>NAJCZĘŚCIEJ ZADAWANE PYTANIA</h2>${c.faq.map((f, i) => `<p><b>${i + 1}. ${esc(f.question)}</b></p><p>${esc(f.answer)}</p>`).join('')}`;
  return [
    c.benefits.slice(0, 2).map(benefit).join(''),
    c.benefits.slice(2, 4).map(benefit).join(''),
    spec,
    c.faq.length ? faq : '',
  ];
}

export function buildAllegroDescription(c: OfferContent, imageUrls: (string | null)[]): { sections: DescriptionSection[] } {
  const rows = buildDescriptionRows(c);
  const sections: DescriptionSection[] = [{ items: [{ type: 'TEXT', content: `<h2>${esc(c.title)}</h2>` }] }];
  rows.forEach((html, i) => {
    if (!html) return;
    const url = imageUrls[i];
    sections.push({ items: url ? [{ type: 'IMAGE', url }, { type: 'TEXT', content: html }] : [{ type: 'TEXT', content: html }] });
  });
  return { sections };
}
