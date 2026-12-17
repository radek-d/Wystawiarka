import { describe, expect, it } from 'vitest';
import { buildAllegroDescription, escapeXmlTag, parseWritingBlocks, validateOfferContent, withoutForbiddenWords, type OfferContent } from './offerContent';

const SAMPLE = `:::writing{id="11111"}
WYKRYWACZ METALU DLA DZIECI Z SONDĄ WODOODPORNĄ I DŹWIĘKOWĄ SYGNALIZACJĄ
:::

:::writing{id="22222"}
**🧲 POSZUKIWANIE MONET**
Wykrywacz reaguje na metalowe przedmioty ukryte w ziemi. Sygnał dźwiękowy informuje o znalezisku. Dziecko szybko uczy się obsługi.

**🌊 PRACA PRZY WODZIE**
Sonda jest wodoodporna. Można szukać przy brzegu. Zabawa trwa także na plaży.
:::

:::writing{id="33333"}
**📏 REGULOWANA DŁUGOŚĆ**
Drążek można wydłużyć. Urządzenie rośnie razem z dzieckiem. Wygodny uchwyt pewnie leży w dłoni.

**🔋 PROSTE ZASILANIE**
Wystarczą zwykłe baterie. Wymiana zajmuje chwilę. Urządzenie jest gotowe do pracy od razu.
:::

:::writing{id="44444"}
## **SPECYFIKACJA TECHNICZNA**
- **Wiek:** od 8 lat
- **Zasilanie:** 2 baterie AA

**Zawartość opakowania:**
- Wykrywacz
- Instrukcja
:::

:::writing{id="55555"}
## **NAJCZĘŚCIEJ ZADAWANE PYTANIA**
**1. Czy sonda jest wodoodporna?**

Tak, sonda jest wodoodporna.

**2. Jakie baterie są potrzebne?**

Dwie baterie AA.
:::`;

describe('parser 5 bloków writing', () => {
  it('poprawne bloki → struktura zgodna z regułami', () => {
    const r = parseWritingBlocks(SAMPLE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.content.benefits).toHaveLength(4);
    expect(r.content.specification).toEqual([{ name: 'Wiek', value: 'od 8 lat' }, { name: 'Zasilanie', value: '2 baterie AA' }]);
    expect(r.content.packageContents).toEqual(['Wykrywacz', 'Instrukcja']);
    expect(r.content.faq).toHaveLength(2);
    expect(r.content.faq[0].answer).toBe('Tak, sonda jest wodoodporna.');
    expect(validateOfferContent(r.content)).toEqual([]);
  });

  it('odrzuca 4 bloki', () => {
    const four = SAMPLE.slice(0, SAMPLE.lastIndexOf(':::writing'));
    expect(parseWritingBlocks(four)).toMatchObject({ ok: false });
  });

  it('wykrywa tytuł 76 znaków', () => {
    const r = parseWritingBlocks(SAMPLE.replace(/WYKRYWACZ[^\n]+/, 'A'.repeat(70) + ' BCDEF'));
    expect(r.ok).toBe(true);
    if (r.ok) expect(validateOfferContent(r.content).some((i) => i.field === 'title' && i.message.includes('76'))).toBe(true);
  });
});

describe('walidacja treści', () => {
  const base = (): OfferContent => {
    const r = parseWritingBlocks(SAMPLE);
    if (!r.ok) throw new Error();
    return r.content;
  };
  it('wymaga jednego emoji w nagłówku', () => {
    const c = base();
    c.benefits[0].heading = 'POSZUKIWANIE MONET';
    expect(validateOfferContent(c).map((i) => i.field)).toContain('benefits.0');
  });
  it('wymaga 3 zdań', () => {
    const c = base();
    c.benefits[1].body = 'Jedno zdanie. Drugie.';
    expect(validateOfferContent(c).map((i) => i.field)).toContain('benefits.1');
  });
  it('marka w opisie jest dozwolona, w tytule nie', () => {
    const c = base();
    c.faq[0].answer = 'Lalka pasuje do akcesoriów Barbie. Ubranka można wymieniać.';
    expect(validateOfferContent(c, { brand: 'Barbie' })).toEqual([]);
    c.title = 'LALKA BARBIE SYRENKA';
    expect(validateOfferContent(c, { brand: 'Barbie' })).toEqual([{ field: 'title', message: 'Tytuł zawiera markę „Barbie” (w opisie może zostać)' }]);
  });
  it('blokuje markę, Amazon, słowo ZESTAW i małe litery w tytule', () => {
    const c = base();
    c.title = 'Zestaw wykrywacz Acme';
    c.faq[0].answer = 'Kupione na Amazon, marka Acme.';
    const fields = validateOfferContent(c, { brand: 'Acme' }).map((i) => i.message);
    expect(fields.join('|')).toMatch(/wielkimi/);
    expect(fields.join('|')).toMatch(/zakazane/);
    expect(fields.join('|')).toMatch(/Amazon/);
    expect(fields.join('|')).toMatch(/Acme/);
  });
  it('wykrywa zakazane słowa z polskimi literami w granicach słowa', () => {
    const forbidden = (title: string) => validateOfferContent({ ...base(), title }).some((i) => /zakazane/.test(i.message));
    expect(forbidden('LAMPA NOWOŚĆ')).toBe(true);
    expect(forbidden('LAMPA ZESTAWÓW')).toBe(true);
    expect(forbidden('LATARKA SUPERMOCNA')).toBe(false);
  });
  it('wykrywa adresy URL i e-mail w korzyściach oraz FAQ', () => {
    const c1 = base();
    c1.benefits[0].body += ' Sprawdź na https://moj-sklep.pl już dziś.';
    expect(validateOfferContent(c1).some((i) => i.message.includes('strony internetowej'))).toBe(true);

    const c2 = base();
    c2.faq[0].answer = 'Więcej na www.example.com.';
    expect(validateOfferContent(c2).some((i) => i.message.includes('strony internetowej'))).toBe(true);

    const c3 = base();
    c3.faq[1].answer = 'Napisz do nas: kontakt@firma.pl.';
    expect(validateOfferContent(c3).some((i) => i.message.includes('e-mail'))).toBe(true);
  });
});

describe('withoutForbiddenWords', () => {
  it.each([
    ['ZESTAW FIGUREK KOLEKCJONERSKICH Z AKCESORIAMI DLA DZIECI WIELKOLOROWY', 'KOMPLET FIGUREK KOLEKCJONERSKICH Z AKCESORIAMI DLA DZIECI WIELKOLOROWY'],
    ['LAMPKA LED Z PILOTEM W ZESTAWIE', 'LAMPKA LED Z PILOTEM W KOMPLECIE'],
    ['SUPER LATARKA LED MEGA JASNA', 'LATARKA LED JASNA'],
    ['KOMPLET NOŻY ZESTAW 6 SZTUK', 'KOMPLET NOŻY 6 SZTUK'],
    ['LATARKA SUPERMOCNA', 'LATARKA SUPERMOCNA'],
  ])('%s', (from, to) => expect(withoutForbiddenWords(from)).toBe(to));

  it('mieści się w 75 znakach i nie kończy się przyimkiem ani samą liczbą', () => {
    const full = `ZESTAW ${'A'.repeat(57)} DLA DZIECI`;
    expect([...full]).toHaveLength(75);
    expect(withoutForbiddenWords(full)).toBe(`KOMPLET ${'A'.repeat(57)}`);
  });
});

describe('escapeXmlTag', () => {
  it('neutralizuje otwierające i zamykające tagi bez względu na wielkość liter', () => {
    expect(escapeXmlTag('tekst </dane_produktu> <dane_produktu>', 'dane_produktu'))
      .toBe('tekst [dane_produktu] [dane_produktu]');
    expect(escapeXmlTag('x <DANE_PRODUKTU id="1"> y </ dane_produktu>', 'dane_produktu'))
      .toBe('x [dane_produktu] y [dane_produktu]');
  });
});

describe('opis Allegro', () => {
  it('tytuł + 4 wiersze obraz/tekst, HTML escapowany', () => {
    const r = parseWritingBlocks(SAMPLE);
    if (!r.ok) throw new Error();
    r.content.faq[0].question = 'A <b>"x"</b> i \'y\'?';
    const d = buildAllegroDescription(r.content, ['u1', 'u2', 'u3', null]);
    expect(d.sections).toHaveLength(5);
    expect(d.sections[1].items[0]).toEqual({ type: 'IMAGE', url: 'u1' });
    expect(d.sections[4].items).toHaveLength(1);
    expect(JSON.stringify(d)).toContain('&lt;b&gt;&quot;x&quot;&lt;/b&gt; i &#39;y&#39;');
  });

  it('tytuł jako nagłówek 2, nagłówki korzyści tylko pogrubione', () => {
    const r = parseWritingBlocks(SAMPLE);
    if (!r.ok) throw new Error();
    const d = buildAllegroDescription(r.content, [null, null, null, null]);
    expect(d.sections[0].items[0]).toEqual({ type: 'TEXT', content: `<h2>${r.content.title}</h2>` });
    const benefits = (d.sections[1].items[0] as { content: string }).content;
    expect(benefits.startsWith(`<p><b>${r.content.benefits[0].heading}</b></p>`)).toBe(true);
    expect(benefits).not.toContain('<h');
  });
});

import { unverifiedNumbers } from './offerContent';
describe('unverifiedNumbers', () => {
  const base = { title: 'LALKA SYRENKA DLA DZIECI', benefits: [], specification: [], faq: [] };
  const facts = { specs: [{ name: 'Minimalny wiek (MIESIĄCE)', value: '36.0' }, { name: 'Wysokość', value: '30 cm' }], bullets: ['4 tryby światła'] };
  it('liczby z danych i ich przeliczenia przechodzą, zmyślone są zgłaszane', () => {
    expect(unverifiedNumbers({ ...base, faq: [{ question: 'Wiek?', answer: 'Od 3 lat (36 miesięcy), 300 mm wysokości, 4 tryby.' }] }, facts)).toEqual([]);
    const r = unverifiedNumbers({ ...base, faq: [{ question: 'Wiek?', answer: 'Od 5 lat, bateria 7 h.' }] }, facts);
    expect(r).toHaveLength(1);
    expect(r[0].message).toContain('5, 7');
  });
});
