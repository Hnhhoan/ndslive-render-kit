// Bicycle pictograms painted on bicycle lanes (Radfahrstreifen). Pure functions (no three.js) so they can be
// unit-tested; bicycle-lane-icons.js turns the quads into one textured mesh per tile.
// Which lanes are bicycle lanes comes from the tile itself: NDS.Live LaneCharacteristicsLayer attribute LANE_TYPE with
// access type BICYCLE_LANE (gateway metadata lane.laneType.accessLaneTypes). The MAPEM/SPATEM lookup
// (gateway spat-lookup `bicycleLanes`) is only a fallback for tiles converted before lane types were encoded.

/** True when the gateway metadata of a lane marks it as a bicycle lane (NDS.Live LANE_TYPE access BICYCLE_LANE). */
export function isBicycleLane(lane) {
  return Boolean(lane?.laneType?.accessLaneTypes?.includes('BICYCLE_LANE'));
}

/** Bicycle lane IDs of a tile: from its lane types, plus the MAPEM lookup's list (fallback for older tiles). */
export function bicycleLaneIds(metadata, lookup = null) {
  const ids = (metadata?.lanes || []).filter(isBicycleLane).map((lane) => Number(lane.laneId));
  for (const id of lookup?.bicycleLanes || []) ids.push(Number(id));
  return [...new Set(ids)].sort((a, b) => a - b);
}

export const ICON_LENGTH_M = 1.8;          // along the lane (stretched like the painted symbol)
export const ICON_MAX_WIDTH_M = 1.0;       // across the lane
export const ICON_WIDTH_SHARE = 0.65;      // of the lane width
export const ICON_SPACING_M = 24;          // same rhythm as the direction arrows, half a period apart
export const ICON_HEIGHT_M = 0.09;         // same paint height as the direction arrows

function polyline(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const stations = [0];
  for (let i = 1; i < points.length; i += 1) {
    stations.push(stations[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][2] - points[i - 1][2]));
  }
  return { points, stations, length: stations.at(-1) };
}

function sample(line, distance) {
  const target = Math.max(0, Math.min(line.length, distance));
  let index = 1;
  while (index < line.stations.length - 1 && line.stations[index] < target) index += 1;
  const a = line.points[index - 1]; const b = line.points[index];
  const segment = line.stations[index] - line.stations[index - 1];
  if (segment < 1e-6) return { x: a[0], z: a[2], dx: 0, dz: 1 };
  const t = (target - line.stations[index - 1]) / segment;
  return { x: a[0] + (b[0] - a[0]) * t, z: a[2] + (b[2] - a[2]) * t,
    dx: (b[0] - a[0]) / segment, dz: (b[2] - a[2]) / segment };
}

function nearestDistance(points, x, z) {
  let best = Infinity;
  for (let i = 1; i < (points || []).length; i += 1) {
    const [x0, , z0] = points[i - 1]; const [x1, , z1] = points[i];
    const dx = x1 - x0; const dz = z1 - z0; const l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / l2));
    best = Math.min(best, Math.hypot(x - x0 - dx * t, z - z0 - dz * t));
  }
  return best;
}

/** Stations (m) of the icons on a lane of the given length. The direction arrows sit at 12, 36, 60 ... m
 *  (or in the middle of lanes shorter than 28 m), so the icons go between them. */
export function iconStations(length) {
  if (!(length > ICON_LENGTH_M * 2)) return [];
  if (length < 28) return [Math.max(ICON_LENGTH_M, length * 0.22)];
  const out = [];
  for (let s = ICON_SPACING_M; s <= length - ICON_LENGTH_M; s += ICON_SPACING_M) out.push(s);
  return out;
}

/** Icon placements { laneId, x, z, dx, dz, width } on the road bicycle lanes of a tile (intersection lanes have none). */
export function bicycleIconPlacements(lanes, bicycleLaneIds) {
  const bicycle = new Set((bicycleLaneIds || []).map(Number));
  const out = [];
  for (const lane of lanes || []) {
    if (!bicycle.has(Number(lane.laneId)) || lane.kind === 'inferred') continue;
    const line = polyline(lane.centerlineLocal);
    if (!line) continue;
    for (const station of iconStations(line.length)) {
      const p = sample(line, station);
      const laneWidth = nearestDistance(lane.leftBoundaryLocal, p.x, p.z) + nearestDistance(lane.rightBoundaryLocal, p.x, p.z);
      const width = Math.min(ICON_MAX_WIDTH_M, (Number.isFinite(laneWidth) ? laneWidth : 1.5) * ICON_WIDTH_SHARE);
      out.push({ laneId: lane.laneId, x: p.x, z: p.z, dx: p.dx, dz: p.dz, width });
    }
  }
  return out;
}

/** Positions and UVs of the icon quads (two triangles each). The picture's up points in travel direction and its
 *  left/right lie across the lane, so the symbol reads upright for an approaching cyclist (frame: x east, z south). */
export function iconQuads(placements, length = ICON_LENGTH_M, y = ICON_HEIGHT_M) {
  const positions = []; const uvs = [];
  for (const { x, z, dx, dz, width } of placements) {
    const rx = -dz; const rz = dx;               // right of the travel direction, seen from above
    const corner = (u, v) => [x + rx * (u - 0.5) * width + dx * (v - 0.5) * length, y,
      z + rz * (u - 0.5) * width + dz * (v - 0.5) * length];
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
      positions.push(...corner(u, v)); uvs.push(u, v);
    }
  }
  return { positions, uvs };
}
