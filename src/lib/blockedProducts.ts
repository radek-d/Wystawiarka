// Czego nie wystawiamy: LEGO, kosmetyki i jedzenie (decyzja Tomka z 15.12.2026). Agent odrzuca takie produkty.
// Wtyczka nie podaje kategorii Amazon, więc decydują marka, tytuł i dane z karty.
export type BlockedReason = 'LEGO' | 'kosmetyki' | 'jedzenie';

const norm = (s: string) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const words = (list: string) => new RegExp(`\\b(?:${list})\\b`);

/** Nazwa produktu to początek tytułu, najwyżej do pierwszego przyimka: „młynek do kawy”, „organizer na kosmetyki”
 *  i „blender grzewczy 1,2 l zupy kremy” nie są kawą ani kosmetykiem. */
const NAME_WORDS = 5;
const PREPOSITION = /\b(?:do|na|dla|pod|od|z|ze|w|we|bez|po|przeciw|for|with)\b/;

const COSMETIC_WORDS = words('kosmetyki?|kosmetykow|krem|kremy|balsam|balsamy|serum|szampon|szampony|mydlo|dezodorant|antyperspirant|perfumy|peeling(?! kawitacyjny)|tonik|puder|bronzer|rozswietlacz|eyeliner|mascara|szminka|szminki|szminek|pomadka|pomadki|pomadek|blyszczyk|blyszczyki|maseczka|maseczki|henna|shampoo');
const COSMETIC_PHRASES = words('woda (?:perfumowana|toaletowa|kolonska|micelarna)|eau de (?:parfum|toilette)|plyn (?:micelarny|do kapieli)|tusz do rzes|podklad do (?:twarzy|makijazu)|paleta cieni|cienie do powiek|lakier (?:hybrydowy|do (?:paznokci|wlosow))|farba do wlosow|(?:maska|odzywka|olejek|pianka) do (?:wlosow|ciala|twarzy|brody)|maslo do ciala|sol do kapieli|zel (?:pod prysznic|do (?:mycia|wlosow|twarzy|ciala))|pasta do zebow|krem (?:na (?:dzien|noc)|do (?:twarzy|rak|ciala|stop|opalania))|spf ?\\d+');

const FOOD_WORDS = words('jedzenie|zywnosc|kawa|herbata|czekolada|czekoladki|cukierki|zelki|slodycze|ciastka|ciasteczka|baton|batony|batonow|przekaska|przekaski|chipsy|orzechy|makaron|ryz|maka|miod|przyprawa|przyprawy|sos|ketchup|oliwa|dzem|syrop|musli|granola|napoj|napoje|whey');
const FOOD_PHRASES = words('suplement diety|maslo orzechowe|odzywka bialkowa|bialko serwatkowe|platki (?:owsiane|sniadaniowe)|kapsulki z kawa|artykuly spozywcze|produkty spozywcze');
/** Zabawkowe jedzenie („drewniane owoce do zabawy”, „jedzenie do domku lalek”) i ozdoby to nie jedzenie. */
const TOY = /\b(?:zabawk\w*|zabawy|drewnian\w*|pluszow\w*|sztuczn\w*|lalek|ciastolin\w*|krojenia|bombk\w*)\b/;

/** Powód, dla którego produktu nie wystawiamy, albo null. Działa też dla samej frazy wyszukiwania. */
export function blockedReason(p: { title: string; brand?: string | null; specs?: { name: string; value: string }[] }): BlockedReason | null {
  const title = norm(p.title);
  // LEGO w dowolnym miejscu tytułu, także „kompatybilne z LEGO”.
  if (/\blego\b/.test(`${title} ${norm(p.brand ?? '')}`)) return 'LEGO';
  const name = title.split(PREPOSITION)[0].split(' ').slice(0, NAME_WORDS).join(' ');
  if (COSMETIC_PHRASES.test(title) || COSMETIC_WORDS.test(name)) return 'kosmetyki';
  if (TOY.test(title)) return null;
  if (FOOD_PHRASES.test(title) || FOOD_WORDS.test(name)) return 'jedzenie';
  const specs = (p.specs ?? []).map((s) => norm(s.name));
  return specs.some((s) => /^(?:smak|alergeny|informacje o alergenach|wartosc (?:energetyczna|odzywcza))$/.test(s)) ? 'jedzenie' : null;
}
