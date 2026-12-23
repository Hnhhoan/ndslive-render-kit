#!/usr/bin/env node
// Compare the kit with folders that still hold their own copies (until they consume the packages):
//   node tools/check-copies.mjs <folder> [<folder> ...]
// Each kit file (src/*, python/ndslive_gateway_convert/{convert_tile,decode_tile,tile_extras}.py) found by name in a
// folder must be byte-identical. Exit code 1 when any differs, so it can run in CI or before tagging a release.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url);
const kit = [
  ...readdirSync(new URL('src/', root)).map((name) => ['src', name]),
  ...['convert_tile.py', 'decode_tile.py', 'tile_extras.py'].map((name) => ['python/ndslive_gateway_convert', name]),
];
const folders = process.argv.slice(2);
if (!folders.length) {
  console.error('usage: node tools/check-copies.mjs <folder> [<folder> ...]');
  process.exit(2);
}
let differing = 0;
for (const folder of folders) {
  const rows = [];
  for (const [dir, name] of kit) {
    const copy = join(folder, name);
    if (!existsSync(copy)) continue;
    const same = readFileSync(copy).equals(readFileSync(new URL(`${dir}/${name}`, root)));
    if (!same) differing += 1;
    rows.push(`  ${same ? 'same     ' : 'DIFFERENT'} ${name}`);
  }
  console.log(`${folder}\n${rows.length ? rows.join('\n') : '  (no kit files here)'}`);
}
process.exit(differing ? 1 : 0);
