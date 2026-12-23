import test from 'node:test';
import assert from 'node:assert/strict';
import { bicycleIntersectionLanes, DEFAULT_RENDER_VISIBILITY, INTERSECTION_GUIDES_KEY, intersectionGuidesShown,
  RENDER_DISPLAY_TOGGLES }
  from '../src/intersection-guides.mjs';

const bicycle = { functionalLaneType: 'NORMAL_LANE', accessLaneTypes: ['BICYCLE_LANE'] };

test('the switch is off unless it is turned on', () => {
  assert.equal(intersectionGuidesShown(DEFAULT_RENDER_VISIBILITY), false);
  assert.equal(intersectionGuidesShown({}), false);
  assert.equal(intersectionGuidesShown(undefined), false);
  assert.equal(intersectionGuidesShown({ [INTERSECTION_GUIDES_KEY]: true }), true);
  assert.equal(intersectionGuidesShown({ [INTERSECTION_GUIDES_KEY]: false }), false);
  assert.deepEqual(RENDER_DISPLAY_TOGGLES.map(([key]) => key), [INTERSECTION_GUIDES_KEY]);
});

test('only the bicycle lanes in junctions keep their arrows', () => {
  const lanes = [
    { laneId: 1, kind: 'inferred', laneType: bicycle },        // bicycle lane in the junction: kept
    { laneId: 2, kind: 'inferred' },                           // car lane in the junction: hidden
    { laneId: 3, kind: 'source', laneType: bicycle },          // bicycle lane on the road: not a junction lane
    { laneId: -4, kind: 'inferred', laneType: { accessLaneTypes: ['BUS_LANE'] } },
  ];
  assert.deepEqual(bicycleIntersectionLanes(lanes).map((lane) => lane.laneId), [1]);
  assert.deepEqual(bicycleIntersectionLanes(undefined), []);
});
