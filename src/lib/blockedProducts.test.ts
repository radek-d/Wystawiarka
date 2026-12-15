import { describe, expect, it } from 'vitest';
import { blockedReason } from './blockedProducts';

const t = (title: string) => blockedReason({ title });

describe('blockedReason', () => {
  it.each([
    'LEGO Technic 42151 Bugatti', 'Pudełko na klocki LEGO', 'lego',
  ])('LEGO: %s', (x) => expect(t(x)).toBe('LEGO'));
  it('LEGO rozpoznane po marce', () => expect(blockedReason({ title: 'Klocki City 60312', brand: 'LEGO' })).toBe('LEGO'));

  it.each([
    'NIVEA Krem do twarzy nawilżający 50 ml', 'L’Oréal Paris Szampon do włosów farbowanych', 'Maybelline tusz do rzęs czarny', 'Hugo Boss woda toaletowa 100 ml',
    'Zestaw 12 szminek matowych', 'KALENDARZ ADWENTOWY KOSMETYCZNY 24 KOSMETYKI SPA KĄPIEL PIELĘGNACJA', 'Żel pod prysznic 400 ml', 'Emulsja ochronna SPF 50', 'kosmetyki',
  ])('kosmetyki: %s', (x) => expect(t(x)).toBe('kosmetyki'));

  it.each([
    'Lavazza Kawa ziarnista 1 kg', 'KALENDARZ ADWENTOWY 2026 HERBATA 24 SMAKI CZARNA ZIELONA ZIOŁOWA OWOCOWA', 'Haribo Żelki 1 kg', 'Miód lipowy 1,2 kg', 'Witamina D3 suplement diety 120 tabletek', 'Masło orzechowe 1 kg', 'jedzenie', 'słodycze',
  ])('jedzenie: %s', (x) => expect(t(x)).toBe('jedzenie'));
  it('jedzenie rozpoznane po danych z karty', () => expect(blockedReason({ title: 'Qualità Rossa 1 kg', specs: [{ name: 'Smak', value: 'Klasyczny' }] })).toBe('jedzenie'));

  it.each([
    'Młynek do kawy elektryczny', 'Organizer na kosmetyki obrotowy', 'Pojemniki na żywność szklane 5 szt.', 'Dozownik do mydła automatyczny', 'Lusterko kosmetyczne LED',
    'Zaparzacz do herbaty', 'Drewniane jedzenie do zabawy w kuchnię', 'Lampka biurkowa LED', 'Klocki magnetyczne 100 elementów', 'Tusz do drukarki', 'Podkład pod mysz', 'Termos obiadowy 1 l',
    'organizery na kosmetyki', 'Maska do spawania',
    // Tytuły z naszych ofert, w których słowo z listy nie jest nazwą produktu.
    'BLENDER GRZEWCZY ZUPOMAT 1,2L 1000W 5 PROGRAMÓW ZUPY KREMY SMOOTHIE', 'ŻAGIEL PRZECIWSŁONECZNY 3x4 m WODOODPORNY KREM', 'MASELNICZKA CERAMICZNA Z POKRYWKĄ KREMOWA',
    'WORKI CUKIERNICZE JEDNORAZOWE 100SZT + 6 DYSZ KONWERTER TORT CIASTKA', 'LALKA NIESPODZIANKA POP REVEAL AKCESORIA SŁODYCZE KOTEK ZMIANA KOLORU',
    'ZESTAW CIASTOLINA PUTTY DOUGH 56 ELEMENTÓW HAMBURGERY PIZZA MAKARON', 'MAKARON SENSORYCZNY ROZCIĄGLIWY 12 SZT KOLOROWE ZABAWKI ANTYSTRES 24 CM',
    'ŚNIADANIE ZABAWKOWE JEDZENIE KUCHNIA AKCESORIA 20 EL', 'DOZOWNIK MYDŁA AUTOMATYCZNY BEZDOTYKOWY 380 ML NA ŚCIANĘ USB', 'LEGOWISKO ORTOPEDYCZNE DLA PSA WODOODPORNE',
    'ROZPYLACZE PERFUM KIESZONKOWE 5 ML PODRÓŻNE Z OKIENKIEM 6 SZTUK', 'PEELING KAWITACYJNY ULTRADŹWIĘKOWY DO TWARZY 4 TRYBY', 'AKCESORIA JEDZENIE DO DOMKU LALEK 61 SZT MINI KUCHNIA',
    'JEDZENIE DO KROJENIA DLA DZIECI OWOCE WARZYWA PIZZA', 'CIASTOLINA ZESTAW MIKSER NAPOJE 5 KOLORÓW', 'BOMBKA ŚWIĄTECZNA MIKOŁAJ PIEKARZ CIASTECZKA',
    'ATOMIZER MINI DO PERFUM 5 ML', 'PĘDZLE ZESTAW 10 DO MAKIJAŻU TWARZY I OCZU + KOSMETYCZKA', 'MASKA DO NURKOWANIA PEŁNOTWARZOWA 180°', 'DZIADEK DO ORZECHÓW DREWNIANY 30 CM',
    'BUTELKI DOZUJĄCE DO SOSÓW 4 SZT. 500 ML KETCHUP MUSZTARDA OLIWA', 'LALKA MODOWA KAWAII LUCY 26 CM', 'GĄBKA DO MAKIJAŻU APLIKATOR PODKŁADU PUDRU I KREMU BB',
  ])('dozwolone: %s', (x) => expect(t(x)).toBeNull());
});
