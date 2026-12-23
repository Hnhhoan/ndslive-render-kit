import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLaneGuidanceGeometry } from '../src/lane-guidance-geometry.mjs';

test('arrow follows the travel oriented centerline and dashes follow both boundaries', () => {
  const geometry = buildLaneGuidanceGeometry([{
    kind: 'source',
    centerlineLocal: [[0, 0, 0], [0, 0, 5], [15, 0, 5]],
    leftBoundaryLocal: [[-1.5, 0, 0], [-1.5, 0, 5], [13.5, 0, 5]],
    rightBoundaryLocal: [[1.5, 0, 0], [1.5, 0, 5], [16.5, 0, 5]],
  }]);
  assert.ok(geometry.sourceBoundaries.length > 0);
  assert.equal(geometry.sourceArrows.length % 9, 0);       // whole triangles
  assert.ok(geometry.sourceArrows.length / 9 > 10);         // smooth: many small pieces
  const vertices = geometry.sourceArrows;
  const arrowTipX = vertices.at(-3);
  const arrowTipZ = vertices.at(-1);
  assert.ok(arrowTipX > vertices[0]);
  assert.ok(Math.abs(arrowTipZ - 5) < 1e-6);
  assert.equal(geometry.inferredArrows.length, 0);
});

test('inferred junction lanes have their own guidance styling geometry', () => {
  const geometry = buildLaneGuidanceGeometry([{
    kind: 'inferred',
    centerlineLocal: [[0, 0, 0], [0, 0, -10]],
    leftBoundaryLocal: [[-1.5, 0, 0], [-1.5, 0, -10]],
    rightBoundaryLocal: [[1.5, 0, 0], [1.5, 0, -10]],
  }]);
  assert.ok(geometry.inferredBoundaries.length > 0);
  const boundaryZ = geometry.inferredBoundaries.filter((_, index) => index % 3 === 2);
  assert.equal(Math.min(...boundaryZ), -10);
  assert.equal(Math.max(...boundaryZ), 0);
  assert.ok(geometry.inferredArrows.length > 0);
  assert.ok(geometry.inferredArrows.at(-1) < geometry.inferredArrows[2]);
});

test('a lane without a direction arrow keeps its boundary guidance', () => {
  const geometry = buildLaneGuidanceGeometry([{
    kind: 'source', showDirectionArrow: false,
    centerlineLocal: [[0, 0, 0], [0, 0, 20]],
    leftBoundaryLocal: [[-1.5, 0, 0], [-1.5, 0, 20]],
    rightBoundaryLocal: [[1.5, 0, 0], [1.5, 0, 20]],
  }]);
  assert.equal(geometry.sourceArrows.length, 0);
  assert.ok(geometry.sourceBoundaries.length > 0);
});

test('road divider has short dashes while outer boundaries are curved and trimmed', () => {
  const lanes = [{
    laneGroupId: 3001, kind: 'source', showDirectionArrow: false,
    leftBoundaryLocal: [[-3, 0, 0], [-3, 0, 20]],
    rightBoundaryLocal: [[0, 0, 0], [0, 0, 20]],
  }, {
    laneGroupId: 3001, kind: 'source', showDirectionArrow: false,
    leftBoundaryLocal: [[0, 0, 20], [0, 0, 0]],
    rightBoundaryLocal: [[3, 0, 0], [3, 0, 20]],
  }];
  const geometry = buildLaneGuidanceGeometry(lanes, {
    groupIds: [3001], endTrimMeters: 1,
    dividerDashMeters: 1.2, dividerGapMeters: 1.3, sampleStepMeters: 0.3,
  });
  const points = [];
  for (let index = 0; index < geometry.sourceBoundaries.length; index += 3) {
    points.push([geometry.sourceBoundaries[index], geometry.sourceBoundaries[index + 2]]);
  }
  const divider = points.filter(([x]) => Math.abs(x) < 0.1).map(([, z]) => z);
  const outer = points.filter(([x]) => x < -2.8).map(([, z]) => z);
  assert.ok(divider.some((z) => z > 1 && z < 2.1));
  assert.ok(!divider.some((z) => z > 2.3 && z < 3.2));
  assert.ok(outer.some((z) => z > 2.3 && z < 3.2));
  assert.ok(Math.min(...outer) >= 1);
  assert.ok(Math.max(...outer) <= 19);
});

test('arrows bend with a curved lane and stay on it', () => {
  const radius = 20;
  const centerlineLocal = Array.from({ length: 13 }, (_, i) => {
    const angle = (i / 12) * Math.PI / 2;               // quarter circle, 3 m-ish polyline pieces
    return [radius - radius * Math.cos(angle), 0, radius * Math.sin(angle)];
  });
  const geometry = buildLaneGuidanceGeometry([{ kind: 'source', centerlineLocal,
    leftBoundaryLocal: centerlineLocal, rightBoundaryLocal: centerlineLocal }]);
  const vertices = geometry.sourceArrows;
  assert.ok(vertices.length > 0);
  for (let i = 0; i < vertices.length; i += 3) {
    const distanceFromCenter = Math.hypot(vertices[i] - radius, vertices[i + 2]);
    assert.ok(Math.abs(distanceFromCenter - radius) < 1.2, `vertex ${i / 3} leaves the lane`);
    assert.equal(vertices[i + 1], 0.09);
  }
});

test('smoothPolyline keeps the ends and rounds corners', async () => {
  const { smoothPolyline } = await import('../src/lane-guidance-geometry.mjs');
  const smooth = smoothPolyline([[0, 0, 0], [0, 0, 10], [10, 0, 10]]);
  assert.deepEqual(smooth[0], [0, 0, 0]);
  assert.deepEqual(smooth.at(-1), [10, 0, 10]);
  assert.ok(smooth.length > 3);
  assert.ok(!smooth.some(([x, , z]) => x === 0 && z === 10));   // the corner is cut
});
