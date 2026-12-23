import assert from 'node:assert/strict';
import test from 'node:test';
import { centerlinesAhead, centerlinesAheadAcrossTiles } from
  '../src/centerline-visibility.mjs';

// 1 -> 2 -> 3, 4 ; 3 -> 5 -> 6 -> 7 -> 8 (a chain longer than five steps)
const lanes = [
  { laneId: 1, nextLaneIds: [2] }, { laneId: 2, nextLaneIds: [3, 4] },
  { laneId: 3, nextLaneIds: [5] }, { laneId: 4, nextLaneIds: [] },
  { laneId: 5, nextLaneIds: [6] }, { laneId: 6, nextLaneIds: [7] },
  { laneId: 7, nextLaneIds: [8] }, { laneId: 8, nextLaneIds: [1] },   // loop back to the start
  { laneId: 9, nextLaneIds: [] },
];
const sorted = (set) => [...set].sort((a, b) => a - b);

test('descendants up to five generations are shown, not the current lane', () => {
  // step 1: 2 · step 2: 3, 4 · step 3: 5 · step 4: 6 · step 5: 7 (8 is the sixth step)
  assert.deepEqual(sorted(centerlinesAhead(lanes, 1)), [2, 3, 4, 5, 6, 7]);
});

test('the step limit can be changed and loops do not show the current lane', () => {
  assert.deepEqual(sorted(centerlinesAhead(lanes, 1, 2)), [2, 3, 4]);
  assert.ok(!centerlinesAhead(lanes, 5, 10).has(5));
});

test('unknown lane or a lane without successors shows nothing', () => {
  assert.equal(centerlinesAhead(lanes, 999).size, 0);
  assert.equal(centerlinesAhead(lanes, 9).size, 0);
  assert.equal(centerlinesAhead(lanes, null).size, 0);
});

test('descendants per generation for the signal lookup', async () => {
  const { descendantSteps } = await import('../src/centerline-visibility.mjs');
  assert.deepEqual(descendantSteps(lanes, 1, 3), [[2], [3, 4], [5]]);
  assert.deepEqual(descendantSteps(lanes, 999), []);
});

test('intersection lanes are always visible, road lanes only when ahead', async () => {
  const { centerlineVisible, isIntersectionLane } = await import('../src/centerline-visibility.mjs');
  const ahead = new Set([2]);
  assert.equal(centerlineVisible({ laneId: 47, kind: 'inferred' }, new Set()), true);
  assert.equal(centerlineVisible({ laneId: 2, kind: 'source' }, ahead), true);
  assert.equal(centerlineVisible({ laneId: 3, kind: 'source' }, ahead), false);
  assert.equal(isIntersectionLane({ kind: 'source' }), false);
});

test('the own intersection lane is emphasized together with the intersection lanes ahead', async () => {
  const { emphasizedIntersectionLanes } = await import('../src/centerline-visibility.mjs');
  const graph = [
    { laneId: 1, kind: 'source', nextLaneIds: [47, 48] },
    { laneId: 47, kind: 'inferred', nextLaneIds: [21] },
    { laneId: 48, kind: 'inferred', nextLaneIds: [22] },
    { laneId: 21, kind: 'source', nextLaneIds: [60] },
    { laneId: 22, kind: 'source', nextLaneIds: [] },
    { laneId: 60, kind: 'inferred', nextLaneIds: [] },
  ];
  const sorted = (set) => [...set].sort((a, b) => a - b);
  assert.deepEqual(sorted(emphasizedIntersectionLanes(graph, 1)), [47, 48, 60]);   // road lane: only lanes ahead
  assert.deepEqual(sorted(emphasizedIntersectionLanes(graph, 47)), [47, 60]);      // in the junction: own lane too
  assert.deepEqual(sorted(emphasizedIntersectionLanes(graph, 22)), []);
});

// The Tile Selector's level-15 tiles -2006763813 and -2006763814 (gateway metadata, 2026-12-23): lane 962 ends at the
// border, lane 967 of the next tile starts 0.7 m on; their border lanes 230000220 / 230000218 are not in the metadata.
// Tile origins 0.0054932 deg of longitude apart (371.8 m at 52.53 deg).
const lineX = (x0, x1, z0, z1, n = 5) => Array.from({ length: n }, (_, i) => [x0 + (x1 - x0) * i / (n - 1), 0, z0 + (z1 - z0) * i / (n - 1)]);
const tiles = new Map([
  [-2006763813, { position: [0, 0, 0], lanes: [
    { laneId: 962, nextLaneIds: [230000220], centerlineLocal: lineX(185.63, -185.48, -69.42, -119.66) },
    { laneId: 963, nextLaneIds: [], centerlineLocal: lineX(-185.48, 185.63, -125, -75) }] }],         // the other way
  [-2006763814, { position: [-371.78, 0, 0], lanes: [
    { laneId: 967, nextLaneIds: [968], centerlineLocal: lineX(185.58, -185.52, -119.73, -154.01) },
    { laneId: 968, nextLaneIds: [], centerlineLocal: lineX(-185.52, -200, -154.01, -160) },
    { laneId: 969, nextLaneIds: [], centerlineLocal: lineX(185.58, 200, -119.73, -100) },            // starts there, heads back
    { laneId: 970, nextLaneIds: [], centerlineLocal: lineX(150, 100, -119.73, -140) }] }],            // too far from the end
]);

test('lanes ahead continue in the next tile', () => {
  const ahead = centerlinesAheadAcrossTiles(tiles, -2006763813, 962);
  assert.deepEqual([...(ahead.get(-2006763814) || [])].sort(), [967, 968]);
  assert.equal(ahead.has(-2006763813), false);                  // the lane itself is not shown
});

test('within one tile the walk is the in-tile one', () => {
  const single = new Map([[1, { position: [0, 0, 0], lanes: lanes.map((l) => ({ ...l, centerlineLocal: lineX(0, 1, 0, 0) })) }]]);
  assert.deepEqual([...centerlinesAheadAcrossTiles(single, 1, 1).get(1)].sort((a, b) => a - b),
    [...centerlinesAhead(lanes, 1)].sort((a, b) => a - b));
  assert.equal(centerlinesAheadAcrossTiles(tiles, -2006763813, 999).size, 0);
});
