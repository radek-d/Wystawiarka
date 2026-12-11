# Specyfikacja techniczna: Pakiet poprawek z audytu + Automatyczna kolejka wystawiania z linków Amazon

**Data:** 2026-12-11  
**Gałąź robocza:** `local/audit-auto-queue` (wyłącznie lokalnie — zakaz `git push` do `origin`, aby wersja produkcyjna / komputer w pracy pozostały nietknięte do zakończenia testów lokalnych).

---

## 1. Kontekst i cel (Intent & Why)

Wystawiarka (na bazie gałęzi `claude/project-thread-4mw06d`) umożliwia ręczne tworzenie ofert Allegro w wieloetapowym kreatorze `/lister`, ale w codziennej pracy pojawiły się trzy bariery:
1. **Blokady zapytań do Amazon z serwerów Vercel:** endpoint `/api/amazon/import` odpytuje Amazon z adresów IP data-center, co regularnie kończy się blokadą HTTP 503.
2. **Zbyt duży udział ręcznego przeklikiwania kreatora przy pojedynczych ofertach:** użytkownik chce wrzucać listę linków Amazon do kolejki, w której system **samoczynnie** pobiera dane i zdjęcia, dobiera kategorię Allegro, generuje przez AI tytuł, 4 sekcje opisu, specyfikację, FAQ i parametry kategorii oraz wylicza cenę `X,99 zł` — tak aby człowiekowi przy każdej pozycji zostało wyłącznie:
   - **zatwierdzenie zdjęć**,
   - **zatwierdzenie (lub korekta) ceny**,
   - **wpisanie kodu EAN (GTIN)**,
   a następnie kliknięcie akceptacji tworzącej nieaktywną ofertę w Allegro.
3. **Luki bezpieczeństwa, błędy brzegowe i wąskie gardła wydajnościowe** wykryte w dwuetapowym audycie kodu (m.in. brak nagłówków CSP/HSTS, wyrocznia UUID w `offers/actions.ts`, nieatomowe `oauth_states`, obejście ścieżek `..` w zdjęciach, brak escapowania tagów XML w promptach AI, błąd precyzji IEEE-754 w `allegroParams.ts`, globalny `modelCache` w `chatgptClient.ts`, brak `React.cache()` i cache tokenów Allegro).

Wszystkie zmiany mają powstać **wyłącznie lokalnie** na osobnej gałęzi `local/audit-auto-queue`, tak aby Radek mógł je spokojnie przetestować na tym komputerze, podczas gdy GitHub (`origin`) i komputer w pracy zachowują dotychczasową wersję bez żadnych zmian.

---

## 2. Cele, zakres wyłączony i anty-cele

### Cele (Goals)
- **Izolacja zmian:** praca wyłącznie na lokalnej gałęzi `local/audit-auto-queue` (bez `git push`) oraz pełna kompatybilność wsteczna z istniejącym schematem Supabase (kod aplikacji działa nawet przed wgraniem nowej migracji SQL na wspólną bazę, a migracja SQL jest czysto addytywna i nie zmienia sygnatur istniejących RPC).
- **Wariant A dla Amazon (wtyczka `extension/` + mostek DOM):** kopia wtyczki `GaleriaAmazon` w katalogu `extension/` (oryginał `GaleriaAmazon-Chrome-2.8.3/` pozostaje nienaruszony zgodnie z `CLAUDE.md`), rozszerzona o odczyt ceny PLN, marki, bullet pointów i tabeli parametrów oraz mostek dla Wystawiarki (`localhost` + domeny `*.vercel.app`).
- **Automatyczny silnik AI obsługujący oba tryby:** pipeline kolejki (oraz kreator) automatycznie używa serwerowego **Claude API (`ANTHROPIC_API_KEY`)**, a gdy klucz nie jest skonfigurowany — automatycznie przełącza się na połączony **ChatGPT** (online OAuth jeśli skonfigurowany, w przeciwnym razie lokalny `chatgpt-helper` na `127.0.0.1:47615`) dla wszystkich trzech zadań AI: wybór kategorii, generowanie tytułu/opisu i mapowanie parametrów.
- **Automatyczna kolejka z linków + karta „Szybka weryfikacja (Zdjęcia + Cena + EAN)” w `/drafts`:** wklejenie listy linków Amazon tworzy szkice i automatycznie przeprowadza je przez wszystkie kroki przygotowania, a w kolejce `/drafts` udostępnia szybki panel 3 kroków (Zdjęcia, Cena, EAN) prowadzący wprost do akceptacji i utworzenia nieaktywnej oferty w Allegro.
- **Wdrożenie poprawek bezpieczeństwa, poprawności i optymalizacji z audytu** (aplikacja Next.js, pomocnik `tools/chatgpt-helper/helper.ts`, kopia wtyczki `extension/`, migracja utwardzająca SQL `supabase/migrations/`).

### Poza zakresem (Non-Goals)
- Płatne zewnętrzne API produktowe (Keepa API / PA-API) oraz harmonogram odświeżania cen Amazon 4× na dobę (etap E6 z `CLAUDE.md`).
- Automatyczna aktywacja oferty na aktywną (`ACTIVE`) bez osobnej decyzji — zgodnie z decyzją D9 i życzeniem użytkownika („nie zmieniaj nic”), akceptacja szkicu nadal tworzy **nieaktywną ofertę w Allegro (`CREATED_INACTIVE`)**.
- Wgrywanie zmian na zdalny GitHub (`origin`) lub zdalną produkcyjną bazę Supabase bez wyraźnego polecenia użytkownika.

### Anty-cele (Anti-Goals)
- **Zakaz omijania zabezpieczeń antybotowych / CAPTCHA:** ani serwer, ani wtyczka nie próbują rozwiązywać, przeklikiwać ani obchodzić bramek CAPTCHA / anti-bot Amazona. Gdy karta w przeglądarce nie udostępni DOM produktu, wtyczka natychmiast zwraca czytelny błąd dla tego linku, a kolejka oznacza pozycję do ręcznego sprawdzenia i przechodzi do następnego linku.
- **Zakaz łamania kompatybilności bazy ze środowiskiem w pracy:** żadnych zmian nazw/typów istniejących kolumn ani sygnatur istniejących funkcji RPC (`approve_draft`, `confirm_image_review`, `return_draft_for_fix`).

---

## 3. Ograniczenia (Constraints)

1. **Środowisko lokalne:** kod i testy (`npm test`, `npm run typecheck`, `npm run lint`) muszą przechodzić lokalnie na Node 24+ / Next.js 16.5.1 / React 19.3.1.
2. **Brak nowych tabel wymaganych przez kod TS:** stan przetwarzania pozycji w automatycznej kolejce jest zapisywany w istniejącej kolumnie `drafts.source_data` (pole `autoQueue`), a kod EAN trafia bezpośrednio do tablicy `drafts.parameters` jako parametr kategorii Allegro. Dzięki temu testowanie lokalne z `.env.local` podpiętym do istniejącej bazy Supabase działa od ręki i nie wpływa na komputer w pracy.
3. **Limity platformy:** pojedynczy upload zdjęcia ≤ 4 MB, maksymalnie 16 zdjęć na ofertę Allegro, tytuł oferty wielkimi literami ≤ 75 znaków, minimalna marża wg progów (20% / 15% / 10%) i minimalny zarobek na czysto ≥ 10 zł (`MIN_PROFIT_NET`).

---

## 4. Rozważane podejścia i podjęte decyzje (Approaches)

### Pobieranie danych z Amazon do kolejki
1. **Podejście A (Wybrane przez użytkownika):** Rozwinięcie własnej wtyczki Chrome w `extension/` o odczyt ceny PLN, marki i parametrów oraz mostek `postMessage` dla Wystawiarki. Kolejka najpierw próbuje odczytu serwerowego, a przy blokadzie (`BLOCKED` / `NETWORK` / `PARSE`) automatycznie pobiera dane przez otwartą w tle kartę Chrome wtyczki (sekwencyjnie, z odstępem między linkami). *Zaleta:* 0 zł kosztów zewnętrznych, pełne dane z żywego DOM i hi-res zdjęcia. *Kompromis:* wymaga otwartej karty Wystawiarki w Chrome z załadowaną wtyczką `extension/` podczas mielenia partii.
2. **Podejście B (Odrzucone na teraz):** Płatne Keepa API po stronie serwera. *Powód odrzucenia:* dodatkowy stały koszt miesięczny i czasem uboższe opisy niż na karcie produktu.

### Silnik AI w automatycznej kolejce
- **Decyzja użytkownika:** automatyczna obsługa **obu** silników bez ręcznego przełączania:
  1. Jeśli serwer ma skonfigurowany `ANTHROPIC_API_KEY` (`aiEnabled === true`) → wywołania idą bezpośrednio na serwer (Claude API).
  2. Jeśli `ANTHROPIC_API_KEY` nie jest ustawiony:
     - dla treści oferty: online ChatGPT OAuth (`chatgpt === 'ready'`), a w przeciwnym razie lokalny `chatgpt-helper` (`127.0.0.1:47615`, tryb `local_prepare` → `helperGenerate` → `local_result`);
     - dla rankingu kategorii i mapowania parametrów: lokalny `chatgpt-helper` (`local_prepare` → `helperGenerate` → `local_result`), a jeśli żaden silnik AI nie odpowiada przy wyborze kategorii — pierwszy liść zwrócony przez Allegro `/sale/matching-categories`.

---

## 5. Szczegółowy projekt techniczny

### Część 1: Wtyczka Chrome `extension/` i mostek Wystawiarki

Kopiujemy zawartość `GaleriaAmazon-Chrome-2.8.3/GaleriaAmazon/*` do `extension/` i wprowadzamy:
1. **`extension/manifest.json`:**
   - Content script mostka (`wystawiarka-bridge.js`, zastępujący/rozszerzający `mikiseller-bridge.js`) dopasowany do:
     - `http://localhost/*`, `http://127.0.0.1/*`, `https://*.vercel.app/*` (oraz zachowujący kompatybilność z `mikiseller-local-panel`).
2. **`extension/wystawiarka-bridge.js`:**
   - Aktywuje się na stronach posiadających `<meta name="wystawiarka-panel">` (dodany w `src/app/layout.tsx`) lub `<meta name="mikiseller-local-panel">`.
   - Ustawia `document.documentElement.dataset.wystawiarkaExtension = 'ready'` i emituje zdarzenie `CustomEvent('wystawiarka-extension-ready')`.
   - Nasłuchuje `window.postMessage` z `event.source === window && event.origin === location.origin`:
     - `type: 'wystawiarka-amazon-ping'` → odpowiada `{ type: 'wystawiarka-amazon-pong' }`;
     - `type: 'wystawiarka-amazon-import'`, `{ id, url }` → przekazuje do `worker.js` (`chrome.runtime.sendMessage({ type: 'wystawiarka-import-product', url })`) i odsyła `{ type: 'wystawiarka-amazon-result', id, result }`.
3. **`extension/worker.js`:**
   - Przyjmuje `wystawiarka-import-product` wyłącznie od własnego `sender.id === chrome.runtime.id`, `sender.frameId === 0` i dozwolonego URL nadawcy (`http://localhost(:port)/...`, `http://127.0.0.1(:port)/...`, `https://*.vercel.app/...`).
   - Sekwencyjna kolejka (mutex w workerze), aby równoległe wywołania nigdy nie otwierały wielu kart naraz; po zamknięciu karty krótki odstęp (np. 1,2 s).
   - `amazonLinks.page(raw)` dla importu z kolejki akceptuje wyłącznie bezpośrednie domeny `amazon.*` z ASIN (odrzuca otwarte skracacze `amzn.to` / `a.co`).
   - Jeśli po 30 próbach (ok. 20 s) DOM karty nie zwraca `#productTitle` (np. oferta nie istnieje lub Amazon wyświetlił stronę blokady), zamyka kartę i zwraca błąd bez podejmowania jakichkolwiek prób interakcji ze stroną.
4. **`extension/gallery.js` (`readAmazonProduct`):**
   - Zwraca ustrukturyzowany obiekt zgodny z `AmazonProduct`:
     - `title`, `brand` (z `#bylineInfo` oczyszczonego z „Marka: / Visit the … Store”),
     - `bullets` (tablica punktów z `#feature-bullets li .a-list-item`),
     - `description` (tekst z `#productDescription`),
     - `specs` (pary `{ name, value }[]` z tabel `#productOverview_feature_div tr`, `#productDetails_techSpec_section_1 tr`, `#productDetails_techSpec_section_2 tr`, `#productFactsDesktop_feature_div tr` oraz `#detailBullets_feature_div li`),
     - `priceText` ( surowy tekst z `#corePriceDisplay_desktop_feature_div .a-offscreen`, `#corePrice_feature_div .a-offscreen`, `#apex_desktop .a-offscreen` — parsowany w aplikacji przez istniejące `parsePrice()`),
     - `asin`, `url`, `photos` (kandydaci hi-res do 40 zdjęć).
5. **Poprawki z audytu we wtyczce (`extension/editor.js`, `extension/manual-fill.js`):**
   - `editor.js`: wymuszenie niepustego i zweryfikowanego `event.origin` należącego do domen Amazon (lub `http://127.0.0.1` w trybie lokalnym) — usunięcie błędu `document.referrer && ...`, który pomijał weryfikację przy pustym `referrer`, oraz zastąpienie `postMessage(..., "*")` konkretnym `targetOrigin`.
   - `manual-fill.js`: przepisanie pętli BFS bez alokacji tablic w `neighbors(i)`.

### Część 2: Ujednolicenie automatycznego AI (Claude API + ChatGPT)

1. **`/api/ai/suggest-categories/route.ts`:**
   - Dodanie trybów `mode: 'claude' | 'chatgpt' | 'local_prepare' | 'local_result' | 'none'` (domyślnie `'claude'`, przy braku `ANTHROPIC_API_KEY` i `mode === 'claude'` zwraca jak dotąd listę z Allegro z `ai: false`).
   - Obsługa `local_prepare` / `local_result` (przez `acceptLocalOutput` z `chatgptClient.ts`, identycznie jak w `suggest-parameters`) oraz `chatgpt` (online ChatGPT OAuth, jeśli skonfigurowany).
   - Deduplikacja `output.ranking` po `Set` identyfikatorów i escapowanie tagów `</?produkt>`.
2. **`/api/ai/suggest-parameters/route.ts` i `/api/ai/generate-offer/route.ts`:**
   - Dodanie obsługi `mode: 'chatgpt'` również w `suggest-parameters` (gdy online ChatGPT OAuth jest aktywny).
   - Escapowanie zamykających znaczników XML (`</?dane_produktu>`, `</?produkt>`) we wszystkich promptach AI.
   - Deterministyczny pre-fill oczywistych parametrów przed/obok AI (`src/lib/autoParams.ts`): automatyczne ustawienie parametru `Stan` → `Nowy` (jeśli kategoria ma słownik ze stanem „Nowy”) oraz `Marka` (dopasowanie `facts.brand` do słownika marki kategorii lub pola tekstowego, albo wartość „inna / bez marki” gdy brak marki w źródle — tylko gdy jednoznaczne), bez nadpisywania wartości użytkownika.
3. **Wspólny klient AI po stronie przeglądarki (`src/lib/autoAiClient.ts`):**
   - Jedna funkcja dla każdego z 3 zadań (`autoSelectCategory`, `autoGenerateOffer`, `autoSuggestParameters`), która sama wybiera silnik w kolejności:
     1) `ANTHROPIC_API_KEY` (`aiEnabled`),
     2) online ChatGPT OAuth (`chatgpt === 'ready'`),
     3) lokalny `chatgpt-helper` (`helper.state === 'connected' && helper.planUsage`),
     a dla kategorii ma rezerwę bez AI (pierwsza kategoria liścia z `/sale/matching-categories`).

### Część 3: Automatyczna kolejka z linków + Szybka weryfikacja (Zdjęcia + Cena + EAN)

1. **Endpoint zapisu danych z wtyczki / kolejki (`/api/amazon/import/route.ts`):**
   - Oprócz dotychczasowego `{ url, fetch }` przyjmuje opcjonalne `{ url, extensionProduct }` (zwalidowane rygorystycznym schematem Zod: limity długości pól, normalizacja URL Amazon, filtrowanie adresów zdjęć wyłącznie do `AMAZON_IMAGE_HOSTS`, parsowanie ceny przez `parsePrice()`). Pozwala też od razu utworzyć/zaktualizować szkic roboczy lub zwrócić znormalizowany `AmazonProduct` + powiązane oferty.
2. **Masowy upload zdjęć z galerii Amazon do szkicu (`POST /api/drafts/[id]/images`):**
   - Dodanie obsługi `{ sourceUrls: string[] }` (1–10 adresów z `AMAZON_IMAGE_HOSTS`) w jednym wywołaniu (pobieranie z limitem rozmiaru strumienia, normalizacja `sharp` z ograniczoną równoległością 3, respektowanie limitu maks. 16 zdjęć w szkicu), aby szkic z kolejki w kilka sekund dostawał gotowy zestaw np. do 8 pierwszych zdjęć hi-res (pomijając miniatury < 300×300 px bez przerywania całej partii).
3. **Panel dodawania i przetwarzania partii linków w `/drafts` (`src/app/(app)/drafts/AutoQueuePanel.tsx`):**
   - Pole `Textarea` na wklejenie listy linków Amazon (po jednym w wierszu; deduplikacja po ASIN, wyraźne wskazanie konta docelowego `Mikiseller` / `Tomify` oraz aktywnego silnika AI i statusu wtyczki `extension/`).
   - Kliknięcie **„Dodaj do kolejki i przygotuj oferty”**:
     1) Tworzy dla każdego poprawnego linku szkic `DRAFT` na wybranym koncie (ze stanem `source_data.autoQueue = { state: 'queued', step: 'W kolejce' }`), dzięki czemu lista od razu zapisuje się w bazie i każdy wiersz ma stały `draft_id`.
     2) Orkiestrator kolejki przetwarza szkice po kolei z żywym paskiem postępu przy każdym wierszu:
        - **Krok 1 (Amazon):** `/api/amazon/import` → jeśli `importError` (`BLOCKED` / `NETWORK` / `PARSE`) i wtyczka `extension/` jest dostępna, wywołuje mostek wtyczki, odbiera dane z DOM i przekazuje `extensionProduct`. Wymaga ceny w PLN (zgodnie z D6; brak ceny PLN zapisuje szkic ze wskazaniem braku kosztu zakupu do ręcznego wpisania).
        - **Krok 2 (Zdjęcia):** automatycznie wgrywa do 8 pierwszych zdjęć hi-res z galerii Amazon do `draft_images`.
        - **Krok 3 (Kategoria):** dobiera najlepszą kategorię liścia (`autoSelectCategory`) i zapisuje `category_confirmed: true`.
        - **Krok 4 (Treść + Parametry):** równolegle uruchamia `autoGenerateOffer` (tytuł, 4 sekcje korzyści, specyfikacja, FAQ) oraz `autoSuggestParameters` (+ auto-dopasowanie `Stan: Nowy` i `Marka`).
        - **Krok 5 (Cena `,99` i zapis):** wywołuje `saveDraft` z wyliczoną przez `/api/allegro/commission` (`suggest: true`) najniższą opłacalną ceną `X,99 zł` i ustawia status `PENDING_APPROVAL` (`source_data.autoQueue = { state: 'ready' }`).
     3) Błąd na pojedynczym linku zapisuje czytelny komunikat w `source_data.autoQueue.error` / `last_error` i przycisk **„Ponów ten link”** (na tym samym `draft_id`), nie zatrzymując pozostałych pozycji.
4. **Karta „Szybka weryfikacja (Zdjęcia + Cena + EAN)” w `DraftsQueue.tsx` (`QuickReviewCard.tsx`):**
   - Dla każdego szkicu w zakładce **„Do decyzji”** (oraz przygotowanego przez kolejkę) udostępnia rozwijany/wbudowany panel szybkiego zatwierdzenia zawierający dokładnie 3 elementy wymagane przez użytkownika:
     1) **Zdjęcia:** siatka miniatur `draft_images` szkicu z przyciskami: ustaw jako główne (★), usuń (✕), otwórz gumkę napisów (`ImageEditor`, ładowany dynamicznie) oraz przyciskiem **„Zatwierdź zdjęcia”** (wołającym `confirmImages(draftId, imageSetVersion)`).
     2) **Cena i marża:** podgląd kosztu Amazon, prowizji Allegro, zysku na czysto i marży + pole szybkiej edycji ceny sprzedaży brutto `PLN` (z przeliczeniem i zapisem nowej migawki `calculation` na serwerze).
     3) **Kod EAN (GTIN):** pole tekstowe na wierzchu z walidacją formatu i cyfry kontrolnej GTIN (8 / 12 / 13 / 14 cyfr). Wpisanie i zapisanie EAN wykonuje szybką Server Action `setDraftQuickFields(draftId, { ean, priceGross })`, która pobiera definicję parametru EAN/GTIN dla kategorii szkicu (`id === '225693'` lub nazwa `EAN` / `GTIN`), waliduje przez `checkParam`, aktualizuje `drafts.parameters` (oraz `price_gross` + `calculation`, jeśli zmieniono cenę) i zwraca świeży `updated_at`.
   - Gdy zdjęcia są zatwierdzone, cena spełnia wymogi (lub jest zapisana z kalkulacją), a wymagane parametry (w tym EAN, jeśli wymagany w kategorii lub wpisany) są kompletne, przycisk **„Akceptuj i utwórz w Allegro”** od razu wywołuje istniejące `approveDrafts` i tworzy nieaktywną ofertę w Allegro.

### Część 4: Poprawki bezpieczeństwa z audytu

1. **Aplikacja Next.js i API:**
   - `next.config.ts`: nagłówki bezpieczeństwa dla wszystkich tras (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Strict-Transport-Security` na produkcji oraz `Content-Security-Policy` dopuszczające zasoby własne, Supabase, obrazy HTTPS/`blob:`/`data:` oraz `connect-src` do `http://127.0.0.1:47615` dla `chatgpt-helper`).
   - `src/app/(app)/offers/actions.ts`: `requireSession()` wywoływane **przed** jakimkolwiek zapytaniem `supabaseAdmin()` w `removeOffer`, `loadOfferForEdit` i `editOffer`; wymóg `s.fullAccess` dla `acceptBelowThreshold: true` przy edycji ceny żywej oferty.
   - `src/app/(app)/drafts/actions.ts` (`deleteDraft`): walidacja ścieżek regexem `^[0-9a-f-]+/[0-9a-f-]+/[0-9a-f-]+\.jpg$` (brak `..`) i usuwanie przez `sb.storage` zamiast `supabaseAdmin().storage`.
   - `src/lib/allegroClient.ts` i `src/lib/chatgptClient.ts`: atomowe zużycie OAuth `state` jednym zapytaniem `delete().eq('state', state).eq('user_id', userId).select('*').maybeSingle()`; weryfikacja dostępu użytkownika do `st.allegro_account_id` w callbacku Allegro; `AbortSignal.timeout` na wszystkich `fetch` do Allegro i OpenAI; weryfikacja `https://auth.openai.com` przed wysłaniem `refresh_token` na `revocation_endpoint`.
   - `src/app/actions.ts`: `secure: process.env.NODE_ENV === 'production'` na ciasteczku `wys_account`.
   - `src/lib/amazonSource.ts` i `/api/drafts/[id]/images/route.ts`: bezpieczne dekodowanie encji HTML (`codePoint <= 0x10FFFF` bez `RangeError`), limit rozmiaru pobieranego strumienia bajtów przed zbuforowaniem w RAM, walidacja `parent` (`/^\d{1,12}$/`) i limit długości `q` w `/api/allegro/categories` i `src/lib/offers.ts`.
   - `src/lib/offerPublisher.ts`: bezpieczne parsowanie względnego i bezwzględnego nagłówka `Location` (`new URL(location, hosts(...).api)`) z weryfikacją prefiksu `/sale/`; rozszerzenie `validateOfferContent` o blokadę zewnętrznych URL-i (`https?://`, `www.`) i adresów e-mail w treści opisu Allegro.
   - Komponenty UI: pomocnik `safeHttpsUrl()` dla linków zewnętrznych (`amazonUrl`, `manageUsageUrl`), mapowanie/oczyszczanie komunikatów błędów Server Actions (`team/actions.ts`, `drafts/actions.ts`, `lister/actions.ts`), walidacja `NEXT_PUBLIC_APP_URL` i `z.uuid()` w `team/actions.ts`.
   - `.gitignore` + `.env.example`: odblokowanie `!.env.example` i dodanie wzorcowego pliku zmiennych bez sekretów; aktualizacja `package-lock.json` (`npm audit fix` dla `GHSA-mrhx-c7xc-m3w5` oraz przeniesienie `shadcn` do `devDependencies`).
2. ** Pomocnik `tools/chatgpt-helper/helper.ts`:**
   - Usunięcie refleksji obcego `Origin` z `Access-Control-Allow-Origin` / `Access-Control-Allow-Private-Network` w `/status` (brak fingerprintingu z obcych stron WWW), obsługa `SyntaxError` w `readBody` jako HTTP 400, dodanie `AbortSignal.timeout` do `/models` i weryfikacji hosta `revocation_endpoint`.
3. **Addytywna migracja SQL (`supabase/migrations/20261211020000_security_and_perf_hardening.sql`):**
   - Kompatybilna wstecznie (nie zmienia żadnych sygnatur RPC):
     - `CHECK (amazon_url is null or amazon_url ~ '^https://')` na `drafts` i `offers`, limity `pg_column_size` na JSONB w `drafts`,
     - zaostrzenie `private.guard_image_write()` (ścisły regex UUID bez `..`),
     - dołączenie `team_memberships` w `private.storage_account_ok()`, dodanie `WITH CHECK` do `images_storage_update` oraz usunięcie bezpośredniego klienckiego `INSERT` do `storage.objects`? **Uwaga kompatybilności:** aktualny endpoint `/api/drafts/[id]/images/route.ts` na komputerze w pracy wgrywa pliki przez `sb.storage` (jako `authenticated`), więc **zostawiamy `images_storage_insert` aktywne**, ale uszczelniamy `storage_account_ok()` wzorcem `^[0-9a-f-]+/[0-9a-f-]+/[0-9a-f-]+\.jpg$` bez `..`, aby nie zepsuć uploadu na komputerze w pracy po ewentualnym wgraniu migracji!
     - blokada zmiany `profiles.email` przez zwykłego użytkownika, trigger chroniący przed usunięciem/degradacją ostatniego `manager`/`admin`,
     - rozbicie polityk `memberships_admin`, `access_admin`, `defaults_admin` na `INSERT`/`UPDATE`/`DELETE` (eliminacja `multiple_permissive_policies`),
     - brakujące indeksy (`pg_trgm` na `offers.title`, indeksy na `offers`, `image_reviews`, `work_events`, `allegro_operations`, `approvals`, `account_access`),
     - bezpieczne rzutowanie numeryczne w `private.calculation_matches()` oraz `FOR UPDATE` i unikalne nazwy sekretów w `private.store_allegro_tokens`.

### Część 5: Optymalizacje wydajności i poprawki stabilności z audytu

- **`React.cache()`** na `getSession()`, `getWorkspace()` i `pricingSettings()` + singleton `supabaseAdmin()` + równoległe pobieranie w `lister/page.tsx` + `Map` i lżejsze zapytanie w `drafts/page.tsx` (`export const maxDuration = 300`).
- **Krótki cache TTL w pamięci `allegroClient.ts`** dla wiersza `allegro_accounts` (60 s) i odszyfrowanego `access_token` (do `expires_at - 120s`, z natychmiastowym unieważnieniem po 401) oraz cache definicji kategorii/parametrów Allegro (5 min).
- **Cache modeli per użytkownik w `chatgptClient.ts`** (`Map<userId, { model, exp }>`) zamiast globalnego `let modelCache`.
- **Równoległy upload zdjęć do Allegro (współbieżność 4) z zapisem i reużyciem `draft_images.allegro_url`** w `offerPublisher.ts` (czyszczenie `allegro_url: null` przy obrocie/podmianie zdjęcia).
- **Poprawka IEEE-754 w `allegroParams.ts`** (precyzja części ułamkowej bez błędów typu `1.15 * 100`), naprawa `PATCH` reorder/rotate i limitu 16 zdjęć w `/api/drafts/[id]/images/route.ts`, dzierżawa współbieżności i limit iteracji `newestEventId` w `allegroImport.ts`.
- **Optymalizacje JS/React:** zero-alokacyjna pętla w `src/lib/maskFill.ts`, modułowy singleton `Intl.NumberFormat` w `pricingCalculator.ts`, dynamiczny import `ImageEditor` (`next/dynamic`), deduplikacja `useHelperStatus` i wywołań prowizji w `LiveMarginPanel`, poprawka klucza formularza filtrów `OfferFilters`.

---

## 6. Decyzje pozostawione implementatorowi (Left to Builder)

- Dokładny układ wizualny (Tailwind / shadcn) komponentów `AutoQueuePanel` i `QuickReviewCard`, z zachowaniem płaskiej palety i konwencji z `globals.css` oraz `DraftsQueue.tsx`.
- Dobór czasu odstępu między kolejnymi kartami we wtyczce `extension/worker.js` (1–1,5 s) i limitu domyślnej liczby automatycznie wgrywanych zdjęć z galerii Amazon (8 zdjęć, z możliwością dołożenia pozostałych z `source_data.images` w podglądzie).
- Szczegóły implementacji pomocnika walidacji sumy kontrolnej GTIN-8/12/13/14 (standardowy algorytm modulo 10 GS1).
