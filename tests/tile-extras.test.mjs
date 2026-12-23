import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtras, dashes, legend } from
  '../src/tile-extras-geometry.mjs';

test('extras become buckets of triangles, poles, traffic lights and speed labels', () => {
  const line = [[0, 0, 0], [0, 0, -30]];
  const extras = {
    boundaries: [{ kind: 'dashed', color: 'WHITE', widthCm: 12, dashLengthCm: 300, dashSpacingCm: 600, pointsLocal: line },
      { kind: 'virtual', pointsLocal: line }],
    surfacePolygons: [{ logicalType: 'CROSSWALK', positionsLocal: [[0, 0, 0], [3, 0, 0], [3, 0, -3]], indices: [0, 1, 2] }],
    surfaceLines: [{ markingType: 'STOP_LINE', color: 'WHITE', widthCm: 50, pointsLocal: [[0, 0, 0], [3, 0, 0]] }],
    poles: [{ type: 'LIGHT_POLE', positionLocal: [1, 0, 1], heightM: 6 }],
    positionRules: [{ type: 'TRAFFIC_LIGHTS', pointsLocal: [[0, 0, -30]] }],
    rangeRules: [{ type: 'SPEED_LIMIT', value: 50, laneGroupId: 7 }],
  };
  const metadata = { laneGroups: [{ laneGroupId: 7, laneIds: [1] }], lanes: [{ laneId: 1, centerlineLocal: line }] };
  const built = buildExtras(extras, metadata);
  assert.equal(built.roadSurfaces.get('surface:CROSSWALK').positions.length, 9);
  assert.ok(built.markings.has('dashed:WHITE'));
  assert.ok(built.markings.has('line:STOP_LINE:WHITE'));
  assert.equal(built.virtualLines.length, 1);
  assert.equal(built.poles[0].radius, 0.12);
  assert.equal(built.lights.length, 1);
  assert.equal(built.labels[0].text, '50');
  assert.equal(dashes(line, 3, 6).length, 4);
  assert.ok(legend(built).some((row) => row.label.startsWith('traffic lights')));
});

test('empty extras build nothing', () => {
  const built = buildExtras({}, {});
  assert.equal(built.markings.size + built.roadSurfaces.size + built.landmarks.size, 0);
});

test('boundary pieces from the tile (one boundary dashed, then solid) and unknown marking types are drawn as the data says', () => {
  const line = (x0, x1) => [[x0, 0, 0], [x1, 0, 0]];
  const built = buildExtras({ boundaries: [
    { boundaryId: 7, piece: 0, rangeCm: [0, 6000], kind: 'dashed', markingType: 'DASHED_LINE', color: 'WHITE', widthCm: 12, dashLengthCm: 300, dashSpacingCm: 600, pointsLocal: line(0, 60) },
    { boundaryId: 7, piece: 1, rangeCm: [6000, 10000], kind: 'solid', markingType: 'SOLID_LINE', color: 'WHITE', widthCm: 12, pointsLocal: line(60, 100) },
    { boundaryId: 8, piece: 0, kind: 'unknown', markingType: 'SOMETHING_NEW', color: 'WHITE', widthCm: 0, pointsLocal: line(0, 30) },
  ] });
  const keys = [...built.markings.keys()];
  assert.ok(keys.includes('dashed:WHITE') && keys.includes('solid:WHITE'), keys.join(','));
  assert.ok(keys.includes('unknown:WHITE'), 'an unknown marking type is drawn as a thin marking, not hidden or made solid');
  assert.equal(built.virtualLines.length, 0);
});

test('speed labels go on the lanes a rule applies to: a lane mask names them, one label per lane', () => {
  const lane = (id, x) => ({ laneId: id, centerlineLocal: [[x, 0, 0], [x, 0, -10], [x, 0, -20]] });
  const metadata = { laneGroups: [{ laneGroupId: 7, laneIds: [70, 71, 72] }], lanes: [lane(70, 0), lane(71, 3), lane(72, 6)] };
  const rule = (value, more) => ({ laneGroupId: 7, type: 'SPEED_LIMIT_METRIC', value, ...more });
  const placed = (rules) => buildExtras({ rangeRules: rules }, metadata).labels.map((l) => [l.text, l.point[0]]);
  // 30 on lane 1 only: not on lane 0, and the group's 50 still shows on lane 0
  assert.deepEqual(placed([rule(30, { completeGroup: false, laneIndices: [1] }), rule(50, { completeGroup: true })]),
    [['30', 3], ['50', 0]]);
  // different limits per lane all show
  assert.deepEqual(placed([rule(30, { completeGroup: false, laneIndices: [1, 2] }), rule(50, { completeGroup: false, laneIndices: [0] })]),
    [['30', 3], ['30', 6], ['50', 0]]);
  // a rule on some lanes without the lanes it is on (older extras) gets no label rather than one on lane 0
  assert.deepEqual(placed([rule(30, { completeGroup: false })]), []);
});
