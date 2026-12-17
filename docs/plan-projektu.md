# Wystawiarka: plan projektu do akceptacji

Wersja 1.2, 9 grudnia 2026, z decyzjami Tomka (folder roboczy na komputerze Tomka). Podstawa: `CLAUDE.md`, `message.txt`, `kalkulator 3(Arkusz2).csv`, `Załącznik nr 4 od 2026-10-30.pdf`, `opiswzor.png` i zdjęcie przykładowe. Ten dokument jest planem. Do czasu jego akceptacji nie powstaje kod ani repozytorium.

---

## 0. Stan wejściowy

| Element | Stan | Wpływ |
| --- | --- | --- |
| Folder roboczy | Tomek wskazał `C:\Users\tomas\Documents\Wystawiarka` na swoim komputerze (Monster). Kod powstaje tam, zamiast w nowym repozytorium w chmurze. Zawartość folderu sprawdzę po podłączeniu go do wątku. | E0 inicjuje projekt w tym folderze (git lokalnie). Folder jest połączony z repozytorium GitHub `radek-d/wystawiarka` (main). Budowanie i testy uruchamiam na komputerze Tomka przez Remote Control lub w chmurze na klonie repozytorium. |
| Źródła wtyczki `GaleriaAmazon-Chrome-2.8.3` | Są w folderze Tomka (manifest w wersji 2.8.4). Import danych działa w przeglądarce: worker otwiera kartę Amazon w tle, a `gallery.js` odczytuje tytuł, opis, parametry, ASIN i do 40 zdjęć. Most `mikiseller-bridge.js` przyjmuje żądania tylko z `http://127.0.0.1`, a edytor wysyła zdjęcia do panelu przez `postMessage`. Wtyczka nie odczytuje ceny. | Wtyczka jest podstawowym importem w pierwszym przepływie (E2, decyzja D7) po dodaniu domeny panelu, uwierzytelnienia `extension_intake` i odczytu ceny. |
| `81JfAS7hG4L._AC_SL1500_.png` | Ma rozszerzenie .png, ale to plik AVIF. | Import musi rozpoznawać format po zawartości i konwertować pliki do JPEG lub PNG przed wysyłką do Allegro (test T-IMG-03). |
| `kalkulator 3(Arkusz2).csv` | Formuła jest odtworzona i zgadza się z 3 przypadkami. Decyzje D1 i D2: liczymy jak arkusz, bez 0,88 przy stracie. | Silnik kalkulatora powstaje w E0. |
| Załącznik nr 4 | Ma 211 stron. Prowizje są w art. 8 (stawki według nazw grup kategorii, minimum 0,49 zł brutto, zaokrąglenie w górę do 0,01 zł, podstawą jest cena razem z dostawą). Opłaty Smart dla sprzedawcy są w art. 15 i wynoszą od 1,59 do 9,99 zł brutto za paczkę. | Decyzje D3 i D4. |
| `opiswzor.png` | Pod tytułem są 4 wiersze ze zdjęciem po lewej i tekstem po prawej: korzyści 1–2, korzyści 3–4, specyfikacja, FAQ. | Podgląd w `SectionEditor` i mapowanie na sekcje opisu Allegro (`description.sections[].items`: IMAGE i TEXT). |
| Allegro API | Istnieje `POST /pricing/offer-fee-preview`, który zwraca prowizję dla oferty ([zmiany w API](https://developer.allegro.pl/news/serwisy-zagraniczne-dodalismy-nowe-pole-w-post-pricing-offer-fee-preview-eK65bq6b8Ia)). Do rozliczeń służy [historia operacji billingowych](https://developer.allegro.pl/charges). | Proponuję API jako główne źródło prowizji, a tabelę z PDF jako kontrolę i rozwiązanie awaryjne (D4). |

---

## 1. Architektura w skrócie

- **Next.js App Router** (TypeScript, Tailwind, shadcn/ui, TanStack Table, Recharts) na **Vercel** z Node.js i Fluid Compute. Dokładną wersję Next.js ustalę przy E0 i sprawdzę w dokumentacji dołączonej do pakietu.
- **Supabase** (Postgres, Auth z zaproszeniami, prywatny Storage, Realtime). Migracje SQL będą w `supabase/migrations`. Lokalnie korzystam z `supabase start`, a w testach z osobnym projektem. Projekt Supabase można podpiąć do Vercel przez Marketplace, wtedy zmienne środowiskowe synchronizują się same.
- **Moduły serwerowe** w `src/lib`, każdy bez zależności od interfejsu:
  - `pricingCalculator.ts`: czysta funkcja z kalkulatorem, progami, szukaniem ceny z końcówką ,99 i wersją taryfy;
  - `allegroClient.ts`: OAuth dla dwóch aplikacji, odświeżanie tokenów, ponowienia, limity, klucz idempotencji;
  - `aiOfferGenerator.ts`: Claude przez `@anthropic-ai/sdk` ze structured outputs i walidacją zod, cache po hashu wejścia, zapis tokenów;
  - `approvals.ts`: **jedna reguła akceptacji** dla UI, wsadów, alertów i zadań w tle (propozycja, decyzja, ponowna walidacja, operacja Allegro, potwierdzenie);
  - `amazonSource.ts`: adapter źródła danych Amazon (D5).
- **Zadania w tle**: Vercel Schedules (`0 1,7,13,19 * * *`, strefa `Europe/Warsaw`) wywołują trasy `/api/cron/*` chronione `CRON_SECRET`. Partie są przetwarzane w porcjach z zapisem stanu każdej pozycji, więc ponowione uruchomienie tylko dokańcza pracę. Vercel Schedules jest w becie. Rezerwowo można użyć Cron Jobs w UTC ze sprawdzaniem godziny warszawskiej w kodzie.
- **Bezpieczeństwo**: tokeny OAuth są szyfrowane (Supabase Vault lub pgsodium) i czytane tylko przez serwer z rolą service. RLS działa na każdej tabeli, a logi nie zawierają sekretów ani danych klientów.

---

## 2. Schemat Supabase (projekt)

Każda tabela związana z kontem sprzedawcy ma `allegro_account_id`. Polityki RLS korzystają z funkcji `has_account_perm(account_id, perm)` (security definer). Tylko zadania serwerowe używają klucza service role.

| Obszar | Tabele | Najważniejsze pola i ograniczenia |
| --- | --- | --- |
| Użytkownicy i dostęp | `profiles`, `team_memberships` (rola: manager, admin, employee), `account_access` (user, konto, zakres uprawnień) | 5 kont przez zaproszenia. Rola i dostęp do konta to osobne rekordy. |
| Konta Allegro | `allegro_accounts` (Tomify, Movimento, numer aplikacji 1 lub 2), `allegro_connections` (zaszyfrowane tokeny, stan, wygaśnięcie), `oauth_states` | Stan OAuth wiąże konto z aplikacją i jest sprawdzany przy powrocie. |
| Ustawienia | `seller_defaults` (ID i nazwa: cennik, czas wysyłki, zwroty, GPSR), `category_templates` (konto i kategoria, unikalne), `pricing_settings`, `margin_thresholds`, `monthly_goals` | Kolejność wypełniania: wartość wpisana ręcznie, potem szablon, potem domyślne konta. |
| Produkty | `products` (zweryfikowany wariant: model, wariant, sztuki w opakowaniu), `product_versions`, `amazon_sources` (rynek, ASIN, znormalizowany URL, rola: główne, zapasowe lub zakończone; unikalność rynku i ASIN), `amazon_source_history` | Jedna wspólna karta dla obu kont. |
| Obserwacje Amazon | `price_observations` (źródło, zaplanowany termin, cena, waluta, kurs, dostępność, wynik próby; unikalność źródła i terminu) | Błąd pobrania jest rozróżniony od braku dostępności. |
| Prowizje | `commission_tariffs` (wersja, data obowiązywania), `commission_rules` (grupa, przedziały, stawki, kwoty stałe, limit, minimum), `category_commission_map` | Bez potwierdzonej reguły kalkulator zwraca „brak wyceny”. |
| Kalkulacje | `calculations` (wejście, wynik, wariant formuły, wersja taryfy, odniesienie do oferty, szkicu lub zamówienia) | Wynik jest niezmienny, a nowa kalkulacja tworzy nowy wiersz. |
| Szkice i wsady | `drafts` (konto ustalone przy utworzeniu, status, przyczyny braków), `draft_versions`, `draft_images` (oryginał i wersja po edycji, kolejność, zdjęcie główne, źródło: Amazon lub dysk), `image_reviews` (wersja zestawu zdjęć, kto, kiedy), `batches`, `batch_items` (stały `draft_id`), `extension_intakes` | Każda zmiana zestawu zdjęć tworzy nową wersję i unieważnia przegląd. |
| Oferty | `offers` (unikalność konta i numeru oferty, cena, status Allegro, kategoria, archiwum), `offer_history`, `offer_pairs` (potwierdzona para Tomify i Movimento dla wariantu), `archive_entries` | Synchronizacja rozpoznaje też wpisy w archiwum. |
| Akceptacje i operacje | `change_proposals` (typ, zakres, wartości stare i nowe, hash podstawy kalkulacji, wersja), `approvals` (kto, kiedy, zakres), `allegro_operations` (klucz idempotencji, stan: oczekuje, wysłano, potwierdzono, błąd, niepewne; odpowiedź) | Zmiana podstawy kalkulacji wymaga nowej akceptacji. Ponowienie zachowuje identyfikator. |
| Powiadomienia | `notifications` (grupa zdarzenia, konto, oferta, obserwacja, stan sprawy), `notification_reads` (osobno dla użytkownika), `attention_items` (widok) | Realtime z filtrem po koncie i RLS. |
| Zamówienia | `orders`, `order_items` (kalkulacja z chwili sprzedaży, użyte źródło), `order_costs` (faktyczny zakup, prowizja, historia), `order_settlements` | Status: oczekuje lub rozliczone, wyjątek dla dostawy. |
| Synchronizacja | `sync_state` (ostatnie zdarzenie dla konta), `job_runs`, `job_run_items` | Ponowienie obejmuje tylko nieudane pozycje. |
| AI | `ai_jobs` (zadanie, model, hash wejścia, tokeny, wynik, błąd) | Cache dla identycznych wejść. |
| Moja lista | `saved_products` (RLS tylko dla właściciela; unikalność użytkownika, rynku i ASIN) | Wyszukiwarka nisz usunięta 15.12.2026. |
| Wskaźniki i diagnostyka | `work_events` (import, przegląd z wynikiem, zwrot z powodem, publikacja), `diagnostic_events` (moduł, kod, pierwsze i ostatnie wystąpienie, liczba) | |
| Storage | bucket `product-images` (prywatny, ścieżki według konta i szkicu) | Polityki Storage zgodne z dostępem do konta. |

---

## 3. Etapy i zależności

```text
E0 Fundament ─┬─> E1 Podstawa (auth, role, konta, przełącznik, rejestr)
              │        │
              │        ├─> E2 Kreator lokalny (import, zdjęcia, Claude, kalkulator, szkic)
              │        │        │
              │        └────────┴─> E3 Allegro: OAuth, kategorie, parametry, akceptacja, utworzenie oferty
              │                         ══ PIERWSZY PRZEPŁYW: link Amazon → zaakceptowany szkic Allegro ══
              │                         │
              │            ┌────────────┼──────────────┬─────────────────┐
              │            v            v              v                 v
              │   E4 Wtyczka, wsady,  E5 Import i sync, E6 Odczyty Amazon,  E8 Nisze i
              │      szablony,          historia, karta    alerty, repricer,   zapisane produkty
              │      kolejka uwagi      produktu, archiwum akceptacja cen      (zależy też od E6
              │                                  │          i para kont         dla kalkulacji)
              │                                  └────┬─────┘
              │                                       v
              │                         E7 Zamówienia, rozliczenia, dashboard KPI, sprawność pracy
              └───────────────────────────────────────> E9 Diagnostyka (logowanie od E0, widok po E6)
                                                         E10 Odbiór i wdrożenie produkcyjne
```

| Etap | Zakres | Zależy od | Kryterium zakończenia |
| --- | --- | --- | --- |
| E0 Fundament | Repo, Next.js, Supabase lokalnie i w chmurze, Vercel (preview), `.env.example`, CI (lint, typy, Vitest, Playwright), szkielet logowania błędów. **Silnik kalkulatora z testami.** | – | Testy kalkulatora przechodzą, preview działa. |
| E1 Podstawa | Zaproszenia 5 kont, role, `account_access`, RLS, layout i nawigacja, przełącznik kont ze stanem ładowania, rejestr ofert (dane przykładowe). | E0 | Macierz uprawnień przechodzi testy RLS i API. |
| E2 Kreator lokalny | `/lister`: import przez wtyczkę i z linku (D5, D7) lub ręczne wklejenie, `ImageWorkbench` (kolejność, zdjęcie główne, kadrowanie, obrót, upload, konwersja AVIF), generowanie z Claude i tryb ręczny z parserem 5 bloków, `LiveMarginPanel`, zapis szkicu `PENDING_APPROVAL`, przegląd zdjęć, wykrywanie duplikatów. | E1 | Szkic zapisany z kalkulacją, przeglądem zdjęć i kompletem treści. |
| E3 Allegro | OAuth dla 2 aplikacji, odczyt ustawień domyślnych, `CategoryPicker` (sugestie z Allegro i Claude, drzewo, numer), `DynamicParameters` (wymagania kategorii, katalog produktów, sugestie z cytatem źródła), prowizja, akceptacja, utworzenie oferty w Allegro przez `approvals.ts`, potwierdzenie i zapis numeru z linkiem Amazon. | E2, aplikacje Allegro (D8) | **Pełny przepływ E2E na sandboxie dla obu kont.** |
| E4 Wsady i wtyczka | Lista linków lub produktów z listy, postęp każdego wiersza, ponowienia, szablony dla konta i kategorii, kolejka „Wymaga Twojej uwagi”, grupowa akceptacja i publikacja, kopia na drugie konto, wtyczka w `extension/` i `/api/extension/intake`. | E3, źródła wtyczki (D7) | Częściowo nieudany wsad i grupowa publikacja przez pracownicę. |
| E5 Asortyment | Pełny import ofert (stronicowanie, aktywne i zakończone), sync przez `offer-events`, historia, przypisywanie linków Amazon, karta produktu i pary ofert, archiwum z przywracaniem. | E3 | Archiwizacja, sync i przywrócenie bez duplikatu. |
| E6 Ceny i alerty | Harmonogram 4 razy na dobę, obserwacje, przeliczenie marży w tym samym przebiegu, alerty z grupowaniem i sortowaniem, zagrożony zysk i przewidywana strata, repricer, akceptacja ceny (pojedyncza i para kont), częściowe powodzenie, przywracanie ceny z historii, zmiana źródła i wstrzymanie oferty, Realtime w dzwonku. | E5, źródło Amazon (D5) | Wymuszony wzrost kosztu daje natychmiastowy alert, a cena Allegro zmienia się dopiero po akceptacji. |
| E7 Zamówienia i dashboard | Import zamówień, kalkulacja z chwili sprzedaży, koszty faktyczne, rozliczenie (billing), KPI, cele, marża planowana i rozliczona, sprawność pracy z przejściem do szczegółów. | E5, E6 | Zgodność z 3 przypadkami CSV i zmiana wyniku po wpisaniu faktury. |
| E8 Nisze | Wyszukiwanie po frazie lub kategorii, import plików z danymi rynkowymi, dane sprzedaży własnych kont, ranking z uzasadnieniem, podsumowanie z Claude, prywatna lista, „Utwórz szkic”. | E3 (kalkulator i konta), E6 (odczyt Amazon) | Liczby w podsumowaniu zgadzają się ze źródłem, listy są izolowane między użytkownikami. |
| E9 Diagnostyka | Statusy usług, historia uruchomień, grupowanie błędów, ponowienia wybranych pozycji, uzgadnianie niepewnych operacji, oczyszczony raport. | E6 (pełny zakres) | Scenariusze awarii z sekcji 10.8 CLAUDE.md. |
| E10 Odbiór | Przegląd ścieżek każdej roli w przeglądarce (desktop i telefon), przegląd bezpieczeństwa, produkcyjne środowisko Vercel i Supabase, porównanie z listą wymagań. | wszystkie | Raport odbioru z wynikami testów. |

**Pierwszy działający przepływ (punkt kontrolny po E3):** pracownica wybiera konto, wkleja link Amazon i dostaje uzupełnione dane i zdjęcia (albo wkleja je ręcznie). Potem układa zdjęcia i dodaje co najmniej jedno ręcznie, generuje treść, zatwierdza kategorię i parametry, widzi cenę ,99 i marżę, zapisuje szkic (`PENDING_APPROVAL`) i potwierdza przegląd zdjęć. Następnie uprawniona osoba akceptuje szkic, backend ponownie sprawdza uprawnienia i dane oraz tworzy ofertę w Allegro. Numer oferty trafia do bazy razem z kontem i linkiem Amazon. Szkic jest widoczny w `/drafts` i `/offers`.

---

## 4. Tabela wymagań

Oznaczenia uprawnień: **P** to pracownica, **S** szefostwo (Tomek, Mikołaj), **A** administrator (Radek). S i A mają ten sam pełny zakres.

| ID | Wymaganie | Etap | Ekran / zadanie | Źródło danych | Uprawnienie | Akceptacja | Test odbioru |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R01 | 5 imiennych kont przez zaproszenia i role | E1 | Supabase Auth, `/settings` (role) | Supabase Auth | Zarządza S, A | Zmiana ról potwierdzana przez S lub A | Każdy z 5 użytkowników loguje się i widzi tylko dozwolone menu. P dostaje 403 przy zmianie ról. |
| R02 | Równy pełny zakres S i A | E1 | Wszystkie widoki | `team_memberships` | S, A | – | Macierz testów API i RLS daje identyczne wyniki dla S i A. |
| R03 | Ograniczenia P: brak usuwania, zbiorczej zmiany cen, ról | E1 | Backend i RLS | `account_access` | P | – | Bezpośrednie wywołania API przez P zwracają 403. RLS blokuje zapis z klienta. |
| R04 | Przełącznik Tomify / Movimento w górnym pasku | E1 | Layout | `allegro_accounts` | Wg dostępu | – | Po przełączeniu nie widać danych poprzedniego konta (test na opóźnionym zapytaniu). |
| R05 | Szkic i publikacja przypisane do konta z chwili utworzenia | E2 | `/lister`, `/drafts` | `drafts.allegro_account_id` | P, S, A | – | Szkic zapisany na Tomify w karcie 1 i przełączenie na Movimento w karcie 2 kończy się publikacją na Tomify. |
| R06 | Rozdzielenie danych według konta w zapytaniach, Realtime i zadaniach | E1+ | Wszystkie | RLS | Wg dostępu | – | Użytkownik bez dostępu do konta nie odbiera jego zdarzeń Realtime ani wierszy. |
| R07 | Rejestr ofert z wyszukiwaniem, filtrami i linkami Allegro i Amazon | E1/E5 | `/offers` | `offers` | Wszyscy (wg konta) | – | Filtry działają, a linki otwierają właściwą ofertę i kartę produktu. |
| R08 | Import z linku Amazon: tytuł, opis, parametry, cena z walutą, ASIN, zdjęcia, rynek, czas odczytu | E2 | `/lister` | Adapter Amazon (D5) | P, S, A | – | Link testowy uzupełnia pola. Błąd importu proponuje wtyczkę lub ręczne wklejenie. |
| R09 | Ręczne wklejenie danych produktu | E2 | `/lister` | Użytkownik | P, S, A | – | Szkic powstaje bez linku i bez klucza API. |
| R10 | Edytor zdjęć: kolejność, zdjęcie główne, kadrowanie, obrót, tło, upload z dysku | E2 | `ImageWorkbench` | Storage | P, S, A | – | Operacje zapisują oryginał i wersję po edycji. Plik AVIF jest konwertowany. |
| R11 | Funkcje wtyczki: maska, rozjaśnianie, przywracanie, cofanie i ponawianie | E4 | `extension/` | Źródła wtyczki | P, S, A | – | Regresja funkcji wtyczki 2.8.3 na karcie Amazon. |
| R12 | Intake z wtyczki przez uwierzytelniony endpoint | E4 | `/api/extension/intake` | `extension_intakes` | P, S, A | – | Brak tokena daje 401. Import jest powiązany z użytkownikiem i kontem. |
| R13 | Ręczne dodanie co najmniej jednego zdjęcia i potwierdzony przegląd, unieważniany po zmianie | E2 | `/lister`, `/drafts` | `image_reviews` | P, S, A | Przegląd zdjęć | Zmiana kolejności po przeglądzie wymaga ponownego potwierdzenia. Publikacja bez przeglądu zwraca 409. |
| R14 | Generowanie treści z Claude według `message.txt` | E2 | `/api/ai/generate-offer` | Claude API | P, S, A | – | Schemat: tytuł do 75 znaków wielkimi literami, 4 sekcje z 1 emoji i co najmniej 3 zdaniami, FAQ do 3 pozycji, bez marki. Za mało danych wyświetla prośbę o uzupełnienie. |
| R15 | Tryb ręczny: kopiuj prompt i wklej 5 bloków `writing` | E2 | `/lister` | Użytkownik | P, S, A | – | Parser odrzuca 4 bloki i tytuł 76 znaków, a poprawne bloki pokazuje w podglądzie. |
| R16 | Błąd lub brak konfiguracji Claude nie traci pracy | E2 | `/lister` | – | – | – | Brak klucza lub błąd 429 pokazuje komunikat przy przycisku, formularz zostaje bez zmian. |
| R17 | Modele konfigurowalne, cache i zapis tokenów | E2 | `ai_jobs` | Env | – | – | Identyczne wejście nie generuje drugiego wywołania. Tokeny są zapisane według zadania i modelu. |
| R18 | Podgląd jak w `opiswzor.png` i opis w formacie sekcji Allegro | E2/E3 | `SectionEditor` | Szkic | P, S, A | – | 4 wiersze z przypisanymi zdjęciami. JSON opisu przechodzi walidację Allegro (sandbox). |
| R19 | Wykrywanie duplikatu po URL lub rynku i ASIN | E2 | `/lister` | `amazon_sources` | P, S, A | – | Drugi import tego samego ASIN pokazuje powiązane oferty. |
| R20 | Sugestie kategorii z Allegro i Claude oraz wybór ręczny | E3 | `CategoryPicker` | Allegro, Claude | P, S, A | Zatwierdzenie kategorii | Sugestie mają nazwę, ścieżkę i ID z Allegro. Wybór działa przez numer i drzewo. |
| R21 | Dynamiczny formularz parametrów i wymagania katalogu | E3 | `DynamicParameters` | Allegro | P, S, A | – | Pola słownikowe, zakresy i obowiązkowość są zgodne z definicją kategorii testowej. |
| R22 | Sugestie parametrów z cytatem źródła i walidacją | E3 | `/api/ai/suggest-parameters` | Claude | P, S, A | – | Niedozwolona wartość zostaje odrzucona. Pola wpisane ręcznie nie są nadpisywane. |
| R23 | Dane domyślne sprzedawcy dla każdego konta | E3 | `/settings/defaults` | Allegro | S, A (edycja) | Zmiana wspólnych ustawień | Wartości (Dostawa Smart, 24 h, zwroty, GPSR) zapisane jako ID. Brak listy pokazuje przyczynę i przycisk ponowienia. |
| R24 | Szablony dla konta i kategorii | E4 | `/settings/defaults` | `category_templates` | S, A | Tak | Szablon ma pierwszeństwo przed domyślnymi. Wartości ręczne zostają po zmianie kategorii. |
| R25 | Walidacja szkicu, kolejka `PENDING_APPROVAL` | E2/E3 | `/drafts` | `drafts` | P, S, A | – | Szkic z brakami pokazuje, czego brakuje przy każdym polu. |
| R26 | Utworzenie i publikacja oferty tylko po akceptacji, zapis numeru, konta i linku Amazon | E3 | `/api/allegro/publish` | Allegro | P, S, A | **Tak** | Bez akceptacji 403. Po akceptacji oferta powstaje w sandboxie, a numer jest zapisany. |
| R27 | Operacja asynchroniczna potwierdzona przed oznaczeniem jako aktywna, ponowienie bez duplikatu | E3 | `allegro_operations` | Allegro | – | – | Przerwane żądanie (symulowany timeout) i ponowienie dają jedną ofertę w Allegro. |
| R28 | Wsady: lista linków lub produktów, postęp, ponowienia | E4 | `/drafts` | `batches` | P, S, A | – | Wsad 5 linków z 2 błędnymi: ponowienie obejmuje tylko 2 wiersze, `draft_id` się nie zmienia. |
| R29 | Grupowa akceptacja i publikacja przez P | E4 | `/drafts` | – | P, S, A | Tak (lista, liczba, konto) | Szkic bez przeglądu zdjęć zostaje wyłączony z partii. |
| R30 | Kopia oferty na drugie konto | E4 | `/offers` | Oferta źródłowa | Prawo tworzenia na koncie docelowym | Osobna publikacja | Kopia przelicza prowizję, ładuje ustawienia drugiego konta i wymaga nowego przeglądu zdjęć. |
| R31 | Kolejka „Wymaga Twojej uwagi” | E4/E6 | `/` | Widok `attention_items` | Wg konta | – | Każdy typ sprawy otwiera właściwy szkic, pole lub propozycję. |
| R32 | Kalkulator według CSV (jeden silnik dla wycen i rozliczeń) | E0 | `pricingCalculator.ts` | CSV | – | – | 3 przypadki CSV dają zgodność 30 wartości (do 0,01 zł). |
| R33 | Prowizja według kategorii i taryfy, brak wyceny przy braku reguły | E3 | `LiveMarginPanel` | Fee preview lub `commission_rules` (D4) | – | – | Kategoria bez reguły pokazuje „Brak wyceny”. Minimum 0,49 zł i zaokrąglenie w górę są sprawdzone. |
| R34 | Progi marży 20%, 15%, 10% i najniższa cena ,99 | E0 | Kalkulator | `margin_thresholds` | Edycja S, A | Zmiana reguł | Ceny graniczne 499,99, 500,99, 999,99, 1000,99 oraz przypadek 99,99 → 100,99. |
| R35 | Kurier 0 zł (wariant „Bez kuriera”) | E0 | Kalkulator | Ustawienie | – | – | Szczegóły kalkulacji pokazują 0 zł (D3: 0 zł do czasu podania stawki). |
| R36 | Zakupy tylko w PLN z VAT 23% (D6) | E2 | Kalkulator | Link Amazon | – | – | Cena w innej walucie zostaje oznaczona jako błąd danych i nie trafia do wyceny. |
| R37 | Odczyt cen Amazon 4 razy na dobę w czasie polskim | E6 | `/api/cron/refresh-amazon-prices` | Adapter Amazon | System | – | Test z zegarem 28.03.2027 i 31.10.2027: 4 uruchomienia o 01, 07, 13 i 19 czasu lokalnego. |
| R38 | Jedna obserwacja na źródło i termin, wznawianie partii | E6 | `job_run_items` | – | System | – | Podwójne wywołanie daje jedną obserwację. Przerwana partia dokańcza brakujące pozycje. |
| R39 | Błąd odczytu odróżniony od braku dostępności, wiek ceny | E6 | `/diagnostics`, alert | `price_observations` | – | – | Błąd sieci nie wywołuje alertu o niedostępności. |
| R40 | Alert niskiej marży od razu z ceną ,99 | E6 | `/notifications`, dzwonek | Obserwacja i kalkulator | Wg konta | – | Wzrost kosztu tworzy alert w tym samym przebiegu, dzwonek aktualizuje się przez Realtime. |
| R41 | Zagrożony zysk i przewidywana strata | E6 | `/`, alerty | Kalkulator | – | – | Wartości liczone dla zadanych danych. Brak danych wejściowych pokazuje „Brak danych”. |
| R42 | Grupowanie, sortowania i filtry alertów | E6 | `/notifications` | `notifications` | Filtr obu kont tylko dla osób z dostępem do obu | – | 5 sortowań zgodnie ze specyfikacją, pozycje bez wyceny na końcu. |
| R43 | Stan odczytu osobno dla użytkownika, stan decyzji osobno | E6 | `/notifications` | `notification_reads` | – | – | Odczyt przez użytkownika 1 nie zmienia stanu u użytkownika 2. Otwarcie alertu nie zmienia ceny. |
| R44 | Akceptacja zmiany ceny z alertu i ponowna walidacja | E6 | Alert, `/api/changes/[id]/approve` | `approvals.ts` | P (1 oferta lub para), S, A | **Tak** | Zmiana kosztu między propozycją a akceptacją wymaga nowej akceptacji. Bez uprawnień 403. |
| R45 | Checkbox „Zmień też cenę na drugim koncie” | E6 | Alert, edytor ceny | `offer_pairs` | Dostęp do obu kont | Jedna akceptacja dla 2 pozycji | Domyślnie odznaczony. Częściowe powodzenie pokazuje oba wyniki i pozwala ponowić drugi. |
| R46 | Zbiorcza zmiana cen wielu produktów | E6 | `/offers` | – | S, A | **Tak** | P dostaje 403. |
| R47 | Zmiana źródła Amazon i wstrzymanie oferty z alertu | E6 | Alert | `amazon_sources` | S, A | **Tak** | Podgląd pokazuje źródła zapasowe z marżą. P nie może tego zatwierdzić. |
| R48 | Oferty bez linku Amazon pomijane w odczytach | E5/E6 | `/offers` | `offers` | – | – | Stara oferta nie generuje alertu. Po dopisaniu linku trafia do odczytów. |
| R49 | Repricer według konta z obserwacji | E6 | `/api/cron/reprice` | Obserwacje | System | Akceptacja przed zapisem | Przeterminowany odczyt daje „brak podstawy do zmiany”. Cena Allegro bez zmian do akceptacji. |
| R50 | Przywracanie ceny z historii | E6 | Historia oferty | `offer_history` | P, S, A | **Tak** | Propozycja przeliczona przy aktualnym koszcie, ostrzeżenie o progu. |
| R51 | Kilka źródeł Amazon, następca karty | E6 | `/products/[id]` | `amazon_sources` | Zatwierdza S, A | **Tak** | Zamknięta karta i nowy link: po akceptacji nowe źródło główne, stare zostaje w historii. |
| R52 | Pełny import Allegro i sync przez `offer-events` | E5 | `/api/allegro/import`, `sync-events` | Allegro | System, S, A | – | Stronicowanie, brak duplikatów, wznowienie od zapisanego zdarzenia, pełny import przy utracie kursora. |
| R53 | Karta produktu wspólna dla obu kont | E5 | `/products/[id]` | `products`, `offers` | Wg konta | Zmiany w aktywnych ofertach | Zmiana zdjęcia pokazuje zakres ofert do wyboru i trafia do akceptacji. |
| R54 | Archiwum i przywracanie | E5 | `/offers/archive` | `archive_entries` | S, A | **Tak** | Archiwizacja, sync i przywrócenie bez duplikatu, z historią. Monitoring aktywnej oferty trwa. |
| R55 | Zamówienia i marża rzeczywista | E7 | `/orders` | Allegro orders, billing | Wg konta | – | Zgodność z CSV. Wpisanie faktury zmienia wynik i zapisuje historię. Brak kosztu daje status „oczekuje”. |
| R56 | Dashboard KPI, cele, marża planowana i rozliczona | E7 | `/` | Zamówienia | Wg konta | Cele: S, A | Liczby na dashboardzie zgodne z danymi testowymi, w tym licznik nierozliczonych. |
| R57 | Sprawność pracy (mediana czasu, przyczyny poprawek, gotowe po pierwszym przeglądzie) | E7 | `/` (S, A) | `work_events` | S, A | – | Wskaźniki zgodne z ręcznie policzonym zestawem zdarzeń, przejście do szczegółów działa. |
| R58 | ~~Wyszukiwarka nisz z rankingiem i źródłami~~ (usunięta decyzją z 15.12.2026) | E8 | `/research` | Własna sprzedaż, import plików | Wszyscy | – | Ranking wyjaśnia sygnały. Pomiar, szacunek i brak danych są odróżnione. |
| R59 | ~~Podsumowanie nisz z Claude~~ (usunięte decyzją z 15.12.2026) | E8 | `/api/ai/summarize-research` | Claude | Wszyscy | – | Każda liczba w podsumowaniu istnieje w danych wejściowych (test automatyczny). |
| R60 | Prywatna lista produktów i „Generuj oferty” | E8 | `/saved` | `saved_products` | Właściciel | – | Użytkownik 2 nie widzi listy użytkownika 1 (RLS). Szkic powstaje na wybranym koncie. |
| R61 | Diagnostyka: statusy, błędy, ponowienia, raport bez sekretów | E9 | `/diagnostics` | `diagnostic_events`, `job_runs` | S, A | Ponowienie zatwierdzonej operacji zachowuje zakres | Scenariusze: awaria jednego konta, wyczerpany limit Claude, niedostępny Storage, utracona odpowiedź publikacji. |
| R62 | Sekrety i tokeny chronione | E0/E3 | Env, Vault | – | – | – | Skan repo i logów nie znajduje sekretów. Tokeny są zaszyfrowane w bazie. |
| R63 | Widoki mobilne i czytelne statusy | E1–E10 | Wszystkie | – | – | – | Playwright z widokiem 390 px dla alertu, akceptacji i kreatora. Przegląd dostępności. |

---

## 5. Strategia testów

| Poziom | Narzędzie | Zakres |
| --- | --- | --- |
| Jednostkowe | Vitest | Kalkulator (3 przypadki CSV, progi, ,99, minimum prowizji, zaokrąglenia, sprzedaż za 0 zł), parser 5 bloków, walidatory treści AI, normalizacja URL Amazon, sortowania alertów, zagrożony zysk. |
| Baza i RLS | Supabase lokalnie, testy SQL (pgTAP) i Vitest na 5 użytkownikach testowych | Macierz rola × konto × operacja, izolacja `saved_products`, Realtime z filtrem konta. |
| Integracje | MSW (mock Allegro, Amazon, Claude) oraz sandbox Allegro | Błędy 401, 429 i 5xx, odświeżanie tokenu, timeout z ponowieniem, idempotencja, częściowe powodzenie pary kont. |
| Zadania w tle | Vitest ze sztucznym zegarem | Godziny 01, 07, 13 i 19 w `Europe/Warsaw` przy zmianach czasu, wznowienie partii, jedna obserwacja na termin. |
| E2E | Playwright (wbudowany Chromium), desktop i 390 px | Ścieżki P, S i A: pierwszy przepływ, wsad, alert i akceptacja, archiwum. Uruchamiane na preview Vercel. |
| Ręczny odbiór | Przeglądarka | Przejście każdej roli przed E10, porównanie z tabelą R01–R63. |

---

## 6. Skille na każdym etapie

Tomek prosi, żeby na każdym etapie używać skilli do budowy, bezpieczeństwa i UI/UX. Poniższe bramki są obowiązkowe: etap nie jest skończony, dopóki jego przeglądy nie przejdą albo dopóki każda uwaga nie zostanie naprawiona lub opisana w raporcie etapu.

| Obszar | Skille i narzędzia | Kiedy |
| --- | --- | --- |
| Analiza materiałów | `anthropic-skills:pdf`, `anthropic-skills:xlsx` | E0 (kalkulator) i E3 (kontrolna tabela prowizji). |
| Budowa: Next.js i Vercel | wersjonowana dokumentacja w `node_modules/next/dist/docs`, `vercel:react-best-practices`, `vercel:env-vars`, `vercel:vercel-schedules`, `vercel:deployments-cicd`, `vercel:deploy`, `vercel:vercel-functions`, `vercel:custom-metrics` | Każdy etap z kodem. Harmonogram w E6, wdrożenia preview od E0. |
| Budowa: Supabase | Supabase MCP (`apply_migration`, `generate_typescript_types`, `get_advisors` dla bezpieczeństwa i wydajności), `supabase/agent-skills` (instalacja w E0) | Każda migracja, a `get_advisors` po każdej zmianie schematu. |
| Budowa: AI | `claude-api` | E2 i E3 (generowanie treści, sugestie), E8 (podsumowania). |
| Metoda pracy | `one-shot-prompting:tdd-cycle` (najpierw test) dla kalkulatora, reguły akceptacji i parserów, `one-shot-prompting:adr` dla kluczowych decyzji, `one-shot-prompting:verify-before-complete` przed zamknięciem etapu | Cały projekt. |
| Bezpieczeństwo | `security-review` i `code-review` dla każdego etapu, `claude-security:attack-surface-analysis` (model zagrożeń) po E3 i przed E10, `claude-security` (pełny skan) przed E10, `vercel:vercel-firewall`, `vercel:botid` i `vercel:client-side-security` (CSP) przed produkcją | Po każdym etapie, pełny skan przed odbiorem. |
| UI/UX | `superdesign` (projekt układu kreatora, dashboardu, alertów i akceptacji przed kodowaniem widoków), `design:design-system` (typografia, kolory, statusy), `design:ux-copy` (polskie komunikaty), `design:design-critique` i `design:accessibility-review` (przegląd gotowych widoków), `dataviz` (wykresy KPI) | Projekt w E1 przed pierwszymi widokami, przegląd po każdym etapie z UI. |
| Weryfikacja | `vercel:verification`, `run`, Playwright (desktop i 390 px), `vercel:access-protected-vercel-deployment` | Koniec każdego etapu, na preview. |

Raport z każdego etapu zawiera: wyniki testów, uwagi z przeglądów bezpieczeństwa i UI z rozstrzygnięciem oraz zrzuty ekranu kluczowych widoków.

---

## 7. Decyzje Tomka (9 grudnia 2026)

| Nr | Decyzja | Skutek w implementacji |
| --- | --- | --- |
| D1 | Kalkulator liczy **dokładnie jak arkusz**, łącznie z odjęciem VAT końcowego od kwot netto. | `pricingCalculator.ts` odtwarza formułę z CSV bez zmian. Testy: 3 przypadki CSV, 30 wartości. |
| D2 | Przy stracie (zarobek przed podatkiem < 0) **nie stosujemy 0,88**: zarobek na czysto = zarobek przed podatkiem. | Przypadek 86 / 60 / 13 zł daje −24,41 zł i marżę −40,69% (arkusz pokazuje −21,48 zł i −35,81%). Test referencyjny jest zmieniony zgodnie z decyzją. |
| D3 | Opłatę Smart Tomek poda później. Do tego czasu koszt dostawy wynosi 0 zł. | Pole `delivery_fee` w kalkulatorze i ustawieniach (domyślnie 0 zł), gotowe na późniejszą stawkę. |
| D4 | Prowizja z API Allegro (`POST /pricing/offer-fee-preview`), tabela z PDF jako kontrola i rezerwa. | Kalkulator przyjmuje prowizję z adaptera. Przy braku odpowiedzi API i braku reguły pokazuje „Brak wyceny”. |
| D5 | Cena zakupu pochodzi z **linku Amazon podanego przy tworzeniu oferty**. | Harmonogram odczytuje stronę produktu z zapisanego linku (rynek wynika z linku). Ryzyko: Amazon może blokować żądania z serwerów Vercel. Diagnostyka rozróżnia blokadę od braku produktu, a wtyczka zostaje ręczną rezerwą. |
| D6 | Zakupy wyłącznie w PLN z polskim VAT 23%. | Brak przeliczania walut. Kalkulator zakłada 23% VAT zakupu. Zakup w innej walucie jest oznaczany jako błąd danych. |
| D7 | Wtyczka GaleriaAmazon jest w folderze. | Wtyczka jest podstawowym importem w kreatorze (kopia w `extension/`, most dla domeny panelu, uwierzytelniony `extension_intake`, dodany odczyt ceny). Ręczne wklejenie jako rezerwa. |
| D8 | Obie aplikacje Allegro są zarejestrowane i jest sandbox. | E3 testuję na sandboxie dla obu kont. Dane klientów OAuth Tomek wpisze do `.env.local` i Vercel. |
| D9 | Dwa kroki: akceptacja szkicu tworzy nieaktywną ofertę w Allegro, a aktywacja wymaga osobnej, także zbiorczej, decyzji. | Stany szkicu: `DRAFT` → `PENDING_APPROVAL` → `APPROVED` → `CREATED_INACTIVE` → `PENDING_PUBLISH` → `ACTIVE`, plus `ERROR` i `UNCERTAIN`. |
| D10 | Repozytorium i Supabase są gotowe. | Repo `radek-d/Wystawiarka` (folder lokalny je śledzi). Supabase: projekt „Wystawiarka” (eu-central-1). Do testów gałąź Supabase lub drugi projekt, po pokazaniu kosztu. |
| D11 | EAN nie wskazuje kategorii (15.12.2026). Kategoria wynika z tytułu, opisu i rodzaju produktu. | `eanCatalog.ts`, `draftChecks.ts`: konflikt EAN z katalogiem i braki wymaganych parametrów są sprawdzane przy zapisie szkicu i przed utworzeniem oferty. |
| D12 | Oferty sortowane po sprzedaży z całego konta (15.12.2026). | `offers.sold_30d` z `GET /sale/offers?sort=-stock.sold` (ostatnie 30 dni), odświeżane co 6 godzin. |
| D13 | Przerwana kolejka szkiców wznawia się sama, a alerty mają stan odczytu na osobę (15.12.2026). | Rezerwacja szkicu (`claim`) w `/api/drafts/queue`; tabela `alert_reads`. |
| D14 | Agent na Mojej liście szuka produktów na amazon.pl po kategoriach (15.12.2026): domyślnie 10 na kategorię, ocena od 4,3, od 10 opinii, dostawa do 3 dni. Warianty znalezionego produktu spełniające te same warunki dostają własne szkice (do 20 na produkt). Pomija LEGO, kosmetyki i jedzenie, rozpoznane po tytule, marce i danych z karty. Pracuje w oknie prywatnym bez konta Amazon, zatrzymuje się przy CAPTCHA i kończy na szkicu. Produkty markowe są dozwolone, w ofercie bez nazwy marki. EAN wpisuje człowiek, w przyszłości z puli własnych kodów. | `src/lib/amazonAgent.ts`, `blockedProducts.ts`, `saved/AgentPanel.tsx`, wtyczka 2.10. |
| D15 | Cena ustawiona ręcznie w Allegro zostaje (15.12.2026). Odświeżenie cen Amazon nie tworzy dla niej propozycji, tylko pyta w Alertach: „Zostaw” albo „Sprawdź i zmień cenę”. Pytanie wraca po kolejnej zmianie ceny w Allegro albo gdy nowy koszt zakupu daje marżę poniżej progu. Dotyczy też starych ofert z linkiem Amazon, których ceny Wystawiarka nie zmieniała. | Wyzwalacz `detect_manual_price` i pola `offers.price_manual_*`, `asksAboutManualPrice` w `priceRules.ts`. |
| D16 | Strony Amazon otwierają się w osobnym, zminimalizowanym oknie, a nie między kartami użytkownika (15.12.2026). Okno zamyka się po 20 s bez odczytów. | `extension/worker.js`, wtyczka 2.11. |
| D17 | Pracownica może zmieniać ceny starych ofert (16.12.2026), po zaznaczeniu zgody dla tej jednej oferty. Okno „Edytuj” w rejestrze działa też dla starych ofert: cena dla każdego z dostępem do konta, tytuł i liczba sztuk dla szefostwa i administratora. Bez odczytanej ceny z Amazon marża nie jest sprawdzana. | `editBlocker` i `approvalBlocker` w `priceRules.ts`, zgoda zapisana w `approvals.scope`. |
| D18 | Czas wysyłki i cena z Amazona czekają na zatwierdzenie w Alertach, tak samo w starych i nowych ofertach (16.12.2026; zastępuje automatyczny czas wysyłki z 11.12.2026). Odczyt z Amazona niczego nie wysyła do Allegro. Zatwierdzić może każda osoba z dostępem do konta. Sugerowana cena ,99 jest liczona także przy dobrej marży, a o cenę starej oferty z linkiem Amazon pytamy raz („Zmień na…” albo „Zostaw”). Czas wysyłki nowej oferty jest częścią zatwierdzenia jej wystawienia. | `approveHandlingTime` w `deliverySync.ts`, `handlingBlocker` w `priceRules.ts`, alert `handling_pending`; decyzja w `approvals` (`offer_edit`). |
| D19 | Produkt niedostępny na amazon.pl (16.12.2026): alert proponuje cenę 4999,99 zł do zatwierdzenia, w starych i nowych ofertach. Liczy się tekst dostępności z karty („Obecnie niedostępny”), a od 17.12.2026 także karta wczytana z tytułem, ale bez żadnej ceny (również w „Wszystkie opcje zakupu”); karta, która się nie wczytała, to nadal błąd odczytu. Ceny 4999,99 zł i wyższej nie ruszamy. Gdy produkt wróci, alert proponuje cenę sprzed blokady, a jeśli jest za niska, najniższą dobrą. | `UNAVAILABLE`, `UNAVAILABLE_PRICE` i `priceAfterReturn` w `priceRules.ts`, alerty `out_of_stock` i `back_in_stock`, `availabilityText` we wtyczce 2.12. |
| D20 | Zakończona oferta z linkiem Amazon (16.12.2026), stara i nowa, także zdjęta z rejestru: Wystawiarka nadal odczytuje kartę amazon.pl. Gdy produkt jest dostępny, alert ma przycisk „Wznów ofertę” z nową ceną, czasem wysyłki i liczbą sztuk. Zatwierdza szefostwo lub administrator. Do Allegro idą najpierw dane, a po ich potwierdzeniu odczytem komenda ACTIVATE. | `offerResume.ts`, `ResumeOffer.tsx`, `resumeBlocker` w `priceRules.ts`, alert `resume_offer`. |
| D21 | Karta amazon.pl bez głównej ceny, tylko z „Wszystkie opcje zakupu” (16.12.2026): koszt to najtańsza nowa oferta z tej listy razem z dostawą, a termin dostawy pochodzi z tej samej oferty. Używane i bez znanego kosztu dostawy pomijamy. | `bestBuyingOption` i `withBuyingOptions` w `extension/gallery.js`, wtyczka 2.13. |
| D22 | Alerty pojawiają się same (16.12.2026): zmiana w bazie odświeża licznik i otwartą listę po ok. 2 s; alerty wynikające tylko ze zmiany oferty lub szkicu najpóźniej po 2 minutach. Dane alertów czyta jedna funkcja `alerts_data`. | `useUnreadAlerts`, `alertsServer`, migracja `20261216120000_alerts_live`. |
| D23 | Wtyczka pokazuje link Amazon przy ofertach w zamówieniach Allegro (16.12.2026), gdy oferta ma go w Wystawiarce. Wysyła tylko numery ofert i korzysta z logowania do Wystawiarki w tej samej przeglądarce. | `extension/allegro-orders.js`, `/api/extension/amazon-links`, wtyczka 2.14.0; przycisk „Do koszyka” od 2.15.1 otwiera kartę produktu i klika na niej „Dodaj do koszyka” (1 szt., bez zakupu; adres `/gp/aws/cart/add.html` nie zadziałał). |
| D24 | Filtr „Wymaga akcji” w Alertach (16.12.2026): sprawy do decyzji lub naprawy (ceny, marża, czas wysyłki, wznowienie, niedostępność i powrót produktu, błąd publikacji i synchronizacji), bez historii i odrzuconych propozycji. | `needsAction` w `src/lib/alerts.ts`. |
| D25 | Alert „Zmiana ceny Amazon” znika, gdy cena w Allegro daje już dobrą marżę i nie ma niższej ceny do zaproponowania (16.12.2026). | `costChangeSettled` w `src/lib/priceRules.ts`. |
| D26 | Wtyczka 2.16: przy ofercie bez linku w zamówieniach Allegro przycisk „+ Link Amazon” dopisuje link w Wystawiarce (17.12.2026). Nic nie idzie do Allegro; istniejącego linku nie nadpisuje (zmiana w rejestrze ofert). Pod ofertą linia: przyciski Amazon, status i czas wysyłki oferty w Allegro (według Wystawiarki) oraz dostępność, termin dostawy i czas ostatniego odczytu amazon.pl; przycisk „Odśwież cenę” (odczyt amazon.pl teraz, jak „Odśwież” w rejestrze) oraz sprawy z „Wymaga akcji” z przyciskiem „Zobacz i zatwierdź”, który otwiera okienko Alertów tylko tej oferty (/alerts?offer=, na koncie oferty); zatwierdzenie tymi samymi oknami co w Alertach; działa też w zamówieniach z allegro.cz/.sk/.hu (rozpoznaje link „nr:”). Od 2.16.1 „Do koszyka” dodaje tyle sztuk, ile jest w zamówieniu („2x 39,99 zł”), wybierając je na liście „Ilość” na Amazonie; gdy tylu nie da się wybrać, nic nie klika i prosi o ręczne ustawienie. | POST `/api/extension/amazon-links`, `extension/allegro-orders.js`. |
| D27 | Czas wysyłki z Amazona liczony od daty dostawy (17.12.2026; zastępuje „1–2 dni → 1, 3 → 2, 4+ → tyle samo dni” z 11.12.2026): data dostawy w Allegro ma wypaść w dniu dostawy z Amazona. Czas wysyłki = dni robocze od dziś do dostawy z Amazona (bez weekendów i świąt ustawowych) minus 1 dzień roboczy przesyłki, najmniej 1 dzień; gdy Allegro nie ma takiej wartości (6, 8, 9… dni), w górę. Nadal tylko propozycja do zatwierdzenia w Alertach (D18). | `handlingTimeFor`, `isPolishHoliday` w `src/lib/amazonDelivery.ts`. |
| D28 | Proponowana cena nie kończy się na …0,99 (17.12.2026): gdy najniższa cena ,99 spełniająca próg wypada na …0,99 (np. 270,99 zł), proponujemy złotówkę mniej (269,99 zł), choć marża jest wtedy o włos poniżej progu. Taka cena …9,99 liczy się jako zgodna z progiem (bez alertu marży, pracownica może ją zatwierdzić), jeśli próg spełnia cena o 1 zł wyższa. Także 500,99 → 499,99 i 1000,99 → 999,99: wtedy 499,99 i 999,99 są zgodne, gdy 500,99 spełnia 15%, a 1000,99 10% (próg ceny o 1 zł wyższej). Zastępuje przykład „99,99 → 100,99” z sekcji 7 CLAUDE.md. | `stepDown99`, `meetsExactly` i `meetsThreshold` w `pricingCalculator.ts`, `lowestPrice99` w `priceSearch.ts`. |
| D29 | Link Amazon do wymiany (17.12.2026): gdy produkt jest niedostępny pod linkiem, a oferta stoi już na 4999,99 zł, Alerty pokazują „Link Amazon do wymiany” (w filtrze „Wymaga akcji”). Przycisk „Podaj nowy link” jest też przy „Produkt niedostępny na Amazonie” i „Brak ceny na amazon.pl”. Link zmienia się tylko w Wystawiarce (także w starych ofertach); stara cena i błąd karty przestają obowiązywać, a oferta idzie na początek kolejki odczytów. Nową cenę zatwierdza człowiek jak zwykle. | Typ `amazon_link` i pole `relink` w `alerts.ts` / `alertsServer.ts`, `RelinkButton` w `AlertsList.tsx`, `editOffer`. |
| D30 | Szybsze odczyty amazon.pl (17.12.2026, prośba Tomka): każda karta co około 2 h (było 6 h). Otwarta Wystawiarka czyta bez przerwy, dopóki są karty do odczytu, a komputery dzielą się kolejką: serwer zajmuje karty atomowo (zapis tylko, gdy nikt inny ich nie zajął). Błąd przeglądarki (karta, czas oczekiwania) nie jest „brakiem ceny”: ostatni wynik zostaje, a karta wraca do kolejki po ok. 20 min. Wtyczka 2.16.2 oddaje kartę bez ceny dopiero po pełnym wczytaniu strony i ponownym odczycie. | `claimChecks` w `amazonSources.ts`, `DeliveryRefresher`, `retryableReadError` w `priceRules.ts`, `importProduct` w `extension/worker.js`. |
| D31 | Oferta od razu aktywna (17.12.2026, decyzja Tomka; zastępuje D9): „Akceptuj” tworzy ofertę w Allegro i od razu wysyła polecenie ACTIVATE. Allegro aktywuje ją zwykle po 10–20 s: do ok. 12 s czekamy, dalej szkic ma status „Aktywacja w toku”, a gdy synchronizacja zobaczy ofertę jako aktywną, trigger w bazie przestawia szkic na „Aktywna”. Gdy Allegro zgłasza braki (GPSR) albo odrzuci aktywację, oferta zostaje nieaktywna z opisem przyczyny i przyciskiem „Wystaw w Allegro”. Akceptacja człowieka pozostaje warunkiem. | `activateOffer`, `publishCreated` w `offerPublisher.ts`, migracja `draft_active_from_offer`. |
| D32 | Link do produktu z dowolnego sklepu (17.12.2026, decyzja Tomka): w rejestrze ofert i w alercie „Podaj nowy link” źródłem zakupu może być amazon.pl, Empik, Media Expert, Allegro albo inny sklep z https. Wtyczka 2.17 (uprawnienie do wszystkich stron https) co 2 h czyta ze strony sklepu cenę (dane produktu JSON-LD albo meta), dostępność i linie z terminem dostawy; marża, propozycje cen i czas wysyłki liczą się tak samo jak dla Amazon. Brak ceny bez napisu o niedostępności to błąd odczytu, nie „brak produktu”. Gdy sklep nie podaje terminu dostawy, alert „Brak terminu dostawy” pozwala wybrać czas wysyłki ręcznie (zatwierdzenie wysyła go do Allegro; stara oferta wymaga tej samej zgody co zwykle). Szkice, wsady i karta produktu zostają przy Amazon. |
| D33 | Marka w opisie (17.12.2026, decyzja Tomka): marka produktu (np. Barbie) nie może być w tytule, ale może pojawić się w opisie (korzyści, FAQ, zawartość opakowania). Walidacja blokuje markę tylko w tytule; reguła dla AI jest dopisana w kodzie do zasad z message.txt, który zostaje oryginałem. Parametr marki w Allegro i specyfikacja bez pozycji „Marka” bez zmian. |
| D34 | Po czym Allegro łączy ofertę z katalogiem (17.12.2026): przy odmowie CATEGORY_MISMATCH/PARAMETER_MISMATCH Wystawiarka czyta rozpoznany produkt (metadata.existingProductId) i porównuje jego EAN z EAN szkicu. Ten sam EAN: komunikat jak dotąd (popraw EAN). Inny EAN: Allegro połączyło po zdjęciach lub nazwie, więc zmiana EAN nie pomoże; komunikat wskazuje produkt i każe zmienić kategorię (ten sam produkt) albo zdjęcia i tytuł (inny produkt). Po utworzeniu oferty szkic zapamiętuje rodzaj połączenia (po EAN, po zdjęciach, nowy produkt) i pokazuje go na liście szkiców. |

Otwarte: stawka opłaty Smart (D3).

---

## 8. Kolejność prac po akceptacji

1. E0 z kalkulatorem według D1 i D2.
2. E1 i E2 równolegle z przygotowaniem aplikacji Allegro po Waszej stronie (D8).
3. E3, potem demonstracja pierwszego przepływu na sandboxie dla obu kont.
4. E4, E5 i E8 mogą iść w dowolnej kolejności. E6 opiera się na odczycie linku (D5).
5. E7, E9, E10.

Po każdym etapie: wyniki testów, lista sprawdzonych wymagań z tabeli i link do preview.
