# Allegro–Amazon Command Center

## Instrukcje dla Claude Code przed rozpoczęciem pracy

1. **Najpierw przeczytaj całą specyfikację i przejrzyj materiały z sekcji 3.** Sprawdź stan katalogu, istniejący kod wtyczki oraz dostępne skille. Rozpisz wymagania na zadania i odhaczaj je podczas realizacji.
2. **Przed implementacją przygotuj i pokaż użytkownikowi dokładny plan działania.** Powiąż każde wymaganie z etapem, ekranem lub procesem, potrzebnymi danymi i integracjami, rolą użytkownika oraz testem odbioru. Uwzględnij kolejność i zależności, dane dla obu kont Allegro, harmonogram, powiadomienia i ręczne zatwierdzanie. Zaplanuj od razu, jak sprawdzisz pełny przepływ od importu do zaakceptowanej zmiany w Allegro.
3. **Zapytaj użytkownika, jeśli czegoś brakuje lub wymaganie ma kilka istotnych interpretacji.** Wskaż konkretną decyzję i jej wpływ na działanie systemu. Zaczekaj na odpowiedź przed wdrożeniem tej części i w tym czasie kontynuuj zadania niezależne. Gdy pojawi się nowa uwaga, dopisz ją do planu i kryteriów odbioru.
4. **Zaprojektuj czytelny interfejs.** Sprawdź, czy w kluczowych widokach użytkownik widzi konto, status, brakujące dane i następne działanie. Dopilnuj spójnych formularzy, tabel, widoków mobilnych i ekranów potwierdzeń. Przed odbiorem przejdź w przeglądarce przez ścieżki pracownicy, szefostwa i administratora.
5. **Korzystaj z zainstalowanych skilli do testowania, przeglądu interfejsu i weryfikacji integracji, gdy pasują do danego zadania.** Sprawdź dostępne skille przy planowaniu. Uzupełnij ich użycie testami obliczeń, integracji i pełnych przepływów na danych testowych. Przetestuj także błędy API, ponowienia, brak uprawnień i zmianę danych w trakcie akceptacji. Przed zakończeniem porównaj działającą aplikację z listą wymagań i podaj wyniki testów oraz elementy wymagające dalszego sprawdzenia.

## 1. Cel projektu

Zbuduj firmową aplikację webową do półautomatycznego wystawiania i zarządzania ofertami Allegro na podstawie produktów Amazon. Panel ma pięć imiennych kont użytkowników i obsługuje dwa konta sprzedawcy, **Tomify** i **Movimento**, każde z własną aplikacją zarejestrowaną w Allegro. Połącz istniejącą wtyczkę Chrome, bazę Supabase, generator treści oparty o Claude API oraz dwukierunkową synchronizację z Allegro REST API. Repricer ma wyliczać propozycje cen, a każdą zmianę ceny zatwierdza uprawniony człowiek zgodnie z zasadami z sekcji 5.

Pierwszy działający proces prowadzi od wklejenia linku Amazon lub opisu produktu przez edycję zdjęć, wybór kategorii i przeliczenie ceny do zapisania szkicu Allegro. Po zapisie pracownik widzi szkic w panelu, a baza przechowuje numer oferty wraz z linkiem Amazon.

Moduł wyszukiwania nisz ma pomagać pracownikom znaleźć produkty z popytem na Allegro i opłacalnym źródłem zakupu na Amazon. Każdy pracownik ma własną listę zapisanych produktów, z której może otworzyć kreator oferty.

## 2. Stack technologiczny

- **Aplikacja i backend** — Next.js App Router, TypeScript, Tailwind CSS i shadcn/ui. Wdrożenie na Vercel.
- **Tabele i wykresy** — TanStack Table do ofert i szkiców, Recharts do KPI i celów miesięcznych.
- **Baza, logowanie i aktualizacje** — Supabase PostgreSQL, Auth, Storage, Realtime i `@supabase/supabase-js`.
- **Import z Amazon** — istniejąca wtyczka Chrome Manifest V3 i jej edytor zdjęć. W katalogu `extension/` rozwijaj kopię wtyczki źródłowej.
- **AI** — `@anthropic-ai/sdk` po stronie serwera. Claude generuje tytuły i opisy sekcyjne, wybiera sugestie kategorii z listy Allegro, mapuje parametry na podstawie danych produktu i podsumowuje wyniki wyszukiwania nisz. Waliduj odpowiedzi względem schematów aplikacji i danych źródłowych.
- **Allegro** — Allegro REST API, dwie osobne aplikacje OAuth2 zarejestrowane w Allegro Developer Portal i odświeżanie tokenów po stronie serwera z użyciem aplikacji przypisanej do danego konta.

## 3. Materiały źródłowe w katalogu projektu

| Materiał | Zastosowanie |
| --- | --- |
| [Oryginalny prompt ofert](message.txt) | Reguły tworzenia tytułu, opisu, specyfikacji i FAQ. |
| [Wzór opisu](opiswzor.png) | Tytuł oraz cztery wiersze z obrazem po lewej i odpowiadającą treścią po prawej. |
| [Przykładowe zdjęcie produktu](81JfAS7hG4L._AC_SL1500_.png) | Sprawdzenie importu, edycji i podglądu zdjęć. |
| [Kalkulator ceny i marży](kalkulator%203%28Arkusz2%29.csv) | Odwzorowanie wyliczeń dla zakupu, sprzedaży, prowizji, przesyłki i marży. |
| [Wykaz prowizji Allegro](Za%C5%82%C4%85cznik%20nr%204%20od%202026-10-30.pdf) | Reguły prowizji i progi dla kategorii według taryfy od 30 października 2026 r. |
| [Kod wtyczki GaleriaAmazon](GaleriaAmazon-Chrome-2.8.3/GaleriaAmazon/) | Import zdjęć z kart Amazon oraz punkt wyjścia dla integracji i edytora. |

Oryginalne materiały zachowaj w katalogu projektu. Docelową strukturę poniżej utwórz podczas implementacji.

## 4. Nawigacja i wygląd

| Widok | Zawartość |
| --- | --- |
| `/` | Dashboard z kolejką **Wymaga Twojej uwagi**, celami miesięcznymi, sprzedażą, marżą planowaną i rozliczoną oraz propozycjami i historią zatwierdzonych zmian cen. Dashboard Radka i szefostwa obejmuje również wskaźniki sprawności pracy. Dane o sprzedaży i realizacji celu opieraj na odpowiednim źródle zamówień. |
| `/offers` | Rejestr ofert z wyszukiwaniem, filtrami i przypisywaniem linków Amazon. |
| `/products/[id]` | Wspólna karta wariantu produktu ze źródłami Amazon, zdjęciami i powiązanymi ofertami Tomify oraz Movimento. |
| `/offers/archive` | Archiwum wpisów z historią i podglądem stanu oferty Allegro oraz akcją przywrócenia wpisu do rejestru. Dostęp dla szefostwa i Radka. |
| `/orders` | Zamówienia wybranego konta, kalkulacja z chwili sprzedaży, rzeczywiste koszty, status rozliczenia i wyliczona marża. |
| `/drafts` | Tworzenie wsadów, postęp każdego produktu oraz kolejka szkiców z brakującymi polami, stanem ręcznego przeglądu i wysyłki do Allegro. |
| `/notifications` | Powiadomienia i propozycje zmian do zatwierdzenia, grupowane według powiązanych zdarzeń. Dzwonek w górnym pasku pokazuje liczbę nieprzeczytanych powiadomień dla wybranego konta Allegro. |
| `/lister` | Kreator na jednym ekranie. Na szerokim ekranie pokaż zdjęcia po lewej, formularz i opis w środku oraz kalkulator i działania po prawej. Na węższych ekranach zachowaj tę kolejność sekcji. |
| `/saved` | **Moja lista.** Prywatna lista produktów z amazon.pl: dodawanie wielu linków naraz, notatki, zaznaczanie i **Generuj oferty** na wybranym koncie. Zastępuje `/research` (decyzja w sekcji 6). |
| `/settings/defaults` | Połączenie Allegro, domyślne wysyłki, zwroty, dane GPSR i ustawienia marki lub katalogu oraz szablony kategorii dla wybranego konta. |
| `/settings/pricing` | Parametry kalkulatora, progi marży, konfiguracja repricera i cele miesięczne. |
| `/diagnostics` | Stan usług i harmonogramów, historia wykonań, błędy z przyczyną i następnym krokiem oraz ponawianie wybranych operacji. Widok dla szefostwa i administratora. |

Na etapie projektu ustal wspólną typografię, stany formularzy i czytelne oznaczenia statusów. Przy każdym nieuzupełnionym polu pokaż, czego brakuje. W tabeli ofert linki do Allegro i Amazon mają otwierać właściwe ogłoszenie lub kartę produktu. Rozróżnij tekstem sprawy oczekujące na decyzję, zatwierdzone i wykonane. Pokaż główne działania przy danych, których dotyczą, i sprawdź czytelność powiadomień i okien akceptacji na wąskim ekranie.

### Przełącznik dwóch kont Allegro

- Umieść w górnym pasku przełącznik **Tomify / Movimento** i wyraźnie pokaż bieżący wybór. Przełączenie zmienia asortyment, szkice, sprzedaż, KPI, cele, marże, historię zmian, ustawienia, logi repricera oraz alerty i ich liczniki. Zapytania do Supabase i subskrypcje Realtime korzystają z identyfikatora wybranego konta. W trakcie zmiany pokaż stan ładowania, aby dane poprzedniego konta nie pojawiały się pod nazwą następnego.
- Wybrane konto jest miejscem zapisu nowych szkiców i publikacji nowych ofert. Pokaż nazwę konta docelowego przy działaniach **Zapisz szkic** i **Publikuj**. Istniejący szkic i rozpoczęta publikacja pozostają przypisane do konta zapisanego przy ich utworzeniu, także po przełączeniu widoku lub podczas pracy w dwóch kartach przeglądarki.
- Każde konto sprzedawcy ma własną aplikację Allegro, dane klienta OAuth2, tokeny i stan połączenia. Po zmianie konta backend wykonuje operacje przy użyciu przypisanej do niego aplikacji i tokenów. Dla niepołączonego konta pokaż opcję jego autoryzacji.
- Konfiguruj reguły alertów osobno dla każdego konta. Do oceny niskiej marży stosuj progi z kalkulatora według ceny oferty. Alerty o niskiej marży, problemach z synchronizacją, wygasłej autoryzacji i działaniach repricera mają wskazywać konto i prowadzić do jego oferty lub ustawień.

### Wymaga Twojej uwagi

Pokaż na dashboardzie kolejkę spraw z wybranego konta. Uwzględnij szkice oczekujące na ręczny przegląd zdjęć, brakujące obowiązkowe dane, niepotwierdzoną kategorię, problemy z importem oraz oferty z marżą poniżej progu i propozycje cen wymagające decyzji. Pokaż przy każdej sprawie przyczynę, status, konto i przypisanego pracownika. Akcja przy wierszu ma otwierać właściwy szkic, pole formularza lub propozycję zmiany.

Przy problemie związanym z kosztem albo marżą pokaż **kwotę zagrożonego zysku** na sztukę. Wylicz ją jako dodatnią różnicę między zyskiem przy poprzednim potwierdzonym koszcie zakupu a aktualnym zyskiem, przy tej samej cenie sprzedaży. Jeśli aktualny wynik jest ujemny, pokaż osobno **przewidywaną stratę** jako kwotę straty na sztukę. Stosuj kalkulator z sekcji 7. Przy braku danych wejściowych wyświetl **Brak danych**. Dla obu kwot pokaż czas ostatniego odczytu.

### Alerty z działaniami

- Dla ofert powiązanych z Amazon wykrywaj istotną zmianę ceny zakupu, spadek marży poniżej progu i potwierdzoną utratę dostępności produktu. Pokaż poprzedni i bieżący koszt zakupu, datę odczytu, aktualną cenę Allegro i wpływ na marżę, o ile dane pozwalają ją obliczyć. Ponowny odczyt tej samej sytuacji aktualizuje istniejący alert.
- Grupuj alerty wynikające z tego samego zdarzenia, np. zmiany ceny jednego produktu na Amazon. Po rozwinięciu pokaż osobny wiersz dla każdej oferty z nazwą konta, kwotą zagrożonego zysku, przewidywaną stratą, propozycją ceny i stanem akceptacji. W obrębie wybranego konta pokazuj jego pozycje i licznik. Na pełnej liście powiadomień udostępnij filtr widoku obu kont wyłącznie użytkownikom z dostępem do Tomify i Movimento.
- Domyślne sortowanie alertów i kolejki spraw to **Od najnowszych**, według czasu ostatniego zdarzenia. Sortowania do wyboru obejmują **Od najstarszych**, **Największa przewidywana strata**, **Największy zagrożony zysk** i **Nazwa produktu A–Z**. Udostępnij filtry według konta, typu zdarzenia, stanu sprawy i odczytu. Do sortowania grup według kwoty użyj najwyższej dostępnej wartości z widocznych pozycji w grupie. Pozycje bez wyceny pokaż na końcu sortowania kwotowego. Kolejność wynika z wybranego sortowania, bez automatycznego przypisywania priorytetów alertom.
- **Powiadomienie o zbyt niskiej marży** zapisz od razu po udanym odczycie ceny Amazon i przeliczeniu marży dla aktualnej ceny Allegro. W tym samym przebiegu wylicz nową cenę Allegro z końcówką **,99** według sekcji 7. Pokaż w powiadomieniu nazwę i numer oferty, konto, koszt Amazon, aktualną i sugerowaną cenę Allegro, marżę przed i po zmianie oraz wymagany próg. Użytkownicy z dostępem do danego konta widzą nowe powiadomienie w dzwonku przez Supabase Realtime. Jeśli kalkulatorowi brakuje danych, pokaż w alercie, co trzeba uzupełnić.
- **Zaakceptuj zmianę ceny** jest dostępne bezpośrednio w alercie dla uprawnionej osoby. Przed zapisaniem pokaż ostateczną kwotę, ofertę i konto Allegro, którego dotyczy decyzja. Jeśli produkt ma potwierdzoną parę ofert, udostępnij checkbox z sekcji 5. Daj też możliwość poprawienia propozycji po przeliczeniu marży albo jej odrzucenia. Po zatwierdzeniu przekaż zmianę do Allegro i pokaż, czy platforma ją potwierdziła. Otworzenie i przeczytanie powiadomienia aktualizuje tylko stan odczytu.
- Zapisuj stan odczytu osobno dla każdego odbiorcy oraz stan decyzji osobno dla propozycji. Pierwsze wykrycie niskiej marży i dalsza zmiana kosztu, przy której marża wciąż jest za niska, mają być widoczne jako nieprzeczytane. Powtórzenie zadania z tą samą obserwacją zachowuje jeden alert. Po powrocie marży do progu oznacz sprawę jako rozwiązaną.
- **Zmień źródło Amazon** i **Wstrzymaj ofertę** z poziomu alertu otwierają podgląd zmiany do potwierdzenia przez szefostwo lub administratora. Gdy główne źródło zdrożeje, straci dostępność lub zostanie zakończone, pokaż zweryfikowane źródła zapasowe z aktualnym kosztem zakupu i przewidywaną marżą. Jednostkową zmianę ceny może zatwierdzić uprawniony pracownik. Każde działanie dotyczy konta przypisanego do oferty.
- Dla dawnych ofert zaimportowanych z Allegro, które nie mają linku Amazon, pomiń sprawdzanie źródła Amazon i alert o braku linku. Pozwól ręcznie dopisać link w rejestrze. Od przypisania linku oferta podlega odczytom i alertom na zwykłych zasadach.

### Wskaźniki pracy na dashboardzie Radka

Pokaż Radkowi i szefostwu widok **Sprawność pracy zespołu**, z zakresem dat i filtrem konta lub partii. Daj przejście od wskaźnika do listy szkiców i zdarzeń, z których wynikają liczby.

| Wskaźnik | Sposób liczenia |
| --- | --- |
| Czas od importu do publikacji | Mediana czasu od pierwszego importu lub ręcznego utworzenia szkicu do pierwszej publikacji potwierdzonej przez Allegro. Pokaż liczbę opublikowanych szkiców uwzględnionych w wyniku. |
| Najczęstsze przyczyny poprawek | Liczba szkiców zwróconych do poprawy według przyczyny, np. zdjęcia, kategoria, parametry lub cena. Zapisuj powód przy przekazaniu szkicu do poprawy. |
| Gotowe po pierwszym przeglądzie | Odsetek szkiców uznanych za gotowe przy pierwszym ręcznym przeglądzie wśród szkiców, które przeszły pierwszy przegląd. Zapisuj wynik tego przeglądu niezależnie od późniejszych poprawek. |

### Wspólna karta produktu dla Tomify i Movimento

- Powiąż oferty obu kont z jednym rekordem zweryfikowanego wariantu produktu, używając identyfikatora opisanego w sekcji 8. Pokaż nazwę, model, wariant, liczbę sztuk w opakowaniu i potwierdzone parametry, źródło główne i zapasowe Amazon, zdjęcia oraz historię cen i marż. Dla każdej powiązanej oferty pokaż osobno konto, numer, stan, bieżącą cenę, kategorię i przewidywaną marżę. Dane oferty pozostają widoczne zgodnie z uprawnieniami do jej konta.
- Z poziomu karty pozwól przygotować zmianę wspólnych danych, takich jak parametr lub zdjęcie. Pokaż, które oferty i pola mogłyby się zmienić, oraz pozwól wybrać zakres. Dla każdej oferty sprawdź reguły jej kategorii i ustawienia właściwego konta. Zmiany w aktywnych ofertach Allegro trafiają do zatwierdzenia przed wysłaniem. Zmianę ceny obsługuj przez istniejący mechanizm wyboru jednego lub obu kont. Nowy wariant produktu utwórz jako osobną kartę, aby zachować poprawne powiązania i historię zamówień.

### Archiwum ofert i przywracanie

- Akcja **Przenieś do archiwum** zapisuje wybraną wersję wpisu ofertowego i usuwa go z bieżącego widoku rejestru po potwierdzeniu przez szefostwo lub Radka. Zachowaj jego identyfikator, konto, numer Allegro, kartę produktu, linki Amazon, zdjęcia, historię zmian i zamówień, powód archiwizacji oraz wykonawcę i datę.
- W archiwum udostępnij wyszukiwanie i filtry według konta, nazwy produktu, numeru oferty i daty archiwizacji. Pokaż stan odczytany z Allegro. Archiwizacja zmienia widoczność wpisu w panelu. Jeśli oferta jest nadal aktywna w Allegro, zachowaj jej synchronizację i monitoring marży. Do wstrzymania lub zakończenia aktywnej oferty użyj osobnej, zatwierdzonej operacji Allegro.
- **Przywróć do rejestru** przywraca ten sam wpis, jego powiązania i historię na koncie źródłowym po potwierdzeniu przez szefostwo lub Radka. Przed przywróceniem porównaj zachowaną wersję z aktualnym stanem Allegro. Synchronizacja także podczas archiwizacji ma rozpoznawać wpis po koncie i numerze oferty. Jeśli oferta jest zakończona i użytkownik chce ją ponownie wystawić, przygotuj propozycję odpowiedniej operacji Allegro i wymagaj osobnego zatwierdzenia.

## 5. Proces tworzenia oferty

### Import danych i zdjęć

1. Po wklejeniu linku Amazon spróbuj uzupełnić tytuł, opis, parametry, cenę z walutą, ASIN i zdjęcia. Zapisz rynek oraz czas odczytu ceny. Jeżeli import nie jest możliwy, zaoferuj przeniesienie danych z otwartej karty przez wtyczkę albo ręczne wklejenie danych.
2. Przejrzyj istniejące `manifest.json`, `worker.js`, `gallery.js`, `panel.js`, `manual-fill.js`, `editor.html` i `editor.js`. Zachowaj wybór zdjęć, ich podgląd, pobieranie kopii, pracę z maską, rozjaśnianie, przywracanie oryginału, cofanie i ponawianie. W kreatorze dodaj kolejność zdjęć, zdjęcie główne, kadrowanie, obrót, edycję tła i upload z dysku.
3. Przekaż dane z wtyczki do `extension_intake` przez uwierzytelniony endpoint. Powiąż import z pracownikiem, zespołem i wybranym kontem Allegro. Wgraj wybrane oryginały oraz wersje po edycji do prywatnego Storage. Pozwól podmieniać zdjęcia samodzielnie przed wysłaniem na Allegro.

### Wsadowe szkice i ręczne dodawanie zdjęć

1. Pozwól wkleić listę linków Amazon lub zaznaczyć wiele produktów z prywatnej listy. Przed startem pokaż konto Allegro, na którym powstaną szkice. W tle przygotuj dane produktu, sugestie kategorii i parametrów, tytuł, opis oraz kalkulację ceny. Pokaż osobny postęp i wynik dla każdego produktu. Ponawiaj nieudane wiersze z zachowaniem identyfikatora danego szkicu.
2. Zdjęcia pobrane z Amazon trafiają do galerii do wyboru. Dla każdego nowego szkicu pracownik otwiera podgląd, ręcznie dodaje co najmniej jedno zdjęcie z galerii albo z dysku, układa zestaw zdjęć zgodnie z wymaganiami oferty i potwierdza jego przegląd. Zapisz, kto potwierdził zdjęcia i kiedy. Każda późniejsza zmiana zestawu zdjęć wymaga ponownego potwierdzenia.
3. Pracownice, szefostwo i administrator mogą zatwierdzać i publikować nowe oferty pojedynczo lub zbiorczo. Do publikacji kwalifikują się szkice z ręcznie dodanymi i sprawdzonymi zdjęciami oraz kompletem danych. Przed grupowym zatwierdzeniem pokaż listę gotowych szkiców, liczbę ofert i konto docelowe. Pola i zdjęcia do poprawy pokaż w kolejce **Wymaga Twojej uwagi**.

### Kategoria i parametry

1. **Podpowiedz kategorię** pobiera z Allegro krótką listę pasujących kategorii i przekazuje ją Claude’owi razem z tytułem i danymi produktu. Claude porządkuje dostępne propozycje i krótko uzasadnia wybór. Zweryfikuj identyfikatory i pokaż nazwę, ścieżkę oraz ID każdej sugestii. Pracownik zatwierdza kategorię lub wybiera ją ręcznie przez numer albo drzewo Allegro. **Decyzja Tomka z 15 grudnia 2026 r.:** kategoria wybrana przez AI i zweryfikowana w Allegro jest od razu zatwierdzona (w kreatorze i we wsadzie), a wybór ręczny z listy, numeru lub drzewa też oznacza zatwierdzenie. Pracownik może ją zmienić przyciskiem „Zmień”. EAN nigdy nie wskazuje kategorii: wynika ona z tytułu, opisu i rodzaju produktu. Gdy EAN należy w katalogu Allegro do produktu z innej kategorii, aplikacja prosi o poprawienie EAN i nie zmienia kategorii.
2. Po wyborze pobierz aktualne wymagania Allegro i zbuduj formularz na podstawie typów pól, wartości słownikowych, jednostek oraz warunków obowiązkowości. Sprawdź również wymagania katalogu produktów i dopasowanie istniejącego produktu, gdy występuje.
3. **Podpowiedz parametry** przekazuje Claude’owi dane produktu i definicje pól wybranej kategorii. Dla każdej sugestii zwróć identyfikator parametru, proponowaną wartość lub identyfikator słownikowy oraz fragment źródła, który ją potwierdza. Sprawdź typ, jednostkę, zakres i dopuszczalne wartości przed uzupełnieniem formularza. Zapisane ustawienia konta i pola już wpisane przez pracownika mają pierwszeństwo. Pola bez potwierdzonych danych pozostają do uzupełnienia. Po zmianie kategorii ponownie sprawdź parametry, wymagania katalogowe i prowizję.

### Domyślne dane sprzedawcy

Po autoryzacji odczytaj wartości z danego konta Allegro i zapisz ich identyfikatory wraz z widocznymi nazwami w ustawieniach tego konta. Wypełniaj nimi kolejne oferty i pozwól zmienić je dla konkretnego szkicu. Poniższe wartości dopasuj na koncie, na którym są dostępne. Dla drugiego konta wczytaj jego listy i pozwól zapisać osobne wartości domyślne.

| Pole | Wartość domyślna |
| --- | --- |
| Cennik dostawy | Dostawa Smart |
| Czas wysyłki | 24 godziny |
| Osoba odpowiedzialna | SUCCESS COURIER SL |
| Producent odpowiedzialny | zhouyuanxing |
| Warunki zwrotu | Zwroty |

Obsłuż także pozostałe wymagane dane oferty, takie jak stan, liczba sztuk, rynek, cena, dane bezpieczeństwa i powiązanie katalogowe, zależnie od wybranej kategorii. Gdy API nie zwróci listy ustawień, pokaż przy danym polu komunikat z przyczyną, np. wygasłą sesją, brakiem uprawnienia lub usuniętą wartością na koncie. Udostępnij ponowienie pobrania.

### Szablony według konta i kategorii

Pozwól zapisać osobny szablon dla pary konto Allegro i kategoria. Szablon może zawierać wysyłkę, zwroty, ustawienia GPSR oraz układ zdjęć i sekcji opisu. Po wyborze kategorii zastosuj najpierw wartości szablonu, a pozostałe ustawienia uzupełnij wartościami domyślnymi konta. Zachowaj ręcznie wpisane wartości także po zmianie kategorii. Potwierdź zgodność identyfikatorów z kontem i kategorią. Cechy konkretnego produktu, takie jak wymiary, pozostają oparte na jego danych, a minimalna marża wynika z tabeli progów w sekcji 7.

### Generowanie i podgląd treści

- Przekaż Claude’owi zasady z `message.txt` oraz oddzielnie zweryfikowane dane produktu. Fakty do oferty mają pochodzić z karty produktu lub danych dodanych przez pracownika. Jeśli materiał jest za krótki do rzetelnej oferty, pokaż prośbę o uzupełnienie.
- Użyj pól strukturalnych dla tytułu, czterech korzyści, specyfikacji, opcjonalnej zawartości opakowania i maksymalnie trzech pozycji FAQ. Zachowaj kolejność i reguły pięciu bloków z promptu. Tytuł ma do 75 znaków, jest pisany wielkimi literami i wskazuje produkt w pierwszych trzech słowach. Każda sekcja korzyści ma nagłówek z jednym emoji i co najmniej trzy zdania. Opis pomija odniesienia do Amazon, cenę, dostawę, oceny i marki zgodnie z promptem. **Decyzja Tomka z 17 grudnia 2026 r.:** marka (np. Barbie) może pojawić się w opisie, ale nigdy w tytule (D33 w docs/plan-projektu.md). Wymagane pole marki w Allegro obsłuż w formularzu parametrów na podstawie danych produktu.
- Zbuduj podgląd jak w `opiswzor.png`. Po tytule połącz pierwsze dwie korzyści z pierwszym zdjęciem, kolejne dwie z drugim, specyfikację z trzecim, a FAQ z czwartym. Daj możliwość przypisania zdjęć ręcznie i edycji treści. Do Allegro wyślij opis w formacie sekcji i elementów akceptowanym przez API.
- Wykrywaj wcześniej zapisany produkt po znormalizowanym linku Amazon albo parze rynek i ASIN. Pokaż pracownikowi powiązane oferty podczas tworzenia kolejnej.

#### Claude API i ręczne generowanie w Claude Chat

- **Generuj z Claude** uruchamia serwerowy endpoint `/api/ai/generate-offer`, który wywołuje Claude Messages API przez `@anthropic-ai/sdk`. Klucz z Claude Console ustaw jako `ANTHROPIC_API_KEY` w lokalnym `.env.local` i w zmiennych środowiskowych Vercel. Wybierz model konfiguracyjnie przez `ANTHROPIC_MODEL`. Sprawdź schemat odpowiedzi, limit tytułu i liczbę sekcji przed wstawieniem treści do kreatora. Pokaż błąd lub brak konfiguracji przy przycisku i zachowaj bieżącą pracę użytkownika. [Dokumentacja SDK](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/typescript), [Structured Outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- **Kopiuj prompt do Claude Chat** przygotowuje `message.txt` z danymi produktu. Pracownik wkleja je ręcznie do Claude Chat, a wynik wkleja z powrotem do kreatora. Rozpoznaj pięć bloków `writing`, sprawdź ich zgodność z zasadami oferty i pokaż podgląd przed wstawieniem do pól. Pozwól też wprowadzić treść do edytora ręcznie.
- Rozliczenie użycia API odbywa się w Claude Console. Claude Pro obejmuje korzystanie z czatu, a dla niektórych innych planów Anthropic oferuje osobne kredyty na użycie API. Do automatyzacji w tej aplikacji użyj klucza API, a tryb ręczny udostępnij także bez konfiguracji klucza. [Zasady rozliczeń Anthropic](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan)

#### Generowanie z planu ChatGPT (Sign in with ChatGPT)

- W **Ustawienia → Generowanie ofert** (`/settings/ai`) pracownik klika **Połącz konto ChatGPT**, przechodzi na oficjalny ekran logowania OpenAI i wraca do Wystawiarki. Pokaż status połączenia, przycisk **Odłącz** (unieważnia refresh token w OpenAI) oraz etykietę „Using ChatGPT plan” z linkiem **Manage usage** do `https://chatgpt.com/settings/usage`. Połączenie należy do użytkownika Supabase, a Supabase nadal obsługuje logowanie pracowników i uprawnienia.
- OAuth: `https://auth.openai.com/api/accounts/authorize` i `.../oauth/token`, PKCE S256, `resource=https://api.openai.com/v1`, zakresy `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`. Przed generowaniem sprawdź, czy przyznano `chatgpt.tokens.use.direct`. Access token żyje 1 h, refresh token 30 dni i rotuje przy odświeżeniu, więc odświeżanie serializuj na użytkownika. Tokeny trzymaj w Supabase Vault (`chatgpt_connections`), nie loguj ich i nie wysyłaj do przeglądarki.
- **Generuj z ChatGPT** w kreatorze wywołuje `POST https://api.openai.com/v1/responses` z tokenem użytkownika, `store: false`, `stream: true`, regułami z `message.txt` w `instructions` i danymi produktu w wiadomości. Odpowiedź waliduj tym samym schematem i regułami co wynik Claude, a następnie wstaw do edytowalnych pól szkicu. Pracownik sprawdza treść przed publikacją. Ograniczenia wersji Preview: bez `temperature`, `max_output_tokens`, `metadata`, wiadomości `system` i `previous_response_id`. `text.format` z `json_schema` i `strict: true` działa w trybie planu (potwierdzone w aplikacji Mikiseller).
- Błędy `429 subscription_sharing_usage_limit_exceeded`, `403 subscription_sharing_user_not_eligible` i `503 subscription_sharing_usage_unavailable` pokazuj przy przycisku z akcją **Manage usage**. OpenAI nie przełącza płatności samo, więc zostaw drogi zapasowe: Claude API i ręczny tryb Claude Chat.
- **Warunek dostępu (stan 10.12.2026, [dokumentacja](https://developers.openai.com/siwc)):** samodzielny dostęp do planu obejmuje aplikacje open source oraz lokalne projekty osobiste. Aplikacja hostowana na Vercelu jest aplikacją „remotely hosted” i wymaga zgody OpenAI. Kroki: wypełnić [formularz zainteresowania](https://openai.com/form/sign-in-with-chatgpt-interest/), po przyjęciu zarejestrować aplikację w [OAuth apps](https://platform.openai.com/oauth-apps) z dokładnym `https://<domena>/api/openai/oauth/callback`, wysłać ją do przeglądu (Submit for review), testować kontami z organizacji, a po statusie Ready to publish opublikować. Do tego czasu przycisk pokazuje brak konfiguracji. Wariant lokalny według oficjalnej dokumentacji: aplikacja open source uruchamiana przez pracownika na jego komputerze, rejestracja `client_id=dynamic_agent_client`, callback `http://127.0.0.1:<port>/auth/callback` oraz tokeny w lokalnym magazynie z uprawnieniami tylko dla właściciela. Nie używaj tokenów ani `client_id` aplikacji Codex.

#### Modele i budżet API

- Ustaw model konfigurowalnie. Jako punkt wyjścia użyj Sonnet do opisów i podsumowań nisz, a Haiku do sugerowania kategorii i parametrów. Model dla krótszych zadań ustaw przez `ANTHROPIC_FAST_MODEL` i sprawdź jakość na rzeczywistych ofertach.
- Wywołuj AI na żądanie użytkownika. Przy ponownej próbie identycznego zadania wykorzystaj już obliczoną odpowiedź, jeśli dane produktu, kategorie, reguły lub wyniki analizy są nadal takie same. Zapisuj liczbę tokenów według zadania i modelu, aby zweryfikować koszt po pierwszej partii ofert.
- Przykładowy miesięczny koszt według stawek z 9 grudnia 2026 r. to około 21–33 USD za 1000 ofert z tytułem, opisem, podpowiedziami kategorii i parametrów oraz 100 podsumowań nisz. Założenia w tokenach wejścia i wyjścia to 3–5 tys. i 1–1,5 tys. dla opisu w Sonnet 5.5, 8–12 tys. i 1–2 tys. łącznie dla kategorii i parametrów w Haiku 5.5 oraz 12–20 tys. i 1–2 tys. dla jednego podsumowania w Sonnet 5.5. Ponowienia i dłuższe dane zmienią koszt. Pula 100 USD Claude Max dotyczy użycia Claude API przez klucz z powiązanej organizacji Console. Usługi dostarczające dane rynkowe mają własne rozliczenie. [Cennik modeli](https://platform.claude.com/docs/en/about-claude/pricing), [Kredyty Claude Max](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)

### Szkic, akceptacja i publikacja

**Decyzja Tomka z 17 grudnia 2026 r.:** zaakceptowany szkic od razu wystawia aktywną ofertę w Allegro, bez osobnego kroku aktywacji (D31 w docs/plan-projektu.md).

Waliduj szkic w aplikacji oraz względem aktualnych wymagań Allegro. Zapis lokalny ma trafiać do kolejki `PENDING_APPROVAL` wybranego konta. Każde utworzenie oferty w Allegro, również nieaktywnej, i jej publikacja muszą wynikać z zaakceptowanego zakresu działania. Po nadaniu numeru oferty przez Allegro zapisz go razem z identyfikatorem konta i linkiem Amazon. Przy publikacji użyj konta przypisanego do szkicu i sprawdź po stronie serwera dostęp pracownika do tego konta oraz potwierdzenie ręcznego przeglądu zdjęć dla danej wersji nowego szkicu.

Przechowuj stan akceptacji w aplikacji oraz stan publikacji zgłoszony przez Allegro. Potwierdź wynik operacji asynchronicznej przed oznaczeniem oferty jako aktywnej. Ponowienie po przerwanym żądaniu powinno wznowić pracę na tym samym szkicu. Zapisuj powód błędu i pozwól wznowić edycję.

#### Kopia oferty na drugie konto

Udostępnij **Kopiuj na drugie konto Allegro** osobom z prawem tworzenia ofert na koncie docelowym. Przed skopiowaniem pokaż konto źródłowe i docelowe oraz ewentualną już powiązaną ofertę produktu na koncie docelowym. Utwórz nowy lokalny szkic z treścią, potwierdzonymi danymi produktu, powiązaniami Amazon i zdjęciami dostępnymi do wyboru. Zapisz identyfikator oferty źródłowej dla historii.

W nowym szkicu zweryfikuj kategorię i parametry, wczytaj ustawienia i szablon konta docelowego, dopasuj cennik, zwroty i dane GPSR po identyfikatorach tego konta oraz przelicz cenę i prowizję. Zastosuj zwykły proces ręcznego dodawania i przeglądania zdjęć oraz odrębne zatwierdzenie publikacji na koncie docelowym.

### Zatwierdzanie ważnych zmian

**Cena ustawiona ręcznie w Allegro (decyzja Tomka z 15 grudnia 2026 r.):** gdy cena w Allegro została zmieniona poza Wystawiarką, odświeżenie cen Amazon nie tworzy dla niej propozycji. W Alertach pojawia się pytanie, czy ją zostawić (zasady: D15 w docs/plan-projektu.md).

**Stary asortyment (decyzja Tomka z 10 grudnia 2026 r.):** oferty zaimportowane z Allegro, które nie powstały w Wystawiarce (bez szkicu), są tylko do odczytu. Ani aplikacja, ani zadania w tle, ani Claude podczas prac nie zmieniają ich w Allegro (cena, treść, parametry, GPSR, stan, usunięcie, zakończenie) bez osobnej, wyraźnej zgody użytkownika dla konkretnej oferty, egzekwowanej po stronie serwera. **Od 16 grudnia 2026 r.** taką zgodę może dać także pracownica: zmienia cenę starej oferty na tych samych zasadach co ceny ofert z Wystawiarki (tytuł, liczba sztuk, cena poniżej progu i usuwanie zostają dla szefostwa i administratora). Cenę i czas wysyłki z amazon.pl Wystawiarka tylko wylicza, a zmianę w Allegro zatwierdza człowiek w Alertach, tak samo w starych i nowych ofertach (D18 w docs/plan-projektu.md). W rejestrze ofert stary asortyment nie jest ładowany domyślnie — pojawia się tylko w wynikach wyszukiwania.

1. Automatyzacja pobiera dane, generuje szkice, wylicza propozycje i tworzy powiadomienia. Zmiany cen, utworzenie lub publikacja ofert w Allegro, wstrzymywanie i usuwanie ofert, zmiany zbiorcze oraz zmiana źródła zakupu istniejącej oferty wymagają wyraźnej akceptacji uprawnionego użytkownika przed wykonaniem. Zmiany ról, integracji i wspólnych reguł działania również wymagają potwierdzenia osoby uprawnionej do tych ustawień.
2. Przed zatwierdzeniem pokaż konto, ofertę lub liczbę ofert, przyczynę, stare i nowe wartości oraz przewidywany skutek. W decyzji zapisz kto, kiedy i jaki zakres zaakceptował. Sprowadź ręczną i wsadową edycję, alerty oraz wywołania w tle do tej samej reguły sprawdzanej w backendzie.
3. Przed wykonaniem sprawdź ponownie uprawnienia, konto i aktualność danych. Jeśli cena Allegro, koszt Amazon lub reguła prowizji zmieniły podstawę kalkulacji, wylicz nową propozycję i poproś o ponowną akceptację. Ponowienie techniczne tej samej zatwierdzonej operacji zachowuje jej identyfikator i zakres. W historii zapisz decyzję i wynik potwierdzony przez Allegro.

#### Zmiana ceny tego samego produktu na obu kontach

- W alercie i edytorze ceny pokaż domyślnie odznaczony checkbox **Zmień też cenę na drugim koncie**, jeśli użytkownik może aktualizować ceny na obu kontach i istnieje potwierdzona para ofert tego samego wariantu w Tomify i Movimento. Użyj powiązania produktu i wariantu. Przy wielu możliwych dopasowaniach poproś użytkownika o wybór i potwierdzenie konkretnej drugiej oferty.
- Po zaznaczeniu pokaż dwie oferty, ich konta, ceny bieżące, tę samą nową cenę oraz osobno przeliczoną prowizję i przewidywaną marżę każdej oferty. Wyraźnie pokaż, jeśli wspólna cena schodzi poniżej progu marży na jednym z kont. Jedno świadome zatwierdzenie obejmuje dokładnie te dwie pozycje i tę kwotę. Bez zaznaczenia zmiana ma zakres jednej oferty.
- Wyślij oba zatwierdzone żądania przy użyciu właściwych połączeń Allegro. Zapisz osobno wynik dla Tomify i Movimento. Przy częściowym powodzeniu pokaż, która cena została zmieniona, i umożliw ponowienie drugiego żądania po uzgodnieniu aktualnego stanu. Przy zmianie danych wpływających na wycenę zastosuj ponowną akceptację zmienionego zakresu.

## 6. Wyszukiwanie nisz i zapisane produkty

**Decyzja Tomka z 15 grudnia 2026 r.:** wyszukiwarka nisz i podsumowania nisz z AI są usunięte i nie należy ich budować. Wymagania poniżej oraz wzmianki o niszach w innych sekcjach dotyczą dawnego zakresu. Obowiązuje **Moja lista** (`/saved`): pracownik wkleja linki amazon.pl, zaznacza produkty i przyciskiem **Generuj oferty** wysyła je do automatycznej kolejki szkiców na wybranym koncie. Produkt, który ma już szkic na tym koncie, nie dostaje drugiego. Lista jest prywatna (RLS). Na tej samej stronie działa **agent**, który sam szuka produktów w podanych kategoriach amazon.pl (zasady: D14 w docs/plan-projektu.md).

### Wyszukiwarka nisz

1. Pozwól zacząć od frazy lub kategorii Allegro. Filtry obejmują rynek Amazon, przedział ceny zakupu i sprzedaży, minimalną szacowaną marżę oraz okres analizy. Grupuj wyniki według niszy, a w każdej pokaż konkretne produkty, jeśli ich dane są dostępne.
2. Oceniaj popyt na docelowym rynku Allegro, konkurencję, trend i sezonowość oraz szacowaną marżę. Jako sygnały popytu wykorzystuj potwierdzone dane sprzedażowe, gdy są dostępne, albo oznaczone wskaźniki pośrednie, takie jak trend wyszukiwań. Dla konkurencji pokazuj liczbę porównywalnych ofert i zakres cen. Dane Amazon służą do oceny źródła zakupu, dostępności, ceny i jej zmian. Porównuj zgodne warianty i liczebność opakowania.
3. Pokazuj przy metrykach źródło, okres i datę odczytu. Odróżniaj pomiary, szacunki i brak danych. Ranking ma wyjaśniać, które sygnały zadecydowały o pozycji wyniku. Marżę oblicz silnikiem z sekcji 7 dla wybranego konta, na podstawie ceny zakupu, waluty, kosztów i prowizji. Brak danych potrzebnych do obliczeń oznacz w wyniku.
4. W pierwszej wersji obsłuż dane sprzedaży dostępne dla własnych kont oraz import plików z danymi rynkowymi. Docelowo podłącz dostępne API lub dostawcę danych rynkowych, który udostępnia potrzebne metryki popytu i konkurencji. Wyświetlaj wyniki zależnie od zakresu faktycznie dostępnych danych.
5. **Podsumuj wyniki** przekazuje Claude’owi zestawienie produktów z aktualnych filtrów wraz z metrykami, źródłami i brakami danych. Pokaż wspólne cechy czołowych wyników, obiecujące nisze, powody wysokiej pozycji i dane wymagające sprawdzenia. Wnioski mają wskazywać wyniki i metryki, z których wynikają. Zachowaj ranking i liczby obliczone przez aplikację.

### Prywatna lista produktów

- Przycisk **Zapisz produkt** dodaje wynik wyszukiwania do listy użytkownika. Pozwól też dodać produkt ręcznie przez link Amazon. Zapisz nazwę, link, rynek, ASIN, kategorię lub niszę, ostatnią cenę i walutę, szacowaną cenę Allegro i marżę, źródła, datę analizy, notatkę oraz status pracy. Deduplikuj zapis według użytkownika i pary rynek oraz ASIN, a przy braku ASIN użyj znormalizowanego linku.
- Lista należy do zalogowanego użytkownika Supabase i jest dostępna po ponownym zalogowaniu oraz na innym urządzeniu. Przełączenie konta Allegro zachowuje listę użytkownika. Przeliczenia i akcja **Utwórz szkic** korzystają z aktualnie wybranego konta Allegro. Przy zapisanej kalkulacji pokaż konto, którego ustawień użyto.
- **Utwórz szkic** otwiera kreator z linkiem i zapisanymi danymi produktu. Odśwież cenę zakupu, potwierdź kategorię i przelicz marżę przed zapisaniem szkicu. Dalsza akceptacja i publikacja odbywają się w tym samym procesie co dla pozostałych szkiców.

## 7. Kalkulator i repricer

### Kalkulator cenowy

- Zaimplementuj logikę odtworzoną z [przekazanego kalkulatora CSV](kalkulator%203%28Arkusz2%29.csv). Użyj jednego silnika dla wycen i rozliczeń zamówień. Model zweryfikowano dla trzech zestawów cen z arkusza, w tym dla sprzedaży ze stratą.
- Wyliczaj prowizję z [załącznika z prowizjami Allegro](Za%C5%82%C4%85cznik%20nr%204%20od%202026-10-30.pdf), według rzeczywistej kategorii i końcowej ceny oferty. Zapisz wersję taryfy, datę obowiązywania, przedziały ceny, stawki i kwoty stałe zgodnie z regułą kategorii. Przy braku potwierdzonej reguły pokaż brak wyceny do chwili weryfikacji.
- Przeliczaj sugerowaną cenę po zmianie ceny zakupu, kategorii lub prowizji. Pokaż też wyliczoną marżę dla ceny wpisanej ręcznie. Pokazuj cenę, koszt zakupu, prowizję w złotych i procentach, zysk oraz marżę. Przy cenie zakupu w innej walucie zachowaj kwotę źródłową, kurs i czas jego ustalenia.
- **Koszt kuriera po stronie sprzedawcy wynosi 0 zł w uzgodnionym procesie.** Zakup na Amazon ma darmową dostawę, a przesyłkę Smart pokrywa Allegro lub kupujący. Dla tej konfiguracji używaj wariantu **Bez kuriera** w wycenie oferty, alertach i rozliczaniu zamówień. Pokazuj 0 zł jako przyjęty koszt w szczegółach kalkulacji.

| Końcowa cena oferty Allegro brutto | Minimalna marża według kalkulatora |
| --- | ---: |
| Od 0,00 zł do 499,99 zł | 20% |
| Od 500,00 zł do 999,99 zł | 15% |
| Od 1 000,00 zł | 10% |

Niezależnie od progu marży **zarobek na czysto musi wynosić co najmniej 10 zł na sztuce** (decyzja z 10 grudnia 2026 r.). Oferta z marżą powyżej progu, ale zarobkiem poniżej 10 zł, jest traktowana jak oferta poniżej progu w kreatorze, alertach i repricerze.

Przy sugerowaniu ceny wybierz najniższą dopuszczalną cenę z końcówką **,99**, która spełnia próg dla własnego przedziału oraz minimalny zarobek 10 zł. Sprawdź wszystkie przedziały, bo wysokość marży wymaganej od ceny i prowizja mogą zmienić się na ich granicach. Po dobraniu końcówki ponownie przelicz prowizję i marżę dla konkretnej kwoty. Na przykład, jeśli 99,99 zł nie osiąga wymaganego progu, sprawdź 100,99 zł z właściwą prowizją. Unikaj pełnych złotych w cenach sugerowanych. Do oceny zgodności użyj rzeczywistej marży z kalkulatora przed zaokrągleniem wyświetlanego procentu.

Zapisz wersję taryfy oraz dane wejściowe i wynik kalkulacji przy ofercie. Sprawdź zgodność z wynikami CSV, na progach prowizji oraz dla cen wokół 500 i 1 000 zł. Te same zasady obowiązują w kreatorze, widoku wyników nisz, alertach marży i repricerze.

#### Logika obliczeń potwierdzona w eksporcie CSV

1. Dla każdej z trzech kwot brutto, czyli sprzedaży, zakupu i prowizji, policz wartość netto przez podzielenie przez **1,23**. VAT dla każdej pozycji to jej kwota brutto minus netto.
2. VAT końcowy = VAT sprzedaży − VAT zakupu − VAT prowizji.
3. Zarobek przed podatkiem w wariancie bez kuriera = sprzedaż netto − zakup netto − prowizja netto − VAT końcowy.
4. Zarobek na czysto = zarobek przed podatkiem × **0,88**. Współczynnik 0,88 to zapisana w arkuszu „stała dochodowego”.
5. Marża = zarobek na czysto ÷ **cena sprzedaży brutto** × 100%. Zachowaj dokładność pośrednich obliczeń. Zaokrąglaj do dwóch miejsc przy prezentacji i używaj pełnej precyzji do porównania z progiem. Dla sprzedaży za zero pokaż brak podstawy do obliczenia marży.

| Zakup brutto | Sprzedaż brutto | Prowizja brutto | VAT końcowy | Zarobek przed podatkiem | Zarobek na czysto | Marża |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 300,00 zł | 480,00 zł | 91,00 zł | 16,64 zł | 55,72 zł | 49,03 zł | 10,21% |
| 86,00 zł | 60,00 zł | 13,00 zł | −7,29 zł | −24,41 zł | −21,48 zł | −35,81% |
| 400,00 zł | 600,00 zł | 33,00 zł | 31,23 zł | 104,54 zł | 92,00 zł | 15,33% |

**Decyzja D2 (docs/plan-projektu.md):** przy stracie (zarobek przed podatkiem < 0) nie stosujemy 0,88 — zarobek na czysto = zarobek przed podatkiem. Dla drugiego przypadku aplikacja pokazuje więc −24,41 zł i −40,69%, a nie wartości z arkusza. Przypadki odpowiadają wierszom CSV 3 i 5, 11 i 8 oraz 23 i 25. Odtworzone obliczenia są zgodne z 30 zapisanymi wartościami, w tym z rozbiciem VAT, zarobkiem przed podatkiem, zarobkiem na czysto i marżą. Pole **Kurier** jest puste w tych przykładach, a końcowe wyniki pochodzą z wierszy **Bez kuriera**. To wariant odpowiadający uzgodnionemu kosztowi 0 zł.

#### Marża rzeczywista na zamówieniu

- Dla każdej pozycji zamówienia zapisz pierwotną kalkulację i przypisane w chwili sprzedaży źródło Amazon. Pobierz rzeczywistą cenę sprzedaży i naliczoną prowizję z danych dostępnych dla konta Allegro. Koszt zakupu pobierz z udokumentowanych danych danego zakupu Amazon lub umożliw wpisanie kwoty z faktury lub potwierdzenia. Zapisz 0 zł kosztu kuriera dla uzgodnionej darmowej dostawy i Smart rozliczanego po stronie Allegro lub kupującego. Dla transakcji walutowej zachowaj kwotę źródłową i zastosowany kurs.
- Rozliczaj zamówienie tą samą formułą co w kalkulatorze, podstawiając rzeczywiste, potwierdzone kwoty. Do wyceny oferty i porównań stosuj prowizję z taryfy, a przy rozliczeniu zamówienia podstaw potwierdzoną kwotę prowizji. Pokaż zysk i marżę planowaną, zysk i marżę rozliczoną oraz różnicę w złotych i punktach procentowych. Aktualna cena Amazon jest obserwacją do przyszłych wycen, a rozliczenie zamówienia korzysta z ceny faktycznego zakupu.
- Przy brakującej cenie zakupu lub kwocie prowizji oznacz zamówienie jako oczekujące na rozliczenie. Jeśli w rozliczeniu pojawi się faktyczna opłata za dostawę obciążająca sprzedawcę, wykaż ją jako wyjątek do sprawdzenia przed oznaczeniem wyniku jako rozliczonego. Po aktualizacji potwierdzonych kosztów przechowuj historię zmian i przelicz wynik. Dashboard ma pokazywać liczbę zamówień jeszcze nierozliczonych obok wyniku zamówień rozliczonych.

#### Przywracanie ceny z historii

W historii oferty pokaż poprzednią i bieżącą cenę, powód zmiany, osobę zatwierdzającą oraz wynik Allegro. Akcja **Przywróć poprzednią cenę** przygotowuje nową propozycję opartą na wybranej, wcześniej potwierdzonej cenie z historii. Przelicz dla niej marżę i prowizję przy aktualnym koszcie zakupu. Pokaż ewentualne zejście poniżej progu, stare i nowe kwoty oraz właściwe konto Allegro. Zastosuj zwykłą ręczną akceptację, ponowną walidację i nowy wpis historii po potwierdzeniu operacji przez Allegro.

### Kilka źródeł Amazon dla jednego produktu

- Pozwól podpiąć kilka linków do tego samego wariantu produktu. Każde źródło ma własny link, rynek, ASIN, koszt i walutę, status oraz historię odczytów. Wyróżnij źródło główne, źródła zapasowe i linki zakończone. Zweryfikuj zgodność modelu, wariantu i liczby sztuk w opakowaniu na podstawie dostępnych danych.
- Jeśli jedna karta oferty znika i pojawia się nowa, umożliw pracownikowi dodanie linku jako kandydata na następcę. Zestaw dane starego i nowego źródła oraz pokaż rozbieżności. Po ręcznej weryfikacji produktu i zatwierdzeniu przez uprawnioną osobę przypisz nowy link jako źródło główne. Poprzednie źródło pozostaje w historii wraz z powiązanymi zamówieniami.
- W harmonogramie odczytuj źródło główne i aktywne zapasowe. Do bieżącej marży użyj kosztu ze źródła głównego, a dla zamienników pokaż oddzielną kalkulację porównawczą z czasem odczytu. Wybór źródła dla aktywnej oferty oraz ewentualna zmiana ceny Allegro wchodzą w życie w zakresie zatwierdzonym przez człowieka.

### Automatyczne odświeżanie cen Amazon

- Odczytuj ceny i dostępność z podanych linków Amazon cztery razy na dobę o **07:00, 13:00, 19:00 i 01:00 czasu polskiego**. Stosuj strefę `Europe/Warsaw`, aby zachować te godziny po zmianie czasu. Na Vercel skonfiguruj harmonogram obsługujący strefy czasowe, np. Vercel Schedules, z wyrażeniem `0 1,7,13,19 * * *` i strefą `Europe/Warsaw`. [Dokumentacja Vercel Schedules](https://vercel.com/docs/schedules)
- Zadanie serwerowe wybiera powiązane oferty na obu kontach i odczytuje właściwy rynek oraz wariant źródeł głównych i aktywnych zapasowych, niezależnie od otwartej przeglądarki. Użyj dostępnego źródła danych Amazon obsługującego dany rynek. Powtórzone uruchomienie tej samej partii ma wznowić brakujące odczyty i zachować jeden zapis obserwacji na konkretne źródło i zaplanowany termin.
- Zapisz cenę z walutą, rynek, dostępność, czas ostatniego udanego odczytu i wynik bieżącej próby. Po błędzie zachowaj ostatnią udaną cenę i oznacz jej wiek. Oddziel błąd pobrania od potwierdzonego braku dostępności. W tym samym przebiegu, zaraz po udanym odczycie produktu, przelicz marżę dla jego ofert Allegro. Jeśli jest poniżej progu, oblicz sugerowaną cenę i zapisz od razu powiadomienie z propozycją do akceptacji, podczas przetwarzania tej oferty.

### Synchronizacja i repricing

- Pełny import Allegro ma obsługiwać stronicowanie oraz aktywne i zakończone oferty. Aktualizuj bazę według konta Allegro i numeru oferty, z uwzględnieniem rekordów w archiwum. Zachowuj przypisanie do Amazon, notatki oraz historię zmian. Przywrócenie wpisu do bieżącego rejestru jest decyzją użytkownika.
- Przyrostową synchronizację oprzyj o `GET /sale/offer-events`. Zapisuj ostatni przetworzony identyfikator zdarzenia osobno dla każdego konta po potwierdzonym zapisie zmian. Obsłuż ponowienia, limity API i ponowny pełny import, gdy nie można wznowić od zapisanego zdarzenia. Wysyłaj zatwierdzone zmiany z panelu do Allegro i uzgadniaj zapis z odpowiedzią API.
- Repricer ma działać osobno dla każdego konta i wyliczać propozycje z obserwacji cen Amazon zapisanych przez harmonogram. Sprawdź aktualność odczytu, walutę, dostępność i marżę dla ceny z końcówką ,99. Przy nieudanym lub przeterminowanym odczycie zapisz powód i pokaż brak podstawy do zmiany.
- Zadanie cykliczne kończy się zapisaniem propozycji i powiadomieniem. Zapis ceny przez API Allegro wykonuj dopiero po odnotowaniu akceptacji uprawnionego człowieka i ponownej walidacji. Użyj aplikacji Allegro przypisanej do oferty. Rejestruj poprzednią i proponowaną cenę, potwierdzoną cenę z Allegro oraz wynik operacji.

## 8. Dane, uprawnienia i konfiguracja

### Konta użytkowników i role

Utwórz pięć imiennych kont przez zaproszenia w Supabase Auth. Przypisz poniższe role do członkostwa w zespole. Konta użytkowników panelu i konta sprzedawców Allegro są osobnymi rekordami. Dostęp do ofert, alertów i działań zależy od roli użytkownika i tego, do którego konta Allegro ma uprawnienia.

| Użytkownik | Rola | Uprawnienia |
| --- | --- | --- |
| Tomek | Szefostwo (`manager`) | Pełne uprawnienia operacyjne i administracyjne, w tym do obu kont Allegro, ofert, użytkowników, ról, integracji i ustawień. |
| Mikołaj | Szefostwo (`manager`) | Pełne uprawnienia operacyjne i administracyjne, w tym do obu kont Allegro, ofert, użytkowników, ról, integracji i ustawień. |
| Radek | Administrator (`admin`) | Pełne uprawnienia operacyjne i administracyjne, w tym do obu kont Allegro, ofert, użytkowników, ról, integracji i ustawień. |
| Karolina | Pracownica (`employee`) | Podgląd ofert potrzebnych do pracy, tworzenie szkiców i wsadów, ręczny przegląd zdjęć, pojedyncza i zbiorcza publikacja nowych ofert oraz zmiana ceny jednego produktu, także w jego potwierdzonej parze ofert na obu kontach, jeśli ma do nich dostęp. |
| Karolina Młoda | Pracownica (`employee`) | Podgląd ofert potrzebnych do pracy, tworzenie szkiców i wsadów, ręczny przegląd zdjęć, pojedyncza i zbiorcza publikacja nowych ofert oraz zmiana ceny jednego produktu, także w jego potwierdzonej parze ofert na obu kontach, jeśli ma do nich dostęp. |

- Nadaj rolom `manager` i `admin` ten sam pełny zakres działań w panelu. Zarządzanie rolami i połączeniami Allegro, zbiorcza aktualizacja cen wielu produktów, archiwizacja i przywracanie wpisów, usuwanie i wstrzymywanie ofert oraz zmiany wspólnych ustawień są dostępne dla szefostwa i administratora. Akceptację i zapis zakresu operacji egzekwuj dla każdej roli.
- Zbiorcza publikacja w roli pracownicy obejmuje przygotowane nowe oferty po ręcznym przeglądzie każdego szkicu. Na istniejących ofertach pracownica może zatwierdzić cenę jednej oferty albo tę samą cenę dla jednej potwierdzonej pary ofert tego samego produktu przez checkbox z sekcji 5. Sprawdzaj typ operacji i uprawnienia dla każdego elementu w backendzie oraz stosuj polityki Supabase RLS. Zakres dostępu ma obowiązywać również przy bezpośrednich wywołaniach API, w Realtime i podczas uruchamiania operacji w tle.

### Dane aplikacji

- **Oferty i szkice** — numer oferty Allegro powiązany z kontem, tytuł, status, kategoria i jej ID, cena Allegro, link Amazon, ASIN, cena Amazon i waluta, czas pomiaru, stawka i kwota prowizji, zysk, marża, pracownik, daty, notatki i historia zmian. Unikalność zewnętrznej oferty wynika z pary konto Allegro i numer oferty. Przy imporcie danych już istniejących zostaw pola Amazon do sparowania.
- **Karty produktów i pary ofert** — przechowuj jeden wspólny identyfikator potwierdzonego produktu i wariantu dla ofert na dwóch kontach. Zapisuj wspólne dane i ich wersje na karcie produktu, a cenę, kategorię, status Allegro i ustawienia w rekordach ofert właściwych dla konta.
- **Archiwum rejestru** — zachowaj identyfikator oferty, wersję danych z chwili archiwizacji, status lokalny, wykonawcę i powód. Zachowaj powiązania oferty i aktualny stan odczytany z Allegro. Zapisuj archiwizację oraz przywrócenie w historii operacji.
- **Wskaźniki pracy** — zapisuj zdarzenia importu, ręcznego przeglądu, zwrotu do poprawy wraz z powodem oraz potwierdzonej publikacji.
- **Zamówienia i źródła zakupu** — zapisz identyfikator pozycji zamówienia dla danego konta Allegro, wersję kalkulacji z chwili sprzedaży, rzeczywiste kwoty, status rozliczenia i identyfikator faktycznie użytego źródła Amazon. Powiązania oferty z wieloma źródłami przechowuj z ich rolą i historią zmian.
- **Rozdzielenie danych według konta** — przypisz `allegro_account_id` ofertom, szkicom, wsadom, szablonom kategorii, ustawieniom sprzedawcy, importom z wtyczki, celom, alertom, stanowi synchronizacji i logom repricera. Sprawdzaj uprawnienia do konta po stronie serwera i w politykach RLS. Zapytania, zadania w tle i powiadomienia korzystają z zapisanego identyfikatora konta.
- **Powiadomienia i decyzje** — powiąż alert z ofertą, kontem Allegro i obserwacją ceny Amazon. Przechowuj potwierdzenie odczytu osobno dla każdego użytkownika. Decyzję zapisz przy konkretnej wersji propozycji lub operacji wraz z użytkownikiem, czasem i wynikiem przesłania do Allegro. Sprawdzaj dostęp do konta przy odczycie, subskrypcji i zatwierdzeniu.
- **Produkty z analiz nisz** — zapisz prywatną listę w `saved_products` z `user_id` właściciela. Odczyt i zapis ogranicz polityką Supabase RLS do właściciela rekordu. Dane źródłowe analizy przechowuj wraz z okresem, rynkiem i czasem pomiaru.
- **Pozostałe dane** — obrazy, potwierdzenia ręcznego przeglądu zdjęć, obserwacje cen Amazon, reguły prowizji i wyniki kalkulacji. Zachowaj migracje SQL w repozytorium i oddziel dane przykładowe od środowiska produkcyjnego.
- **Sekrety** — lokalnie użyj `.env.local`, a na Vercel zmiennych środowiskowych dla właściwego środowiska. W `.env.example` zapisz nazwy bez wartości, w tym ustawienia Supabase, `ALLEGRO_1_CLIENT_ID`, `ALLEGRO_1_CLIENT_SECRET`, `ALLEGRO_1_REDIRECT_URI`, `ALLEGRO_2_CLIENT_ID`, `ALLEGRO_2_CLIENT_SECRET`, `ALLEGRO_2_REDIRECT_URI`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_FAST_MODEL`, `OPENAI_OAUTH_CLIENT_ID`, `OPENAI_OAUTH_CLIENT_SECRET` (jeśli OpenAI go wyda), `OPENAI_OAUTH_REDIRECT_URI`, `OPENAI_MODEL` i `CRON_SECRET`. Powiąż rozpoczętą autoryzację OAuth z właściwym kontem i aplikacją oraz zweryfikuj to powiązanie przy powrocie z Allegro. Klucze prywatne pozostają po stronie serwera. Przechowuj tokeny OAuth osobno dla każdego konta i jego aplikacji, chroń je w spoczynku i wyklucz z logów. Do API Claude wysyłaj dane potrzebne do danego zadania.

## 9. Docelowa struktura katalogów

```text
/
├── CLAUDE.md
├── .env.example
├── .env.local
├── extension/
├── supabase/
│   └── migrations/
└── src/
    ├── app/
    │   ├── page.tsx
    │   ├── offers/page.tsx
    │   ├── offers/archive/page.tsx
    │   ├── products/[id]/page.tsx
    │   ├── orders/page.tsx
    │   ├── drafts/page.tsx
    │   ├── notifications/page.tsx
    │   ├── diagnostics/page.tsx
    │   ├── lister/page.tsx
    │   ├── research/
    │   │   ├── page.tsx
    │   │   └── saved/page.tsx
    │   ├── settings/
    │   │   ├── defaults/page.tsx
    │   │   └── pricing/page.tsx
    │   └── api/
    │       ├── extension/intake/route.ts
    │       ├── changes/[id]/approve/route.ts
    │       ├── diagnostics/
    │       │   ├── check/route.ts
    │       │   └── retry/route.ts
    │       ├── allegro/
    │       │   ├── oauth/route.ts
    │       │   ├── import/route.ts
    │       │   ├── sync-events/route.ts
    │       │   ├── categories/route.ts
    │       │   └── publish/route.ts
    │       ├── ai/
    │       │   ├── generate-offer/route.ts
    │       │   ├── suggest-categories/route.ts
    │       │   ├── suggest-parameters/route.ts
    │       │   └── summarize-research/route.ts
    │       ├── research/search/route.ts
    │       └── cron/
    │           ├── refresh-amazon-prices/route.ts
    │           └── reprice/route.ts
    ├── components/
    │   └── lister/
    │       ├── ImageWorkbench.tsx
    │       ├── CategoryPicker.tsx
    │       ├── DynamicParameters.tsx
    │       ├── SectionEditor.tsx
    │       └── LiveMarginPanel.tsx
    └── lib/
        ├── supabase.ts
        ├── allegroClient.ts
        ├── aiOfferGenerator.ts
        └── pricingCalculator.ts
```

`ImageWorkbench` obsługuje zdjęcia i kolejność. `CategoryPicker` oraz `DynamicParameters` odpowiadają za kategorię i wymagania Allegro. `SectionEditor` edytuje bloki opisu i przypisania zdjęć. `LiveMarginPanel` pokazuje wyliczenia i działania dla szkicu. `pricingCalculator.ts` zawiera logikę obliczeń niezależną od UI i API. W kliencie Allegro skup autoryzację, odświeżanie tokenów i obsługę błędów integracji.

## 10. Kolejność wdrożenia i odbiór

1. **Podstawa.** Uruchom Next.js i Supabase, logowanie, nawigację oraz rejestr ofert. Zaproś pięciu użytkowników i sprawdź każdą rolę. Potwierdź równy dostęp operacyjny i administracyjny szefostwa oraz Radka. Sprawdź pojedynczą zmianę ceny w roli pracownicy oraz odrzucanie prób usuwania ofert, zbiorczej zmiany cen i zmiany ról.
2. **Kreator i wsady.** Połącz import Amazon i ręczne wklejanie z edytorem zdjęć, formularzem dynamicznym, treścią z Claude i kalkulatorem. Sprawdź częściowo nieudany wsad, szablony dla dwóch kont i kategorii, kolejkę **Wymaga Twojej uwagi** oraz grupową akceptację i publikację nowych szkiców przez pracownicę. Każdy szkic w publikowanej partii musi mieć ręcznie dodane i potwierdzone zdjęcia. Sprawdź, czy zmiana zdjęć cofa potwierdzenie. Zweryfikuj sugestie parametrów, niedozwolone wartości i ręczny import odpowiedzi z Claude Chat.
3. **Allegro.** Połącz oba konta przez ich własne aplikacje OAuth, pobierz ustawienia i zaimportuj asortyment każdego konta. Zapisz szkic na każdym z nich i sprawdź powiązanie z linkiem Amazon, ponowienie bez duplikatu oraz akceptację i publikację na właściwym koncie po przełączeniu widoku.
4. **Synchronizacja i dashboard.** Dodaj synchronizację przyrostową, historię zmian, KPI, cele, alerty i powiadomienia dla obu kont. Wymuś zmianę kosztu Amazon, która obniża marżę poniżej progu. Sprawdź natychmiastowy alert z sugerowaną ceną oraz to, że samo wyświetlenie alertu zachowuje aktualną cenę Allegro. Przetestuj akceptację, odrzucenie, propozycję ze zmienionym kosztem, próbę akceptacji bez uprawnień, ponowienie i potwierdzenie zmiany z Allegro. Sprawdź stan odczytu dwóch użytkowników i starą ofertę bez linku Amazon.
5. **Odświeżanie cen i Vercel.** Sprawdź cztery uruchomienia na dobę w czasie polskim oraz zachowanie po zmianie czasu. Zweryfikuj przeliczanie na progach 500 i 1 000 zł, prowizję z załącznika i ceny z końcówką ,99. Potwierdź, że każde odświeżenie kosztów Amazon zostawia ceny Allegro bez zmian do decyzji człowieka. Po wdrożeniu sprawdź logowanie, powrót z OAuth, zapis szkicu i pracę z właściwym projektem Supabase.
6. **Wyszukiwanie nisz.** Sprawdź wyszukiwanie, ranking i podsumowanie z Claude na udokumentowanym zbiorze. Porównaj liczby podane w podsumowaniu z danymi źródłowymi i sprawdź oznaczenie braków. Potwierdź dostęp do zapisanych produktów po ponownym logowaniu oraz izolację list między użytkownikami. Utwórz szkic z listy na każdym koncie Allegro i sprawdź dopasowanie ustawień oraz marży.
7. **Rozliczenia i obsługa ofert.** Porównaj wyniki z trzema zweryfikowanymi przypadkami CSV i sprawdź zmianę wyniku po wpisaniu faktycznego zakupu i prowizji. Przetestuj przywrócenie ceny po zmianie kosztu, kopiowanie na drugie konto z innymi ustawieniami oraz przełączenie źródła Amazon po zamknięciu starej karty.
2a. **Generowanie z planu ChatGPT.** Po zatwierdzeniu aplikacji przez OpenAI ustaw `OPENAI_OAUTH_CLIENT_ID` i callback na Vercelu. Połącz i odłącz konto ChatGPT dwóch pracowników, wygeneruj ofertę z planu i sprawdź walidację, odświeżenie tokenu po godzinie, odmowę zakresu `chatgpt.tokens.use.direct`, błąd limitu planu z linkiem Manage usage oraz to, że tokeny nie trafiają do przeglądarki ani logów.
8. **Diagnostyka.** Sprawdź widoczność awarii jednego konta Allegro, częściowo nieudanego wsadu Amazon, wyczerpanego limitu Claude i niedostępnego Storage. Zweryfikuj ponowienie tylko nieudanych pozycji, potwierdzenie wyniku wcześniejszej publikacji po utracie odpowiedzi oraz brak sekretów i danych klientów w raporcie.
9. **Sprawność pracy i zmiany na dwóch kontach.** Porównaj wskaźniki Radka z zapisanymi zdarzeniami szkiców. Sprawdź grupowanie i sortowania alertów, zagrożony zysk i przewidywaną stratę oraz brak danych. Przetestuj zmianę ceny z odznaczonym i zaznaczonym checkboxem, brak uprawnień do drugiego konta, niezgodny wariant i odrębne wyniki przy częściowym powodzeniu.
10. **Karta produktu i archiwum.** Sprawdź dwie oferty ze wspólną kartą i różnymi ustawieniami kont oraz podgląd zmiany wybranej oferty przed akceptacją. Zarchiwizuj wpis, uruchom synchronizację i przywróć go bez duplikatu, z linkami Amazon, zdjęciami i historią. Zweryfikuj zachowanie monitoringu aktywnej oferty oraz osobną akceptację operacji zmieniającej jej stan w Allegro.

## 11. Panel diagnostyczny

Udostępnij widok uprawnieniom szefostwa i Radka. Pracownicy mają widzieć zrozumiałe komunikaty przy swoich ofertach i importach. Panel ma utrzymywać rozdzielenie dwóch kont Allegro i umożliwiać osobny widok obu kont dla osób z pełnym dostępem.

### Status usług

| Usługa lub proces | Co pokazać | Dostępne działanie |
| --- | --- | --- |
| Allegro, osobno dla obu kont | Konto, stan OAuth, uprawnienia integracji, ostatnia udana synchronizacja, ostatnie zdarzenie, błędy i opóźnienie. | Sprawdź połączenie, połącz ponownie, wznów synchronizację danego konta. |
| Amazon i wtyczka Chrome | Ostatni import, ostatni udany odczyt ceny, dostępność poszczególnych źródeł, oddzielne oznaczenia braku produktu, błędu odczytu i zamkniętej karty. | Sprawdź źródło, ponów pobranie dla wybranych linków, przejdź do konfiguracji źródła. |
| Harmonogramy i zadania w tle | Czas ostatniego i następnego uruchomienia, liczba pozycji oczekujących, wykonanych, nieudanych i pominiętych, wraz z przyczyną. | Pokaż przebieg zadania, ponów wyłącznie nieudane pozycje, uruchom odczyt dla wybranych ofert. |
| Claude API | Ostatnie udane wywołanie, model i typ zadania, zużycie tokenów oraz odpowiedzi o braku kredytów, limicie i błędzie schematu. | Sprawdź połączenie, przejdź do szkicu, ponów wybrane zadanie po poprawieniu błędu. |
| Supabase Auth, baza, Storage i Realtime | Stan odczytu, sesji, dostępu do plików i dostarczania aktualizacji. Ostatnie błędy z podziałem na moduły. | Uruchom test odczytu lub test na wydzielonych danych diagnostycznych, skopiuj oczyszczony raport. |
| Publikacja i zmiany w Allegro | Powiązanie ze szkicem, ofertą i decyzją, status wykonania, wynik potwierdzony przez Allegro i pozycje do sprawdzenia. | Sprawdź wynik operacji w Allegro, otwórz szkic lub propozycję, wznów zatwierdzoną operację na zasadach z sekcji 5. |

### Błędy, historia i naprawa

- Pokaż otwarte i rozwiązane problemy z filtrami według konta, modułu, statusu, kodu błędu i daty. Grupuj powtarzające się błędy. Przy każdej sprawie pokaż czas pierwszego i ostatniego wystąpienia, liczbę powtórzeń, dotknięte oferty lub wsady oraz czytelny następny krok.
- Szczegóły zdarzenia mają zawierać kod błędu, identyfikator żądania lub zadania, nazwę operacji, etapy wykonania i bezpieczną część odpowiedzi usługi. Dodaj link do oferty lub ustawienia oraz możliwość skopiowania raportu technicznego bez kluczy, tokenów i danych klientów.
- Po ponowieniu pokaż, które rekordy objęto naprawą i jakie były wyniki. W razie niepewnego wyniku publikacji lub ceny uzgodnij stan z Allegro przed kolejną próbą. Zakres i identyfikator uprzednio zatwierdzonej operacji zachowaj podczas ponowienia. Zmienione dane lub rozszerzenie zakresu kieruj do nowej akceptacji.
- Porównuj stan odczytów z godzinami harmonogramu i pokazuj brak wykonania, błędy autoryzacji oraz kolejki wymagające interwencji w powiadomieniach dla uprawnionych osób. Rozwiązanie problemu potwierdzaj wynikiem ponowienia lub sprawdzeniem stanu usługi.
