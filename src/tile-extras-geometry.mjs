// Geometry for the drawn content of a tile (extras.json from the lane gateway, built by app/tile_extras.py),
// in the GLB frame: x east, y up, -z north. Part of the shared tile scene (tile-scene.js), copied verbatim to the
// Tile Manager preview (hdmap-builder/tile-server/manager-web/src/tile-scene/). Pure functions (no three.js) so they
// can be unit-tested; tile-extras.js turns the position arrays into merged meshes, one per style.

export const SURFACE_COLORS = Object.freeze({   // same palette as the Tile Selector drawing page
  CROSSWALK: '#f4f4f4', BICYCLE_CROSSING: '#3fb6ff', INTERSECTION: '#c58cff', MARKING_POLYGON: '#fffb8f',
  GORE: '#ff5f7e', WALKING_AREA: '#ffc76b', DRIVEWAY: '#b98b5e', ROUNDABOUT: '#8fa8ff',
  PEDESTRIAN_WAITING_AREA: '#ffa64d', BICYCLE_WAITING_AREA: '#2ad4ff', PARKING: '#5e8cff',
  CONSTRUCTION_AREA: '#ff8a00', BUS_STOP: '#ff4fd8', TRAM_STOP: '#d65cff', TRAM_CROSSING: '#ae6bff',
  TRAM_TRACK: '#9b7fd1', NO_STOP_ZONE: '#ff3b3b', DRIVABLE: '#48e08a', NON_DRIVABLE: '#8a9499',
  UNDESIRABLE: '#e0c13a', UNKNOWN: '#b0b8bb',
});
export const MARKING_COLORS = Object.freeze({ WHITE: '#f4f4f4', YELLOW: '#ffd23f', RED: '#ff5252', BLUE: '#4d8bff',
  GREEN: '#3fd47a', ORANGE: '#ff9a3c', CYAN: '#3fe0e8', PURPLE: '#b26bff', BLACK: '#2b2b2b', UNKNOWN: '#d9dde0' });
export const LANDMARK_COLORS = Object.freeze({ CURB: '#c9a27c', GUARDRAIL: '#c7d0d4', FENCE: '#9c8a6e',
  SIGNPOST_POLE: '#b9c2c6', LIGHT_POLE: '#d9a066', POLE_UNKNOWN: '#d9a066', DEFAULT: '#c08552' });

const LIFT = { drivable: -0.03, surface: 0.012, line: 0.03, marking: 0.035, curb: 0.12 };

/** Split a polyline into dash pieces (metres). */
export function dashes(points, dash = 3, gap = 6) {
  const out = [];
  let current = [points[0]];
  let on = true;
  let left = dash;
  for (let i = 1; i < points.length; i += 1) {
    let a = points[i - 1];
    const b = points[i];
    let segment = Math.hypot(b[0] - a[0], b[2] - a[2]);
    while (segment > 1e-9) {
      const step = Math.min(segment, left);
      const t = step / segment;
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      if (on) current.push(p);
      segment -= step;
      left -= step;
      a = p;
      if (left <= 1e-9) {
        if (on && current.length > 1) out.push(current);
        on = !on;
        left = on ? dash : gap;
        current = [p];
      }
    }
  }
  if (on && current.length > 1) out.push(current);
  return out;
}

/** Flat ribbon (triangles) of the given width along a polyline, at height lift. */
export function ribbon(points, width, lift, target = []) {
  const half = width / 2;
  const n = points.length;
  if (n < 2) return target;
  const side = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const d = Math.hypot(dx, dz) || 1;
    return [-dz / d * half, dx / d * half];   // left normal in the x/z plane
  });
  for (let i = 0; i < n - 1; i += 1) {
    const p = points[i]; const q = points[i + 1];
    const l0 = [p[0] + side[i][0], (p[1] || 0) + lift, p[2] + side[i][1]];
    const r0 = [p[0] - side[i][0], (p[1] || 0) + lift, p[2] - side[i][1]];
    const l1 = [q[0] + side[i + 1][0], (q[1] || 0) + lift, q[2] + side[i + 1][1]];
    const r1 = [q[0] - side[i + 1][0], (q[1] || 0) + lift, q[2] - side[i + 1][1]];
    target.push(...l0, ...r0, ...l1, ...r0, ...r1, ...l1);
  }
  return target;
}

/** Vertical wall (two-sided triangles) of the given height along a polyline. */
export function wall(points, height, base = 0, target = []) {
  for (let i = 0; i < points.length - 1; i += 1) {
    const p = points[i]; const q = points[i + 1];
    const a = [p[0], base, p[2]]; const b = [q[0], base, q[2]];
    const c = [q[0], base + height, q[2]]; const d = [p[0], base + height, p[2]];
    target.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  return target;
}

/** Indexed polygon -> flat triangle positions. */
export function polygonTriangles(polygon, lift, target = []) {
  for (const index of polygon.indices) {
    const p = polygon.positionsLocal[index];
    target.push(p[0], (p[1] || 0) + lift, p[2]);
  }
  return target;
}

function add(buckets, key, style) {
  if (!buckets.has(key)) buckets.set(key, { ...style, positions: [] });
  return buckets.get(key).positions;
}

/** Bucketed geometry for the extras: { roadSurfaces, markings, landmarks } maps of style key -> { color, opacity, positions },
 *  plus virtual boundary polylines, poles, traffic lights and labels for the viewer. */
export function buildExtras(extras, metadata = {}) {
  const roadSurfaces = new Map();
  const markings = new Map();
  const landmarks = new Map();
  const virtualLines = [];
  for (const polygon of extras.surfacePolygons || []) {
    const type = polygon.logicalType || 'UNKNOWN';
    const drivable = type === 'DRIVABLE';
    polygonTriangles(polygon, drivable ? LIFT.drivable : LIFT.surface,
      add(roadSurfaces, `surface:${type}`, { color: SURFACE_COLORS[type] || SURFACE_COLORS.UNKNOWN,
        opacity: drivable ? 0.16 : 0.42, label: type }));
  }
  for (const line of extras.surfaceLines || []) {
    const width = line.widthCm ? line.widthCm / 100 : (line.markingType === 'STOP_LINE' ? 0.5 : 0.15);
    const pieces = line.markingType === 'WAITING_LINE' ? dashes(line.pointsLocal, 0.5, 0.25) : [line.pointsLocal];
    const target = add(markings, `line:${line.markingType}:${line.color}`, { color: MARKING_COLORS[line.color] || MARKING_COLORS.WHITE,
      opacity: 1, label: line.markingType || 'surface line' });
    pieces.forEach((piece) => ribbon(piece, width, LIFT.line, target));
  }
  for (const boundary of extras.boundaries || []) {
    const pts = boundary.pointsLocal || [];
    if (pts.length < 2) continue;
    const color = MARKING_COLORS[boundary.color] || MARKING_COLORS.WHITE;
    if (boundary.kind === 'solid') {
      ribbon(pts, (boundary.widthCm || 12) / 100, LIFT.marking, add(markings, `solid:${boundary.color}`, { color, opacity: 1, label: 'solid line' }));
    } else if (boundary.kind === 'dashed' || boundary.kind === 'bus') {
      const bus = boundary.kind === 'bus';
      const dash = (boundary.dashLengthCm || (bus ? 100 : 300)) / 100;
      const gap = (boundary.dashSpacingCm || (bus ? 100 : 600)) / 100;
      const target = add(markings, `${boundary.kind}:${boundary.color}`, { color, opacity: 1, label: bus ? 'bus lane line' : 'dashed line' });
      dashes(pts, dash, gap).forEach((piece) => ribbon(piece, (boundary.widthCm || (bus ? 25 : 12)) / 100, LIFT.marking, target));
    } else if (boundary.kind === 'curb' || boundary.kind === 'barrier') {
      const target = add(markings, 'curb', { color: LANDMARK_COLORS.CURB, opacity: 1, label: 'kerb' });
      ribbon(pts, 0.18, LIFT.curb, target);
      wall(pts, LIFT.curb, 0, target);
    } else if (boundary.kind === 'unknown') {
      // a painted marking whose type the tile does not give (or a type this viewer does not know): drawn as what it
      // is, a thin line, never as a solid or dashed line the data does not state
      const target = add(markings, `unknown:${boundary.color}`, { color, opacity: 0.6,
        label: `marking (${boundary.markingType || 'type unknown'})` });
      ribbon(pts, (boundary.widthCm || 10) / 100, LIFT.marking, target);
    } else if (boundary.kind === 'edge') {
      const target = add(markings, 'edge', { color: '#f8b86d', opacity: 0.9, label: 'end of road surface' });
      dashes(pts, 1, 1).forEach((piece) => ribbon(piece, 0.08, LIFT.marking, target));
    } else {
      virtualLines.push(pts);
    }
  }
  for (const line of extras.landmarkLines || []) {
    const color = LANDMARK_COLORS[line.type] || LANDMARK_COLORS.DEFAULT;
    const target = add(landmarks, `landmark:${line.type}`, { color, opacity: 1, label: line.type });
    if (line.type === 'CURB') {
      ribbon(line.pointsLocal, 0.15, 0.15, target);
      wall(line.pointsLocal, 0.15, 0, target);
    } else {
      const height = { GUARDRAIL: 0.75, FENCE: 1.5, WALL_FLAT: 2.5, BARRIER_JERSEY: 0.8, BARRIER_SOUND: 3 }[line.type] || 1;
      wall(line.pointsLocal, height, 0, target);
    }
  }
  for (const polygon of extras.landmarkPolygons || []) {
    polygonTriangles(polygon, 0.05, add(landmarks, `landmarkPolygon:${polygon.type}`, {
      color: LANDMARK_COLORS.DEFAULT, opacity: 0.6, label: polygon.type }));
  }
  const poles = (extras.poles || []).map((pole) => ({ ...pole,
    radius: pole.diameterM ? pole.diameterM / 2 : (pole.type === 'LIGHT_POLE' ? 0.12 : 0.06),
    color: LANDMARK_COLORS[pole.type] || LANDMARK_COLORS.DEFAULT }));
  const lights = (extras.positionRules || []).flatMap((rule) => (rule.pointsLocal || []).map((point) => ({
    type: rule.type, value: rule.value, point })));
  // speed limit labels at the middle of a lane they apply to: the first lane of the group for a rule on the whole
  // group, every lane of the lane mask (laneIndices, in the group's lane order) otherwise; one label per lane. A rule
  // on some lanes without laneIndices (extras before drawn-content-v3) gets no label rather than a wrong one.
  const lanesByGroup = new Map((metadata.laneGroups || []).map((group) => [group.laneGroupId, group.laneIds || []]));
  const laneRecords = new Map((metadata.lanes || []).map((lane) => [lane.laneId, lane]));
  const labels = [];
  const seen = new Set();
  for (const rule of extras.rangeRules || []) {
    if (!/SPEED/.test(rule.type) || rule.value == null) continue;
    const laneIds = lanesByGroup.get(rule.laneGroupId) || [];
    const indices = rule.completeGroup === false ? (rule.laneIndices || []) : [0];
    for (const index of indices) {
      const key = `${rule.laneGroupId}:${index}`;
      const line = laneRecords.get(laneIds[index])?.centerlineLocal;
      if (seen.has(key) || !line || line.length < 2) continue;
      seen.add(key);
      labels.push({ text: String(rule.value), kind: rule.type, point: line[Math.floor(line.length / 2)] });
    }
  }
  return { roadSurfaces, markings, landmarks, virtualLines, poles, lights, labels };
}

export function legend(built) {
  const rows = [];
  for (const [group, map] of [['road surfaces', built.roadSurfaces], ['markings', built.markings], ['landmarks', built.landmarks]]) {
    for (const item of map.values()) rows.push({ group, label: item.label, color: item.color });
  }
  if (built.poles.length) rows.push({ group: 'landmarks', label: `poles (${built.poles.length})`, color: LANDMARK_COLORS.SIGNPOST_POLE });
  if (built.lights.length) rows.push({ group: 'rules', label: `traffic lights (${built.lights.length})`, color: '#ff5252' });
  if (built.labels.length) rows.push({ group: 'rules', label: `speed limits (${built.labels.length})`, color: '#ffffff' });
  return rows;
}
