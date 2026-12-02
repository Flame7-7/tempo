import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';

const dist = new URL('../dist/', import.meta.url);
const release = new URL('../release/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', dist), 'utf8'));
const entries = {};
const mtime = new Date(2020, 0, 1);

for (const file of ['background.js', 'content.js', 'inject.js', 'manifest.json', 'popup.css', 'popup.html', 'popup.js']) {
  entries[file] = [await readFile(new URL(file, dist)), { mtime }];
}
entries.LICENSE = [await readFile(new URL('../LICENSE', import.meta.url)), { mtime }];
await mkdir(release, { recursive: true });
const name = 'tempo-' + manifest.version + '.zip';
await writeFile(new URL(name, release), zipSync(entries, { level: 9 }));
console.log('Packaged release/' + name);
