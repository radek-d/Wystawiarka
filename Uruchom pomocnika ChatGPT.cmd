@echo off
chcp 65001 >nul
title Pomocnik ChatGPT - Wystawiarka
cd /d "%~dp0"

rem Node.js 24+ jest potrzebny do pomocnika. Brak albo za stara wersja: instalujemy przez winget (wbudowany w Windows 10/11).
set "PATH=%PATH%;%ProgramFiles%\nodejs"
call :sprawdz_node && goto :start
echo Instaluję Node.js (jednorazowo, potrwa około minuty)...
winget install --id OpenJS.NodeJS.LTS -e --source winget --silent --accept-source-agreements --accept-package-agreements
if errorlevel 1 winget upgrade --id OpenJS.NodeJS.LTS -e --source winget --silent --accept-source-agreements --accept-package-agreements
call :sprawdz_node && goto :start
echo.
echo Nie udało się zainstalować Node.js automatycznie.
echo Zainstaluj go ręcznie ze strony https://nodejs.org (wersja LTS) i uruchom ten plik ponownie.
pause
exit /b 1

:start
rem Strony Wystawiarki, które mogą korzystać z pomocnika (Vercel i wersja lokalna).
set "WYSTAWIARKA_ORIGINS=https://wystawiarka.vercel.app,http://localhost:3000"
rem Paczka do pobrania ma gotowy plik pomocnika; w pełnym repozytorium uruchamiamy źródło.
set "HELPER=pomocnik\helper.mjs"
if not exist "%HELPER%" set "HELPER=tools\chatgpt-helper\helper.ts"

echo Pomocnik ChatGPT dla Wystawiarki działa. Nie zamykaj tego okna podczas pracy.
echo Pierwsze połączenie: Wystawiarka - Ustawienia - Generowanie ofert - Połącz konto ChatGPT.
echo.
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "%HELPER%"
echo.
echo Pomocnik się zatrzymał.
pause
exit /b 0

:sprawdz_node
where node >nul 2>nul || exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 24 ? 1 : 0)"
exit /b %errorlevel%