// Glowing orbs that run along the intersection centerlines in the direction of travel (pure, unit-tested).
// Centerline points are stored in travel direction, so t = 0 is the lane start and t = 1 its end.
export const ORB_SPEED_MPS = 6;          // running speed along the lane
export const ORB_SPACING_M = 14;         // one orb per this many metres of lane (at least one)

// Highlight styles of an intersection centerline: the lanes ahead of the vehicle (within 5 generations)
// are emphasized, the other intersection lanes are dimmed while some lane is emphasized; otherwise normal.
export const CENTERLINE_STYLES = Object.freeze({
  normal: { radius: 0.045, opacity: 1, orbRadius: 0.1, haloSize: 0.7, orbOpacity: 0.95 },
  emphasis: { radius: 0.1, opacity: 1, orbRadius: 0.16, haloSize: 1.1, orbOpacity: 1 },
  dim: { radius: 0.045, opacity: 0.22, orbRadius: 0.08, haloSize: 0.5, orbOpacity: 0.2 },
});

export function orbCount(lengthM, spacing = ORB_SPACING_M) {
  return Math.max(1, Math.round(lengthM / spacing));
}

/** Arc-length parameter (0..1) of orb `index` of `count` at time `elapsedS`; orbs are evenly spread. */
export function orbParameter(elapsedS, lengthM, index, count, speed = ORB_SPEED_MPS) {
  if (!(lengthM > 0)) return 0;
  const t = (elapsedS * speed) / lengthM + index / count;
  return t - Math.floor(t);
}

/** Style of each intersection lane: emphasis for lanes ahead, dim for the others while any lane is ahead. */
export function intersectionStyle(isAhead, anyAhead) {
  if (isAhead) return 'emphasis';
  return anyAhead ? 'dim' : 'normal';
}
