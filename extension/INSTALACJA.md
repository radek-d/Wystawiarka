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

## Google Chrome — krok po kroku

1. Otwórz `chrome://extensions`.
2. Włącz **Tryb dewelopera** (*Developer mode*).
3. Kliknij **Załaduj rozpakowane** (*Load unpacked*) i wybierz folder `extension`.
4. Odśwież stronę Wystawiarki — pojawi się status **`Wtyczka aktywna`**.
