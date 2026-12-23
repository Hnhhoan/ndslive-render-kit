import assert from 'node:assert/strict';
import test from 'node:test';
import { bicycleIconPlacements, bicycleLaneIds, iconQuads, iconStations, isBicycleLane, ICON_LENGTH_M } from
  '../src/bicycle-lane-icons.mjs';

const straight = (laneId, length, kind = 'source', width = 1.5) => ({
  laneId, kind,
  centerlineLocal: [[0, 0, 0], [length, 0, 0]],                    // eastbound
  leftBoundaryLocal: [[0, 0, -width / 2], [length, 0, -width / 2]], // north side
  rightBoundaryLocal: [[0, 0, width / 2], [length, 0, width / 2]],
});

test('icons sit between the direction arrows (12, 36, 60 m) and short lanes get one', () => {
  assert.deepEqual(iconStations(100), [24, 48, 72, 96]);
  assert.deepEqual(iconStations(13), [Math.max(ICON_LENGTH_M, 13 * 0.22)]);
  assert.deepEqual(iconStations(3), []);
});

test('only road bicycle lanes of the lookup get icons, sized to the lane', () => {
  const lanes = [straight(4, 60), straight(1, 60), straight(1043, 30, 'inferred'), straight(5, 13, 'source', 1.2)];
  const placed = bicycleIconPlacements(lanes, ['4', 1043, 5]);
  assert.deepEqual([...new Set(placed.map((p) => p.laneId))], [4, 5]);   // car lane 1 and intersection lane 1043: none
  assert.equal(placed.filter((p) => p.laneId === 4).length, 2);
  assert.ok(Math.abs(placed[0].width - 0.975) < 1e-9);                   // 0.65 × 1.5 m
  assert.ok(Math.abs(placed.at(-1).width - 0.78) < 1e-9);                // 0.65 × 1.2 m
  assert.deepEqual(bicycleIconPlacements(lanes, []), []);
});

test('the picture points in travel direction, its width lies across the lane', () => {
  const { positions, uvs } = iconQuads([{ x: 10, z: 0, dx: 1, dz: 0, width: 1 }], 2, 0.09);
  assert.equal(positions.length, 18); assert.equal(uvs.length, 12);
  const at = (u, v) => { for (let i = 0; i < 6; i += 1) if (uvs[2 * i] === u && uvs[2 * i + 1] === v) return positions.slice(3 * i, 3 * i + 3); return null; };
  assert.deepEqual(at(0, 0), [9, 0.09, -0.5]);      // rear, left (north) of an eastbound lane
  assert.deepEqual(at(1, 1), [11, 0.09, 0.5]);      // front, right (south)
});

test('bicycle lanes come from the NDS.Live lane type, the MAPEM lookup only adds older tiles\' lanes', () => {
  const bike = { laneType: { functionalLaneType: 'NORMAL_LANE', accessLaneTypes: ['BICYCLE_LANE'], roadForm: 'ANY' } };
  const bus = { laneType: { functionalLaneType: 'NORMAL_LANE', accessLaneTypes: ['BUS_LANE'], roadForm: 'ANY' } };
  const metadata = { lanes: [{ laneId: 4, ...bike }, { laneId: 3, ...bus }, { laneId: 1, laneType: null }] };
  assert.equal(isBicycleLane(metadata.lanes[0]), true);
  assert.equal(isBicycleLane(metadata.lanes[1]), false);
  assert.deepEqual(bicycleLaneIds(metadata), [4]);
  assert.deepEqual(bicycleLaneIds(metadata, { bicycleLanes: [1043, '4'] }), [4, 1043]);
  assert.deepEqual(bicycleLaneIds({ lanes: [{ laneId: 1 }] }, null), []);
});
