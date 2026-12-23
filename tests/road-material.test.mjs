import assert from 'node:assert/strict';
import test from 'node:test';
import { ASPHALT_TILE_METERS, planarUvs } from
  '../src/road-material-uv.mjs';

test('planar asphalt UVs follow x and -z in metres / tile size', () => {
  const uvs = planarUvs([0, 0, 0, 12, 0, -6, -3, 5, 3]);
  assert.deepEqual(Array.from(uvs, (v) => v + 0), [0, 0, 12 / ASPHALT_TILE_METERS, 1, -0.5, -0.5]);
});

test('a node transform moves the UVs into the shared tile frame', () => {
  const translate = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6, 0, -12, 1];   // column-major, +6 x, -12 z
  const uvs = planarUvs([0, 0, 0], ASPHALT_TILE_METERS, translate);
  assert.deepEqual(Array.from(uvs), [1, 2]);
});
