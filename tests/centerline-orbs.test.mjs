import assert from 'node:assert/strict';
import test from 'node:test';
import { CENTERLINE_STYLES, intersectionStyle, ORB_SPEED_MPS, orbCount, orbParameter } from
  '../src/centerline-orbs.mjs';

test('one orb per spacing, at least one', () => {
  assert.equal(orbCount(3), 1);
  assert.equal(orbCount(28), 2);
  assert.equal(orbCount(42), 3);
});

test('orbs run in travel direction at the orb speed and wrap at the lane end', () => {
  assert.equal(orbParameter(0, 30, 0, 1), 0);
  assert.ok(Math.abs(orbParameter(1, 30, 0, 1) - ORB_SPEED_MPS / 30) < 1e-9);   // moves forward
  assert.ok(Math.abs(orbParameter(30 / ORB_SPEED_MPS, 30, 0, 1)) < 1e-9);        // back at the start
  assert.equal(orbParameter(0, 30, 1, 2), 0.5);                                 // evenly spread
  assert.equal(orbParameter(5, 0, 0, 1), 0);
});

test('emphasis for lanes ahead, dim for the others only while some lane is ahead', () => {
  assert.equal(intersectionStyle(true, true), 'emphasis');
  assert.equal(intersectionStyle(false, true), 'dim');
  assert.equal(intersectionStyle(false, false), 'normal');
  assert.ok(CENTERLINE_STYLES.emphasis.radius > CENTERLINE_STYLES.normal.radius);
  assert.ok(CENTERLINE_STYLES.dim.opacity < 0.5);
});
