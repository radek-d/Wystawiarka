# Wystawiarka — pomocnik dla pracownic

Paczka do pracy z [Wystawiarką](https://wystawiarka.vercel.app) na komputerze z Windows 10 lub 11:

- **`extension`**: wtyczka Galeria Amazon do Chrome albo Opery GX. Odczytuje karty produktów Amazon, gdy Amazon blokuje odczyt z serwera.
- **`Uruchom pomocnika ChatGPT.cmd`**: pomocnik ChatGPT. Generuje opisy, kategorie i parametry ofert z limitu Twojego planu ChatGPT. Przy pierwszym uruchomieniu sam instaluje Node.js.

## Czego potrzebujesz

- Windows 10 lub 11 z dostępem do internetu.
- Przeglądarki Google Chrome albo Opera GX.
- Konta ChatGPT w planie **Go, Plus, Pro albo Business**. Plan darmowy nie pozwala generować ofert z limitu.
- Konta w Wystawiarce, które założy Ci szefostwo.

## Instalacja jednym poleceniem (zalecana)

1. Kliknij prawym przyciskiem **Start** i wybierz **Terminal** (albo **Windows PowerShell**).
2. Wklej poniższe polecenie i naciśnij Enter:

   ```powershell
   irm https://raw.githubusercontent.com/__REPO__/main/install.ps1 | iex
   ```

Instalator sam:
- pobiera paczkę do folderu `Wystawiarka-pomocnik` w Twoim folderze użytkownika;
- instaluje Node.js, jeśli go brakuje (gdy Windows zapyta o zgodę, kliknij **Tak**);
- tworzy skrót **Pomocnik ChatGPT - Wystawiarka** na pulpicie i w autostarcie, więc pomocnik uruchamia się razem z Windows;
- uruchamia pomocnika, otwiera folder wtyczki i ustawienia Wystawiarki.

Ręcznie zostają dwie rzeczy, bo przeglądarka nie pozwala zainstalować wtyczki automatycznie:
1. Wtyczka: kroki z punktu 2 poniżej. Folder `extension` otworzy się sam.
2. Konto ChatGPT: kroki z punktu 4 poniżej.

Aktualizacja to ponowne wklejenie tego samego polecenia.

## Sama wtyczka (bez pomocnika ChatGPT)

Pobierz [wystawiarka-wtyczka.zip](https://github.com/__REPO__/releases/latest/download/wystawiarka-wtyczka.zip), rozpakuj do stałego folderu i załaduj go jak w kroku 2 poniżej (folder z plikiem `manifest.json`).

Poniżej jest instalacja ręczna, na wypadek gdyby polecenie nie zadziałało.

## 1. Pobierz paczkę z GitHuba

1. Otwórz stronę tego repozytorium na GitHubie.
2. Kliknij zielony przycisk **Code**, a potem **Download ZIP**.
3. Otwórz pobrany plik ZIP i kliknij **Wyodrębnij wszystkie**. Wybierz stały folder, na przykład `Dokumenty\Wystawiarka-pomocnik`.
4. Nie usuwaj ani nie przenoś tego folderu po instalacji. Przeglądarka i pomocnik korzystają z plików w tym miejscu.

## 2. Zainstaluj wtyczkę

### Google Chrome

1. Wpisz w pasku adresu `chrome://extensions` i naciśnij Enter.
2. W prawym górnym rogu włącz **Tryb dewelopera**.
3. Kliknij **Załaduj rozpakowane** i wybierz folder `extension` z rozpakowanej paczki.

### Opera GX

1. Wpisz w pasku adresu `opera://extensions` i naciśnij Enter.
2. W prawym górnym rogu włącz **Tryb dewelopera**.
3. Kliknij **Załaduj rozpakowane** i wybierz folder `extension` z rozpakowanej paczki.
4. Jeśli masz włączoną blokadę reklam Opery, dodaj wyjątki dla `amazon.pl` i `wystawiarka.vercel.app`.

Na koniec otwórz Wystawiarkę i odśwież stronę. W **Szkicach**, w panelu kolejki, powinien pojawić się zielony napis **Wtyczka aktywna**.

## 3. Uruchom pomocnika ChatGPT

1. Kliknij dwukrotnie plik **`Uruchom pomocnika ChatGPT.cmd`**.
2. Jeśli Windows pokaże okno „System Windows ochronił ten komputer”, kliknij **Więcej informacji**, a potem **Uruchom mimo to**. Windows tak reaguje na pliki pobrane z internetu.
3. Za pierwszym razem plik zainstaluje Node.js, co zajmie około minuty. Jeśli Windows zapyta o zgodę na instalację, kliknij **Tak**.
4. Gdy w oknie pojawi się napis **Pomocnik ChatGPT Wystawiarki działa**, zostaw to okno otwarte przez cały czas pracy. Możesz je zminimalizować.

## 4. Połącz konto ChatGPT (jednorazowo)

1. W Wystawiarce wejdź w **Ustawienia → Generowanie ofert**.
2. Kliknij **Połącz konto ChatGPT** i zaloguj się na oficjalnej stronie OpenAI.
3. Zgódź się na użycie planu ChatGPT.
4. Gdy przeglądarka zapyta o dostęp do urządzeń w sieci lokalnej, kliknij **Zezwól**. Bez tego Wystawiarka nie połączy się z pomocnikiem.

Od teraz w kolejce szkiców i w kreatorze generowanie odbywa się przez ChatGPT. Pomocnik pamięta połączenie, więc kolejnego dnia wystarczy go znowu uruchomić dwuklikiem.

Limit dla Wystawiarki możesz ustawić w ChatGPT, w **Settings → Usage**.

## Codzienna praca

1. Uruchom pomocnika dwuklikiem na `Uruchom pomocnika ChatGPT.cmd`.
2. Pracuj w Wystawiarce w Chrome albo Operze GX.
3. Po skończonej pracy zamknij okno pomocnika.

## Aktualizacja

1. Pobierz paczkę ponownie: **Code → Download ZIP**.
2. Wyodrębnij ją w to samo miejsce, zastępując stare pliki.
3. W `chrome://extensions` albo `opera://extensions` kliknij ikonę odświeżenia przy wtyczce Galeria Amazon.

## Gdy coś nie działa

| Objaw | Co zrobić |
| --- | --- |
| „Brak wtyczki” w Szkicach | Odśwież stronę Wystawiarki. Sprawdź, czy wtyczka jest włączona i czy ma dostęp do stron. |
| „Amazon zablokował automatyczny odczyt” | Sprawdź, czy wtyczka jest aktywna, i spróbuj ponownie. |
| „Brak AI” albo „pomocnik nie działa” | Uruchom `Uruchom pomocnika ChatGPT.cmd` i nie zamykaj okna. Odśwież Wystawiarkę. |
| Komunikat o limicie planu | Limit w ChatGPT się skończył. Sprawdź go w **Settings → Usage** albo poczekaj na odnowienie. |
| Okno pomocnika od razu się zamyka | Uruchom plik jeszcze raz i przeczytaj komunikat w oknie. Jeśli instalacja Node.js się nie udała, zainstaluj go ręcznie z https://nodejs.org (wersja LTS). |
