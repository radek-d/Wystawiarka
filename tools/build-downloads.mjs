// Pliki do pobrania ze strony, budowane przed „npm run dev” i „npm run build”, żeby zawsze pasowały do wdrożonej wersji:
//   public/wystawiarka-wtyczka.zip   sama wtyczka (pliki w głównym folderze ZIP-a)
//   public/wystawiarka-pomocnik.zip  pomocnik ChatGPT, plik startowy, wtyczka i instrukcja
//   public/install.ps1               instalator jednym poleceniem, pobiera drugi ZIP
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'public');
const UTF8_NAMES = 0x0800;
const DEFLATE = 8;
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // stała data: ten sam kod daje ten sam plik

/** @param {[string, Buffer][]} entries nazwa w ZIP-ie i treść */
function zip(entries) {
  const files = [];
  const directory = [];
  let offset = 0;
  for (const [file, data] of entries) {
    const packed = deflateRawSync(data);
    const name = Buffer.from(file);
    // Wspólna część nagłówka pliku i wpisu w spisie treści ZIP-a.
    const info = Buffer.alloc(26);
    [20, UTF8_NAMES, DEFLATE, 0, DOS_DATE].forEach((v, i) => info.writeUInt16LE(v, i * 2));
    [crc32(data), packed.length, data.length].forEach((v, i) => info.writeUInt32LE(v, 10 + i * 4));
    info.writeUInt16LE(name.length, 22);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    info.copy(entry, 6);
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, name);

    const local = Buffer.concat([Buffer.from('PK\x03\x04'), info, name, packed]);
    files.push(local);
    offset += local.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, index, end]);
}

const read = (file) => readFileSync(path.join(root, file));
const extension = readdirSync(path.join(root, 'extension'), { withFileTypes: true })
  .filter((f) => f.isFile()).map((f) => f.name).sort().map((name) => [name, read(`extension/${name}`)]);

// Pomocnik w jednym pliku .mjs: tylko moduły wbudowane w Node, bez npm install u pracownic.
const helper = execFileSync(process.execPath, [path.join(root, 'node_modules/rolldown/bin/cli.mjs'),
  'tools/chatgpt-helper/helper.ts', '-p', 'node', '-f', 'esm', '-o', '.next/pomocnik/helper.mjs'], { cwd: root }) && read('.next/pomocnik/helper.mjs');
const startFile = 'Uruchom pomocnika ChatGPT.cmd';
// Windows wymaga w plikach .cmd końców wierszy CRLF, a build na Vercelu może mieć LF.
const start = Buffer.from(read(startFile).toString('utf8').replace(/\r?\n/g, '\r\n'));

mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'wystawiarka-wtyczka.zip'), zip(extension));
writeFileSync(path.join(out, 'wystawiarka-pomocnik.zip'), zip([
  ['INSTRUKCJA.md', read('tools/kit/README.md')],
  [startFile, start],
  ['pomocnik/helper.mjs', helper],
  ...extension.map(([name, data]) => [`extension/${name}`, data]),
]));
copyFileSync(path.join(root, 'tools/kit/install.ps1'), path.join(out, 'install.ps1'));
console.log(`Pliki do pobrania gotowe, wtyczka ${JSON.parse(read('extension/manifest.json')).version}`);
