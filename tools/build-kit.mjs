// Buduje paczkę dla pracownic (publiczne repo „Wystawiarka-pomocnik”): wtyczka, pomocnik ChatGPT w jednym pliku, plik startowy, instrukcja.
// Użycie: npm run build:kit [folder docelowy]   (domyślnie ../Wystawiarka-pomocnik; folder .git w środku zostaje).
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.resolve(root, process.argv[2] ?? '../Wystawiarka-pomocnik');
mkdirSync(out, { recursive: true });
for (const dir of ['extension', 'pomocnik']) rmSync(path.join(out, dir), { recursive: true, force: true });

cpSync(path.join(root, 'extension'), path.join(out, 'extension'), { recursive: true });
cpSync(path.join(root, 'Uruchom pomocnika ChatGPT.cmd'), path.join(out, 'Uruchom pomocnika ChatGPT.cmd'));
cpSync(path.join(root, 'tools/kit/README.md'), path.join(out, 'README.md'));
writeFileSync(path.join(out, '.gitattributes'), '*.cmd text eol=crlf\n');
// Pomocnik w jednym pliku .mjs: tylko moduły wbudowane w Node, bez npm install u pracownic.
execFileSync(process.execPath, [path.join(root, 'node_modules/rolldown/bin/cli.mjs'),
  'tools/chatgpt-helper/helper.ts', '-p', 'node', '-f', 'esm', '-o', path.join(out, 'pomocnik/helper.mjs')], { cwd: root, stdio: 'inherit' });
console.log(`Paczka gotowa: ${out}`);
