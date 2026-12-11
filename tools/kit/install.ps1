# Instalator pomocnika Wystawiarki jednym poleceniem (Windows 10/11):
#   irm https://raw.githubusercontent.com/__REPO__/main/install.ps1 | iex
# Pobiera paczkę z GitHuba, instaluje Node.js, tworzy skróty (pulpit i autostart) i uruchamia pomocnika.
# Ponowne uruchomienie = aktualizacja.
$ErrorActionPreference = 'Stop'
$repo = '__REPO__'
$dir = Join-Path $env:USERPROFILE 'Wystawiarka-pomocnik'

Write-Host 'Wystawiarka - instalacja pomocnika' -ForegroundColor Cyan

# 1. Pobierz i rozpakuj najnowszą paczkę.
$tmp = Join-Path $env:TEMP ('wystawiarka-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
$zip = Join-Path $tmp 'paczka.zip'
Write-Host 'Pobieram paczke z GitHuba...'
Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$repo/archive/refs/heads/main.zip" -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $tmp
$src = Get-ChildItem -Path $tmp -Directory | Select-Object -First 1
# Zatrzymaj działającego pomocnika, żeby można było podmienić jego plik.
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*pomocnik\helper.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
New-Item -ItemType Directory -Path $dir -Force | Out-Null
Copy-Item -Path (Join-Path $src.FullName '*') -Destination $dir -Recurse -Force
Remove-Item -Path $tmp -Recurse -Force
Get-ChildItem -Path $dir -Recurse -File | Unblock-File
Write-Host "Pliki: $dir"

# 2. Node.js 24+ (bez niego pomocnik nie ruszy).
$env:Path += ";$env:ProgramFiles\nodejs"
function Test-Node { try { [int]((& node -p 'process.versions.node') -split '\.')[0] -ge 24 } catch { $false } }
if (-not (Test-Node)) {
  Write-Host 'Instaluje Node.js (okolo minuty)...'
  winget install --id OpenJS.NodeJS.LTS -e --source winget --silent --accept-package-agreements
  if (-not (Test-Node)) { winget upgrade --id OpenJS.NodeJS.LTS -e --source winget --silent --accept-package-agreements }
  if (-not (Test-Node)) { throw 'Nie udalo sie zainstalowac Node.js. Zainstaluj go recznie z https://nodejs.org (wersja LTS) i uruchom instalacje ponownie.' }
}

# 3. Skróty: na pulpicie i w autostarcie (pomocnik startuje razem z Windows, zminimalizowany).
$cmd = Join-Path $dir 'Uruchom pomocnika ChatGPT.cmd'
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Startup'))) {
  $lnk = $shell.CreateShortcut((Join-Path $folder 'Pomocnik ChatGPT - Wystawiarka.lnk'))
  $lnk.TargetPath = $cmd
  $lnk.WorkingDirectory = $dir
  $lnk.WindowStyle = 7
  $lnk.Save()
}

# 4. Uruchom pomocnika i pokaż, co zostało do zrobienia ręcznie (wtyczki przeglądarka nie pozwala zainstalować automatycznie).
Start-Process -FilePath $cmd -WorkingDirectory $dir -WindowStyle Minimized
Invoke-Item (Join-Path $dir 'extension')
Write-Host ''
Write-Host 'Gotowe. Pomocnik dziala w zminimalizowanym oknie i bedzie sie uruchamial razem z Windows.' -ForegroundColor Green
Write-Host 'Zostaly 2 kroki (jednorazowo):'
Write-Host '  1. Wtyczka: w chrome://extensions albo opera://extensions wlacz Tryb dewelopera,'
Write-Host "     kliknij 'Zaladuj rozpakowane' i wybierz otwarty folder: $dir\extension"
Write-Host '  2. Wystawiarka: Ustawienia -> Generowanie ofert -> Polacz konto ChatGPT.'
Start-Process 'https://wystawiarka.vercel.app/settings/ai'
