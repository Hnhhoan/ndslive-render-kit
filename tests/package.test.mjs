import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const src = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('every file of TILE_SCENE_FILES is in the package', () => {
  const list = src('tile-scene.js').match(/TILE_SCENE_FILES = Object\.freeze\(\[([^\]]*)\]/)[1];
  const files = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const present = new Set(readdirSync(new URL('../src/', import.meta.url)));
  for (const name of files) assert.ok(present.has(name), `${name} missing`);
});

test('every relative import inside the package resolves to a file of the package', () => {
  const present = new Set(readdirSync(new URL('../src/', import.meta.url)));
  for (const name of present) {
    for (const [, target] of src(name).matchAll(/from '\.\/([^']+)'/g)) {
      const hit = [target, `${target}.js`, `${target}.mjs`].some((candidate) => present.has(candidate));
      assert.ok(hit, `${name} imports ./${target}`);
    }
  }
});

test('.mjs files import with full file names (webpack resolves .mjs imports fully specified)', () => {
  for (const name of readdirSync(new URL('../src/', import.meta.url)).filter((n) => n.endsWith('.mjs'))) {
    for (const [, target] of src(name).matchAll(/from '(\.[^']+)'/g)) {
      assert.match(target, /\.(m?js)$/, `${name} imports ${target}`);
    }
  }
});

test('package.json has no "type": "module" (the .js files use extensionless imports)', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.type, undefined);
  assert.equal(pkg.exports['./*'], './src/*');
});
