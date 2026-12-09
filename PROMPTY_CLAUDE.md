# Wystawiarka — prompty do Claude Code

## Opis do pola „What are you trying to achieve?”

```text
Chcę zbudować Wystawiarkę, firmowy panel do przygotowywania i zarządzania ofertami Allegro dla Tomify i Movimento. Panel ma importować dane i zdjęcia z Amazon, podpowiadać kategorie i parametry, generować polskie opisy z Claude API oraz wyliczać ceny i marże według załączonego kalkulatora. Pięć osób będzie korzystać z własnych kont i przypisanych uprawnień. Publikacja, zmiany cen i inne ważne operacje wymagają zatwierdzenia przez uprawnionego człowieka. Użyj Next.js, Supabase i Vercel. Pełne wymagania i materiały źródłowe są opisane w CLAUDE.md. Zacznij od dokładnego planu etapów i testów.
```

W polu nazwy projektu możesz zostawić **Wystawiarka**.

## Jak używać promptów

Otwórz folder `MikisellerOfertyApp` w Claude Code. Wklejaj po jednym bloku. Zacznij od etapu 1 w trybie planowania. Na koniec każdego etapu poproś o listę zmian, wyniki testów i otwarte sprawy. Do następnego etapu przechodź po sprawdzeniu wyników poprzedniego. [Pełna specyfikacja projektu](CLAUDE.md)

Pierwszy działający wynik to testowy szkic Allegro przygotowany od linku Amazon, z ceną z kalkulatora, ręcznie przejrzanymi zdjęciami i akceptacją. Kolejne etapy rozszerzają tę ścieżkę o automatykę, raporty i utrzymanie.

## 1. Plan całego projektu

```text
Przeczytaj całe CLAUDE.md i przejrzyj wymienione w nim materiały, w tym kalkulator CSV, PDF z prowizjami, prompt ofert, wzór opisu i źródła wtyczki. Sprawdź stan katalogu i dostępne skille. Zaplanuj cały projekt od schematu Supabase do wdrożenia na Vercel.

Pokaż tabelę obejmującą każde wymaganie, etap realizacji, ekran lub zadanie w tle, źródło danych, uprawnienie, wymaganą akceptację i test odbioru. Określ zależności między etapami. Pierwszy działający przepływ ma prowadzić od linku Amazon do zaakceptowanego szkicu Allegro. Wypisz pytania tylko tam, gdzie odpowiedź wpływa na implementację. Przed edycją kodu przedstaw plan do akceptacji. Wskaż, których zainstalowanych skilli użyjesz do analizy załączników, sprawdzenia wyglądu i testów.
```

## 2. Fundament projektu, wygląd i logowanie

```text
Zrealizuj fundament zatwierdzonego planu. Skonfiguruj Next.js App Router, TypeScript, Tailwind, shadcn/ui i Supabase. Przygotuj migracje, .env.example z samymi nazwami ustawień i środowisko testowe. Ułóż nawigację, przełącznik Tomify / Movimento i czytelne stany formularzy oraz pustych tabel. Zapisz zaakceptowany plan i postęp etapów w krótkim dokumencie roboczym.

Zaimplementuj logowanie, powiązanie użytkowników z kontami Allegro i role pięciu osób według CLAUDE.md. Tomek, Mikołaj i Radek mają równy pełny dostęp. Każda Karolina ma prawo tworzyć i publikować nowe oferty pojedynczo lub zbiorczo oraz zmieniać cenę pojedynczej oferty albo potwierdzonej pary tego samego produktu, w ramach dostępu do kont. Zarządzanie rolami, usuwanie i masowe zmiany wielu produktów wymagają roli szefostwa lub administratora. Sprawdź ograniczenia także przy bezpośrednim wywołaniu API. Pokaż interfejs na szerokim i wąskim ekranie oraz wyniki testów ról i przełącznika.
```

## 3. Kalkulator i taryfa prowizji

```text
Zaimplementuj jeden silnik kalkulacji z sekcji 7 CLAUDE.md. Przeanalizuj CSV i PDF z prowizjami. Przenieś taryfę do wersjonowanych reguł według kategorii, ceny i daty. Potwierdź zgodność trzech przypadków referencyjnych CSV, w tym wyniku ujemnego. Zachowaj pełną precyzję obliczeń i pokaż rozbicie kwot, prowizji, zysku i marży.

Stosuj 0 zł kosztu kuriera w uzgodnionym modelu, marżę 20% poniżej 500 zł, 15% od 500 zł do 999,99 zł i 10% od 1 000 zł. Sugeruj najniższą dopuszczalną cenę z końcówką ,99, która spełnia próg dla własnego przedziału. Po dobraniu ceny przelicz prowizję i marżę. Przetestuj granice przedziałów, zmianę stawki prowizji, brak danych oraz ręcznie wpisaną cenę. Jeśli reguła w załączniku jest niejednoznaczna, wskaż kategorię i fragment do potwierdzenia.
```

## 4. Połączenia Allegro, import i ustawienia kont

```text
Zaimplementuj oddzielną autoryzację OAuth Tomify i Movimento, odświeżanie tokenów oraz sprawdzanie stanu połączeń po stronie serwera. Korzystaj z aktualnej dokumentacji Allegro. Zbuduj pełny i przyrostowy import ofert z zapisem postępu dla każdego konta i ponowieniem bez duplikatów. Zachowuj linki Amazon i historię wpisów. Stare oferty bez linku Amazon pomijaj w alertach o źródle zakupu.

Pobierz drzewo kategorii, definicje parametrów i listy ustawień sprzedawcy. Dopasuj przewidziane w CLAUDE.md wartości domyślne tam, gdzie istnieją, i pozwól zapisać osobne szablony konta i kategorii. Przetestuj uprawnienia, wygasły token, ponowienie importu i widok ofert po przełączeniu konta. W tym etapie pracuj na odczytach i danych testowych. Jeśli potrzebujesz konfiguracji ode mnie, podaj nazwy zmiennych i miejsce ich ustawienia.
```

## 5. Amazon, wtyczka i edytor zdjęć

```text
Wykorzystaj zachowaną wtyczkę GaleriaAmazon. Pracuj na kopii w extension/. Zaimplementuj import z linku i z otwartej karty przez wtyczkę, a także ręczne wklejanie danych. Zapisuj rynek, wariant, ASIN, walutę i czas odczytu. Zabezpiecz odbiór danych wtyczki i powiąż go z użytkownikiem oraz kontem Allegro.

Odtwórz funkcje istniejącego edytora i dodaj wymagane narzędzia galerii z CLAUDE.md. Pobrane zdjęcia pokaż do wyboru. Przed zatwierdzeniem szkicu pracownik ręcznie dodaje zdjęcie i potwierdza przegląd zestawu. Każda podmiana zdjęć wymaga ponownego potwierdzenia. Przetestuj brak dostępnych danych Amazon, ręczny import, wybór i edycję zdjęć oraz rozdzielenie plików między uprawnionymi użytkownikami.
```

## 6. Kreator i generowanie z Claude

```text
Połącz formularz kreatora z importem, edytorem i kalkulatorem. Obsłuż sugestie kategorii z prawidłowej listy Allegro, wybór po numerze ID, ładowanie parametrów po wyborze kategorii i mapowanie parametrów ze zweryfikowanych danych produktu. Pokaż dowód przy sugestii parametru i oznacz pola, przy których danych brakuje.

Zintegruj Claude API po stronie serwera. Użyj konfigurowalnych modeli według CLAUDE.md. Generuj tytuł, cztery sekcje korzyści, specyfikację i FAQ w oparciu o message.txt. Zbuduj podgląd opisu ze zdjęciami zgodnie z opiswzor.png oraz ręczny tryb kopiowania promptu do Claude Chat i importu odpowiedzi. Zweryfikuj limit 75 znaków, format sekcji, niepoprawne sugestie kategorii i parametrów oraz niedostępność API. Sprawdź cały kreator wizualnie w przeglądarce.
```

## 7. Szkice, wsady i ręczna akceptacja

```text
Zaimplementuj kolejkę szkiców, tworzenie wsadów i wspólny mechanizm ręcznego zatwierdzania ważnych operacji z sekcji 5 CLAUDE.md. Każda decyzja ma określać użytkownika, konto, wersję danych i konkretny zakres operacji. Po akceptacji sprawdź ponownie uprawnienia i aktualność danych. Synchronizuj status z wynikiem Allegro. Ponowienie tej samej operacji zachowuje identyfikator i zakres.

Na danych testowych przejdź od linku Amazon przez wyliczenie ceny, ręczny przegląd zdjęć i zatwierdzenie do wysłania szkicu przez integrację. Dla Karoliny i Karoliny Młodej sprawdź zbiorczą publikację nowych ofert, przy czym każdy szkic wymaga osobnego ręcznego przeglądu zdjęć. Przetestuj błędy częściowe, odrzucenie bez akceptacji, próbę operacji bez uprawnień i powtórzenie bez duplikatu. Potwierdź rzeczywisty wynik operacji w środowisku testowym lub oznacz to, co zweryfikowano jedynie na danych symulowanych.
```

## 8. Odświeżanie Amazon, ceny i powiadomienia

```text
Zaimplementuj serwerowe odświeżanie kosztów Amazon o 07:00, 13:00, 19:00 i 01:00 w strefie Europe/Warsaw. Po udanym odczycie, który oznacza zbyt niską marżę, zapisz od razu powiadomienie z ceną bieżącą, sugerowaną ceną z końcówką ,99 i marżą przed zmianą i po niej. Dodaj dzwonek, osobisty stan odczytu, grupowanie według zdarzenia, kwotę zagrożonego zysku oraz przewidywaną stratę. Domyślne sortowanie to od najnowszych, bez automatycznych priorytetów. Uwzględnij sortowania i filtry z CLAUDE.md.

Zmiana ceny Allegro wymaga ręcznego zatwierdzenia. Dla potwierdzonej pary tego samego wariantu dodaj domyślnie odznaczony checkbox zmiany ceny na drugim koncie. Po zaznaczeniu pokaż tę samą cenę i osobne marże Tomify i Movimento. Przetestuj nieaktualną propozycję, brak uprawnień, oba stany checkboxa, częściowe powodzenie, brak duplikatów alertów i zmianę czasu. Potwierdź, że zapis ceny w Allegro następuje wyłącznie po zarejestrowaniu akceptacji.
```

## 9. Karta produktu, źródła zapasowe, historia i archiwum

```text
Zbuduj wspólną kartę wariantu z ofertami Tomify i Movimento i oddzielnymi ustawieniami każdej oferty. Pokaż źródło główne Amazon oraz źródła zapasowe, porównuj ceny dla zgodnych wariantów i obsłuż zamknięcie jednej karty oraz zastąpienie jej inną po weryfikacji. Zmiany wspólnych danych mają pokazać zakres i dotknięte oferty do akceptacji.

Dodaj kopiowanie oferty jako nowego szkicu na drugie konto, przywracanie ceny z historii po aktualnym przeliczeniu oraz archiwizację i przywracanie wpisu rejestru. Stosuj ustawienia konta docelowego i wymóg ręcznego przeglądu zdjęć. Przetestuj archiwizację, synchronizację w trakcie archiwizacji i przywrócenie bez duplikatu. Operacja zmieniająca stan oferty w Allegro wymaga osobnego zatwierdzenia.
```

## 10. Wyszukiwanie nisz i prywatna lista produktów

```text
Zbuduj moduł wyszukiwania nisz i produktów według CLAUDE.md. Oceniaj dostępne sygnały popytu, konkurencję, sezonowość i przewidywaną marżę. Pokaż źródło, datę, okres i rodzaj każdej metryki oraz oznacz szacunki i brak danych. Zacznij od dostępnych własnych danych oraz importu danych rynkowych. Wskaż decyzje wymagane do podłączenia dodatkowego dostawcy.

Dodaj podsumowania wyników przez Claude i prywatną listę produktów przypisaną użytkownikowi. Przetestuj ponowne logowanie, dostęp wyłącznie do własnej listy oraz utworzenie szkicu z listy dla wybranego konta Allegro. Sprawdź, czy podsumowanie odpowiada rzeczywistym danym przekazanym z rankingu.
```

## 11. Zamówienia, rzeczywista marża i dashboard Radka

```text
Dodaj rozliczanie zamówień według tego samego kalkulatora, z faktyczną kwotą zakupu Amazon i prowizją Allegro oraz zachowaną kalkulacją z chwili sprzedaży. Dla uzgodnionego sposobu wysyłki stosuj 0 zł kosztu kuriera. Pokaż różnicę między wynikiem planowanym i rzeczywistym oraz zamówienia z brakującymi danymi.

Uzupełnij dashboard o KPI, cele i widok Sprawność pracy zespołu dla Radka i szefostwa. Oblicz medianę czasu import–publikacja, najczęstsze przyczyny poprawek i odsetek szkiców gotowych po pierwszym przeglądzie. Pokaż liczbę rekordów użytych do obliczeń i filtry konta, zakresu dat i partii. Sprawdź wyniki na zestawie testowym, uprawnienia i wygląd widoku w przeglądarce.
```

## 12. Panel diagnostyczny

```text
Zaimplementuj panel diagnostyczny z sekcji 11 CLAUDE.md. Pokaż stan Allegro osobno dla obu kont, odczytów Amazon, wtyczki, Claude API, usług Supabase, harmonogramów, kolejek i publikacji. Dodaj historię wykonań, grupowanie błędów, identyfikatory zdarzeń, kontekst oferty i wskazówki naprawy. Umożliw test połączenia, ponowną autoryzację i ponawianie wybranych nieudanych rekordów. Dwuznaczny wynik operacji na Allegro uzgodnij z platformą przed ponowieniem. Zachowaj pierwotny zakres akceptacji.

Przetestuj awarię jednego konta, częściowy błąd Amazon, wyczerpanie kredytów Claude, problem ze Storage i utratę odpowiedzi przy publikacji. Zweryfikuj uprawnienia Radka i szefostwa, oczyszczanie logów i raportów z sekretów i danych klientów oraz możliwość przejścia z błędu do właściwego rekordu.
```

## 13. Odbiór całości i Vercel

```text
Porównaj całą aplikację z CLAUDE.md i zaakceptowanym planem. Użyj dostępnych skilli stosownie do obszaru. Uruchom testy jednostkowe, integracyjne i end-to-end oraz lint, sprawdzenie typów i build produkcyjny. Sprawdź wygląd kluczowych widoków na szerokim i wąskim ekranie. Przejdź proces dla pracownicy, szefostwa i administratora oraz dla obu kont Allegro.

Przygotuj konfigurację Vercel, Supabase, OAuth, zmiennych środowiskowych i harmonogramu. Najpierw sprawdź wdrożenie na środowisku testowym. Pokaż do akceptacji plan wdrożenia produkcyjnego i wskaż ustawienia wymagające mojego działania. Na koniec zwróć tabelę: wymaganie, wynik testu, środowisko weryfikacji i otwarte sprawy. Po wdrożeniu potwierdź logowanie, przełącznik kont, import, próbny przepływ akceptacji oraz wykonanie harmonogramu.
```

## Gdy wracasz po przerwie

```text
Przeczytaj aktualne CLAUDE.md, zatwierdzony plan i zapis postępu. Porównaj je z kodem oraz wynikami ostatnich testów. Wskaż ostatni ukończony etap i kontynuuj wskazany przeze mnie kolejny etap. Zachowaj zatwierdzone decyzje i zgłoś tylko niejasności, które wpływają na wynik.
```
