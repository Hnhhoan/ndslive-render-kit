// Which floating centerlines to show (pure, unit-tested).
// Intersection lanes (lane groups of type intersection, metadata kind 'inferred') are always shown, wherever the
// vehicle is: they carry the signal colours. Road lanes are shown only as descendants of the current lane along
// nextLaneIds, up to MAX_CENTERLINE_STEPS generations (step 1 = its next lanes, step 2 = their next lanes, ...);
// the current road lane itself and all other road lanes stay hidden.
export const MAX_CENTERLINE_STEPS = 5;

/** Descendants of a lane per generation: [[next lanes], [their next lanes], ...] (each lane once, current lane excluded). */
export function descendantSteps(lanes, currentLaneId, maxSteps = MAX_CENTERLINE_STEPS) {
  const byId = new Map((lanes || []).map((lane) => [lane.laneId, lane]));
  const steps = [];
  const current = byId.get(currentLaneId);
  if (!current) return steps;
  const visited = new Set([currentLaneId]);
  let frontier = [current];
  for (let step = 1; step <= maxSteps && frontier.length; step += 1) {
    const next = [];
    for (const lane of frontier) {
      for (const id of lane.nextLaneIds || []) {
        if (visited.has(id) || !byId.has(id)) continue;
        visited.add(id);
        next.push(byId.get(id));
      }
    }
    if (next.length) steps.push(next.map((lane) => lane.laneId));
    frontier = next;
  }
  return steps;
}

export function centerlinesAhead(lanes, currentLaneId, maxSteps = MAX_CENTERLINE_STEPS) {
  return new Set(descendantSteps(lanes, currentLaneId, maxSteps).flat());
}

/** Intersection lane (lane group type INTERSECTION): its centerline is always shown and takes the signal colour. */
export function isIntersectionLane(lane) {
  return lane?.kind === 'inferred';
}

export function centerlineVisible(lane, shownAhead) {
  return isIntersectionLane(lane) || shownAhead.has(lane?.laneId);
}

/** Intersection lanes to emphasize: those among the descendants, plus the current lane when it is one. */
export function emphasizedIntersectionLanes(lanes, currentLaneId, maxSteps = MAX_CENTERLINE_STEPS) {
  const byId = new Map((lanes || []).map((lane) => [lane.laneId, lane]));
  const ids = [...centerlinesAhead(lanes, currentLaneId, maxSteps)];
  if (isIntersectionLane(byId.get(currentLaneId))) ids.push(currentLaneId);
  return new Set(ids.filter((id) => isIntersectionLane(byId.get(id))));
}


// ------------------------------------------------------------------ across tile borders (2026-12-23)

/** How near (metres) the start of a lane in another tile must be to the end of a lane that leaves its tile. */
export const BORDER_JOIN_METRES = 1.5;
/** How far (degrees) the two directions may differ at such a join. */
export const BORDER_JOIN_DEGREES = 45;

function direction(points, fromEnd) {
  // the direction of the last (or first) segment longer than 1 cm, on the ground (x, z)
  const n = points.length;
  for (let i = 1; i < n; i += 1) {
    const [a, b] = fromEnd ? [points[n - 1 - i], points[n - i]] : [points[i - 1], points[i]];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const length = Math.hypot(dx, dz);
    if (length > 0.01) return [dx / length, dz / length];
  }
  return null;
}

/**
 * The lanes ahead of a lane, per tile, also across tile borders: Map tileId -> Set of laneIds.
 *
 * tiles: Map tileId -> { lanes (metadata lanes), position ([x, y, z] of the tile's origin in the scene) }.
 * In a tile the walk follows nextLaneIds, as descendantSteps does. The tile's metadata does not say what comes after
 * its border (the zero-length border lanes are not in it), so a lane with no next lane in its tile continues with the
 * lanes of the other loaded tiles whose centerline starts within BORDER_JOIN_METRES of its end and heads the same
 * way (within BORDER_JOIN_DEGREES). Up to maxSteps generations, as centerlinesAhead.
 */
export function centerlinesAheadAcrossTiles(tiles, tileId, laneId, maxSteps = MAX_CENTERLINE_STEPS) {
  const shown = new Map();
  const entry = tiles?.get(tileId);
  const byTile = new Map([...(tiles || new Map())].map(([id, t]) => [id, new Map((t.lanes || []).map((l) => [l.laneId, l]))]));
  if (!entry || !byTile.get(tileId)?.has(laneId)) return shown;
  const world = (id, point) => {
    const p = tiles.get(id).position || [0, 0, 0];                 // [x, y, z] or a three.js Vector3
    const [px, py, pz] = [p.x ?? p[0] ?? 0, p.y ?? p[1] ?? 0, p.z ?? p[2] ?? 0];
    return [point[0] + px, (point[1] || 0) + py, point[2] + pz];
  };
  const cos = Math.cos(BORDER_JOIN_DEGREES * Math.PI / 180);
  const across = (id, lane) => {
    const line = lane.centerlineLocal || [];
    const out = direction(line, true);
    if (line.length < 2 || !out) return [];
    const end = world(id, line[line.length - 1]);
    const found = [];
    for (const [otherId, other] of tiles) {
      if (otherId === id) continue;
      for (const candidate of other.lanes || []) {
        const start = candidate.centerlineLocal?.[0];
        const into = direction(candidate.centerlineLocal || [], false);
        if (!start || !into) continue;
        const p = world(otherId, start);
        if (Math.hypot(p[0] - end[0], p[2] - end[2]) <= BORDER_JOIN_METRES && out[0] * into[0] + out[1] * into[1] >= cos) {
          found.push([otherId, candidate]);
        }
      }
    }
    return found;
  };
  const key = (id, lane) => `${id}:${lane}`;
  const visited = new Set([key(tileId, laneId)]);
  let frontier = [[tileId, byTile.get(tileId).get(laneId)]];
  for (let step = 1; step <= maxSteps && frontier.length; step += 1) {
    const next = [];
    for (const [id, lane] of frontier) {
      const lanes = byTile.get(id);
      const inTile = (lane.nextLaneIds || []).filter((n) => lanes.has(n)).map((n) => [id, lanes.get(n)]);
      for (const [nextTile, nextLane] of inTile.length ? inTile : across(id, lane)) {
        const k = key(nextTile, nextLane.laneId);
        if (visited.has(k)) continue;
        visited.add(k);
        next.push([nextTile, nextLane]);
        if (!shown.has(nextTile)) shown.set(nextTile, new Set());
        shown.get(nextTile).add(nextLane.laneId);
      }
    }
    frontier = next;
  }
  return shown;
}
