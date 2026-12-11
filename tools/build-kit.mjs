// Buduje paczkę dla pracownic (publiczne repo „Wystawiarka-pomocnik”): wtyczka, pomocnik ChatGPT w jednym pliku, plik startowy, instrukcja.
// Użycie: npm run build:kit [folder docelowy]   (domyślnie ../Wystawiarka-pomocnik; folder .git w środku zostaje).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.resolve(root, process.argv[2] ?? '../Wystawiarka-pomocnik');
// Repozytorium GitHub paczki: z niego install.ps1 pobiera pliki, a README podaje polecenie instalacji.
const repo = process.env.KIT_REPO ?? 'radek-d/Wystawiarka-pomocnik';
const withRepo = (file) => readFileSync(path.join(root, file), 'utf8').replaceAll('__REPO__', repo);
mkdirSync(out, { recursive: true });
for (const dir of ['extension', 'pomocnik']) rmSync(path.join(out, dir), { recursive: true, force: true });

cpSync(path.join(root, 'extension'), path.join(out, 'extension'), { recursive: true });
cpSync(path.join(root, 'Uruchom pomocnika ChatGPT.cmd'), path.join(out, 'Uruchom pomocnika ChatGPT.cmd'));
writeFileSync(path.join(out, 'README.md'), withRepo('tools/kit/README.md'));
writeFileSync(path.join(out, 'install.ps1'), withRepo('tools/kit/install.ps1'));
writeFileSync(path.join(out, '.gitattributes'), '*.cmd text eol=crlf\n');
// Pomocnik w jednym pliku .mjs: tylko moduły wbudowane w Node, bez npm install u pracownic.
execFileSync(process.execPath, [path.join(root, 'node_modules/rolldown/bin/cli.mjs'),
  'tools/chatgpt-helper/helper.ts', '-p', 'node', '-f', 'esm', '-o', path.join(out, 'pomocnik/helper.mjs')], { cwd: root, stdio: 'inherit' });
console.log(`Paczka gotowa: ${out}`);
