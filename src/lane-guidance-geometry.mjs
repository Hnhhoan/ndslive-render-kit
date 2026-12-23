function polyline(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const stations = [0];
  for (let i = 1; i < points.length; i += 1) {
    const [x0, , z0] = points[i - 1];
    const [x1, , z1] = points[i];
    stations.push(stations[i - 1] + Math.hypot(x1 - x0, z1 - z0));
  }
  return { points, stations, length: stations.at(-1) };
}

function sample(line, distance) {
  const target = Math.max(0, Math.min(line.length, distance));
  let index = 1;
  while (index < line.stations.length - 1 && line.stations[index] < target) index += 1;
  const start = line.points[index - 1];
  const end = line.points[index];
  const segment = line.stations[index] - line.stations[index - 1];
  if (segment < 1e-6) return { x: start[0], z: start[2], dx: 0, dz: 1 };
  const t = (target - line.stations[index - 1]) / segment;
  return { x: start[0] + (end[0] - start[0]) * t,
    z: start[2] + (end[2] - start[2]) * t,
    dx: (end[0] - start[0]) / segment, dz: (end[2] - start[2]) / segment };
}

function triangle(out, a, b, c, y) {
  out.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1]);
}

function quad(out, a, b, c, d, y) {
  triangle(out, a, b, c, y);
  triangle(out, b, d, c, y);
}

function addDash(out, a, b, width, y) {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-4) return;
  const nx = -(b.z - a.z) / length * width / 2;
  const nz = (b.x - a.x) / length * width / 2;
  quad(out, [a.x + nx, a.z + nz], [a.x - nx, a.z - nz],
    [b.x + nx, b.z + nz], [b.x - nx, b.z - nz], y);
}

function addContinuousBoundary(out, points, width, y) {
  if (!Array.isArray(points) || points.length < 2) return;
  const edges = points.map(([x, , z], index) => {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(points.length - 1, index + 1)];
    const dx = after[0] - before[0];
    const dz = after[2] - before[2];
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return null;
    const nx = -dz / length * width / 2;
    const nz = dx / length * width / 2;
    return [[x + nx, z + nz], [x - nx, z - nz]];
  });
  for (let index = 0; index < edges.length - 1; index += 1) {
    if (edges[index] && edges[index + 1]) {
      quad(out, edges[index][0], edges[index][1],
        edges[index + 1][0], edges[index + 1][1], y);
    }
  }
}

function sameBoundary(a, b) {
  if (Math.abs(a.length - b.length) > 0.6) return false;
  const distance = (one, two) => Math.hypot(one.x - two.x, one.z - two.z);
  const forward = distance(sample(a, 0), sample(b, 0)) < 0.45 &&
    distance(sample(a, a.length), sample(b, b.length)) < 0.45;
  const backward = distance(sample(a, 0), sample(b, b.length)) < 0.45 &&
    distance(sample(a, a.length), sample(b, 0)) < 0.45;
  return (forward || backward) &&
    distance(sample(a, a.length / 2), sample(b, b.length / 2)) < 0.6;
}

function addCurvedBoundarySpan(out, line, start, end, width, y, step) {
  if (end - start < 0.05) return;
  const count = Math.max(1, Math.ceil((end - start) / step));
  const points = Array.from({ length: count + 1 }, (_, index) => {
    const point = sample(line, start + (end - start) * index / count);
    return [point.x, y, point.z];
  });
  addContinuousBoundary(out, points, width, y);
}

// Chaikin corner cutting (x/z only, ends kept): drawn centerlines are 3 m polylines, the arrows
// follow this smoothed curve so they bend with the lane instead of showing the polyline corners.
export function smoothPolyline(points, iterations = 2) {
  let current = points;
  for (let round = 0; round < iterations && current.length > 2; round += 1) {
    const next = [current[0]];
    for (let i = 0; i < current.length - 1; i += 1) {
      const [x0, y0, z0] = current[i];
      const [x1, y1, z1] = current[i + 1];
      if (i > 0) next.push([x0 * 0.75 + x1 * 0.25, (y0 || 0) * 0.75 + (y1 || 0) * 0.25, z0 * 0.75 + z1 * 0.25]);
      if (i < current.length - 2) next.push([x0 * 0.25 + x1 * 0.75, (y0 || 0) * 0.25 + (y1 || 0) * 0.75, z0 * 0.25 + z1 * 0.75]);
    }
    next.push(current.at(-1));
    current = next;
  }
  return current;
}

function offsetPoint(line, distance, sideways) {
  const { x, z, dx, dz } = sample(line, distance);
  return [x - dz * sideways, z + dx * sideways];
}

// Direction arrow that bends with the lane: a stem with a rounded, tapered tail and a head whose
// sides follow the curve to a sharp tip. All parts are short strips sampled every ~0.2 m.
function addArrow(out, line, center, size, y) {
  const tail = center - size * 0.55;
  const shoulder = center + size * 0.02;
  const tip = center + size * 0.55;
  const halfStem = size * 0.045;   // slim painted arrow: ~0.1 m stem, ~0.6 m head for a 2 m arrow
  const halfHead = size * 0.15;
  const strip = (from, to, halfWidth) => {
    const count = Math.max(2, Math.ceil((to - from) / 0.2));
    let previous = null;
    for (let index = 0; index <= count; index += 1) {
      const t = index / count;
      const distance = from + (to - from) * t;
      const half = halfWidth(t);
      const pair = [offsetPoint(line, distance, half), offsetPoint(line, distance, -half)];
      if (previous) quad(out, previous[0], previous[1], pair[0], pair[1], y);
      previous = pair;
    }
  };
  // stem: rounded tail (quarter-circle taper over the first 12 %), then constant width
  strip(tail, shoulder, (t) => halfStem * Math.sqrt(Math.min(1, t / 0.12) * (2 - Math.min(1, t / 0.12))));
  // head: from the full width at the shoulder down to the tip, slightly convex sides
  strip(shoulder, tip, (t) => halfHead * (1 - t) * (1 + 0.25 * t));
  const end = sample(line, tip);
  // closing triangle so the last vertex is exactly the tip on the centerline
  triangle(out, offsetPoint(line, tip - 0.05, 0.01), offsetPoint(line, tip - 0.05, -0.01), [end.x, end.z], y);
}

export function buildLaneGuidanceGeometry(lanes, roadStyle = {}) {
  const result = { sourceBoundaryCasings: [], inferredBoundaryCasings: [],
    sourceBoundaries: [], inferredBoundaries: [],
    sourceArrows: [], inferredArrows: [] };
  const styledGroups = new Set(roadStyle?.groupIds || []);
  const roadEntries = lanes.filter((lane) => lane.kind === 'source' &&
    styledGroups.has(lane.laneGroupId)).flatMap((lane) =>
    [lane.leftBoundaryLocal, lane.rightBoundaryLocal]
      .map((points) => ({ laneGroupId: lane.laneGroupId, line: polyline(points) }))
      .filter((entry) => entry.line));
  for (const lane of lanes) {
    const inferred = lane.kind === 'inferred';
    const boundaries = result[inferred ? 'inferredBoundaries' : 'sourceBoundaries'];
    const casings = result[inferred ? 'inferredBoundaryCasings' : 'sourceBoundaryCasings'];
    const arrows = result[inferred ? 'inferredArrows' : 'sourceArrows'];
    for (const points of styledGroups.has(lane.laneGroupId) && !inferred ? [] :
      [lane.leftBoundaryLocal, lane.rightBoundaryLocal]) {
      const line = polyline(points);
      if (!line) continue;
      if (inferred) {
        addContinuousBoundary(casings, points, 0.34, 0.14);
        addContinuousBoundary(boundaries, points, 0.17, 0.15);
        continue;
      }
      for (let distance = 0; distance < line.length; distance += 6) {
        const start = sample(line, distance);
        const end = sample(line, Math.min(line.length, distance + 3));
        addDash(casings, start, end, 0.23, 0.055);
        addDash(boundaries, start, end, 0.11, 0.065);
      }
    }
    const centerline = Array.isArray(lane.centerlineLocal) && lane.centerlineLocal.length >= 2 ?
      polyline(smoothPolyline(lane.centerlineLocal)) : null;
    if (!centerline || centerline.length < 3 || lane.showDirectionArrow === false) continue;
    const size = Math.min(2.6, Math.max(1.5, centerline.length * 0.3));
    const distances = centerline.length < 28 ? [centerline.length / 2] : [];
    if (distances.length === 0) {
      for (let distance = 12; distance <= centerline.length - 6; distance += 24) {
        distances.push(distance);
      }
    }
    for (const distance of distances) addArrow(arrows, centerline, distance,
      inferred ? size * 0.75 : size, 0.09);
  }
  const step = Math.max(0.15, Math.min(0.5, roadStyle.sampleStepMeters || 0.3));
  for (let index = 0; index < roadEntries.length; index += 1) {
    const { laneGroupId, line } = roadEntries[index];
    const duplicates = roadEntries.filter((entry, other) => other !== index &&
      entry.laneGroupId === laneGroupId && sameBoundary(line, entry.line));
    if (duplicates.some((entry) => roadEntries.indexOf(entry) < index)) continue;
    const trim = Math.min(roadStyle.endTrimMeters || 0, line.length / 4);
    const start = trim;
    const end = line.length - trim;
    const divider = duplicates.length > 0;
    const period = Math.max(0.3, (roadStyle.dividerDashMeters || 1.2) +
      (roadStyle.dividerGapMeters || 1.3));
    const spans = [];
    if (divider) {
      for (let position = start; position < end; position += period) {
        spans.push([position, Math.min(end, position + (roadStyle.dividerDashMeters || 1.2))]);
      }
    } else {
      spans.push([start, end]);
    }
    for (const [from, to] of spans) {
      addCurvedBoundarySpan(result.sourceBoundaryCasings, line, from, to, 0.23, 0.055, step);
      addCurvedBoundarySpan(result.sourceBoundaries, line, from, to, 0.11, 0.065, step);
    }
  }
  return result;
}
