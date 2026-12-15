# Instalacja wtyczki Galeria Amazon (Wystawiarka) — Opera GX i Chrome

Wtyczka z tego folderu (`extension/`) działa w **Opera GX** oraz **Google Chrome** (ten sam standard Manifest V3).

## Opera GX — krok po kroku

1. Otwórz w pasku adresu: `opera://extensions`
2. W prawym górnym rogu włącz **Tryb dewelopera** (*Developer mode*).
3. Kliknij **Załaduj rozpakowane** (*Load unpacked*) i wybierz folder `extension` z repozytorium Wystawiarki.
4. *(Ważne w Opera GX)* Jeśli masz włączoną wbudowaną blokadę reklam/trackerów Opery GX:
   - dodaj wyjątek dla `amazon.pl` (lub innych domen Amazon, z których korzystasz) oraz `localhost` / domeny Vercel,
   - upewnij się, że w `opera://extensions` w szczegółach wtyczki opcja dostępu do stron nie jest ograniczona.
5. Otwórz Wystawiarkę (`http://localhost:3000/drafts` albo adres na Vercel) i odśwież stronę (`Cmd+R` / `Ctrl+R`).
6. W panelu kolejki powinien pojawić się zielony status **`Wtyczka aktywna`**.

## Agent szukający produktów — jednorazowe ustawienie

Agent z zakładki **Moja lista** szuka na amazon.pl w osobnym oknie prywatnym, żeby nie używać żadnego konta Amazon. Wtyczka potrzebuje na to zgody:

1. Otwórz `chrome://extensions` (Opera GX: `opera://extensions`) i kliknij **Szczegóły** przy wtyczce Galeria Amazon.
2. Włącz **Zezwalaj w trybie incognito** (Opera GX: **Zezwól w trybie prywatnym**).
3. Odśwież Wystawiarkę.

W oknie, które otworzy agent, nie loguj się na Amazon. Gdy Amazon poprosi o potwierdzenie, że nie jesteś robotem, agent kończy pracę.

## Google Chrome — krok po kroku

1. Otwórz `chrome://extensions`.
2. Włącz **Tryb dewelopera** (*Developer mode*).
3. Kliknij **Załaduj rozpakowane** (*Load unpacked*) i wybierz folder `extension`.
4. Odśwież stronę Wystawiarki — pojawi się status **`Wtyczka aktywna`**.
