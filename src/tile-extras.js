import { AdditiveBlending, BoxGeometry, BufferGeometry, CanvasTexture, CatmullRomCurve3, CylinderGeometry, DoubleSide,
  Float32BufferAttribute, Group, Line, LineDashedMaterial, Mesh, MeshBasicMaterial,
  SphereGeometry, Sprite, SpriteMaterial, TubeGeometry, Vector3 } from 'three';
import { CENTERLINE_STYLES, orbCount, orbParameter } from './centerline-orbs.mjs';
import { buildExtras, legend } from './tile-extras-geometry.mjs';
import { addPlanarUvs, createAsphaltMaterial } from './road-material';

// Drawn content of a tile (extras.json): road surfaces, real markings, kerbs, poles, traffic lights,
// speed limits. Added to the tile scene as one group with a child group per category, so each category
// can be switched on and off without touching the lane surfaces, guidance or lane detection.
export const EXTRAS_GROUP = 'nds-extras';
export const EXTRAS_CATEGORIES = Object.freeze([
  ['surfaces', 'Road surfaces'], ['markings', 'Real markings'],
  ['landmarks', 'Landmarks'], ['rules', 'Traffic lights · speed limits'],
]);
// Lane centerlines, built from metadata so they also exist for tiles without extras. They float
// CENTERLINE_HEIGHT_M above the road as thin tubes, one mesh (and material) per lane named
// `centerline-<laneId>`, so a later signal-state view can recolour single lanes (setCenterlineColor).
// Intersection lanes are always shown; road lanes start hidden and NDSLiveTile shows the ones ahead of the vehicle.
export const CENTERLINES_GROUP = 'nds-centerlines';
export const CENTERLINE_HEIGHT_M = 1.0;
export const CENTERLINE_COLOR = 0x5de1c3;
export const DISPLAY_TOGGLES = Object.freeze([...EXTRAS_CATEGORIES, ['centerlines', 'Centerlines']]);
export const DEFAULT_EXTRAS_VISIBILITY = Object.freeze(
  Object.fromEntries(DISPLAY_TOGGLES.map(([key]) => [key, true])));
// generic boundary ribbons that real markings replace while they are shown (the preview draws none)
const GENERIC_BOUNDARY_MESHES = new Set(['sourceBoundaries', 'sourceBoundaryCasings',
  'inferredBoundaries', 'inferredBoundaryCasings']);

// Red of the bicycle crossings, from the satellite imagery of the drawn junctions (Berlin Amt_11_11082: red paint
// ≈ rgb(142, 84, 88) next to grey asphalt ≈ rgb(110, 110, 122)), scaled by the same ratio onto the render asphalt
// (#4a4d50) so both read as the same lighting. Render only: the shared extras geometry keeps the drawing palette.
export const BICYCLE_CROSSING_ASPHALT = '#6a3c3b';

function bucketMesh(bucket, renderOrder) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(bucket.positions, 3));
  if (bucket.label === 'DRIVABLE') {
    // drawn drivable areas (junction carriageway) get the lane asphalt, opaque and pushed behind the
    // lane surfaces, so they fill the gaps between lanes instead of showing a green tint
    addPlanarUvs(geometry);
    const mesh = new Mesh(geometry, createAsphaltMaterial({ polygonOffsetFactor: 2 }));
    mesh.name = 'drivable-asphalt';
    mesh.frustumCulled = false;
    return mesh;
  }
  if (bucket.label === 'BICYCLE_CROSSING') {
    // bicycle crossings (Radfurt) are red asphalt, opaque, drawn over the junction asphalt and the lane surfaces
    addPlanarUvs(geometry);
    const mesh = new Mesh(geometry, createAsphaltMaterial({ base: BICYCLE_CROSSING_ASPHALT, polygonOffsetFactor: -1 }));
    mesh.name = 'bicycle-crossing-asphalt';
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    return mesh;
  }
  const transparent = bucket.opacity < 1;
  const material = new MeshBasicMaterial({ color: bucket.color, transparent,
    opacity: bucket.opacity, side: DoubleSide, depthWrite: !transparent,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false;
  return mesh;
}

function dashedLine(points, color, lift) {
  const geometry = new BufferGeometry().setFromPoints(
    points.map(([x, y, z]) => new Vector3(x, (y || 0) + lift, z)));
  const line = new Line(geometry, new LineDashedMaterial({ color, dashSize: 1.2, gapSize: 0.8 }));
  line.computeLineDistances();
  return line;
}

// Speed limit sign (Zeichen 274) as a see-through sprite: the white disc is mostly transparent so the scene behind
// it stays visible; the red ring and the digits stay opaque (digits with a light halo, readable on sky and asphalt).
export const SPEED_SIGN_STYLE = Object.freeze({ fillAlpha: 0.4, ring: '#e53935', digits: '#111111', halo: 'rgba(255, 255, 255, 0.9)' });

function speedSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 256;
  const context = canvas.getContext('2d');
  context.fillStyle = `rgba(255, 255, 255, ${SPEED_SIGN_STYLE.fillAlpha})`; context.beginPath();
  context.arc(128, 128, 116, 0, Math.PI * 2); context.fill();
  context.lineWidth = 28; context.strokeStyle = SPEED_SIGN_STYLE.ring; context.stroke();
  context.font = 'bold 108px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
  context.lineJoin = 'round'; context.lineWidth = 14; context.strokeStyle = SPEED_SIGN_STYLE.halo;
  context.strokeText(text, 128, 136);
  context.fillStyle = SPEED_SIGN_STYLE.digits; context.fillText(text, 128, 136);
  const sprite = new Sprite(new SpriteMaterial({ map: new CanvasTexture(canvas), transparent: true, depthWrite: false }));
  sprite.scale.set(1.6, 1.6, 1);
  return sprite;
}

function basic(color) {
  return new MeshBasicMaterial({ color });
}

function centerlineCurve(points, height) {
  const lifted = [];
  for (const [x, y, z] of points) {
    const point = new Vector3(x, (y || 0) + height, z);
    if (!lifted.length || lifted.at(-1).distanceTo(point) > 0.05) lifted.push(point);
  }
  return lifted.length < 2 ? null : new CatmullRomCurve3(lifted, false, 'centripetal');
}

function tube(curve, radius) {
  const segments = Math.min(400, Math.max(8, Math.ceil(curve.getLength() / 0.5)));
  return new TubeGeometry(curve, segments, radius, 6, false);
}

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.25, 'rgba(255,255,255,0.65)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}

// Intersection lanes: thin and thick tube (normal / emphasis) and glowing orbs (sphere + additive halo) that run
// along the lane in travel direction; the orbs take the lane colour (signal phase).
function addIntersectionExtras(mesh, curve, shared) {
  const length = curve.getLength();
  const thick = tube(curve, CENTERLINE_STYLES.emphasis.radius);
  mesh.userData.geometries = { normal: mesh.geometry, emphasis: thick };
  mesh.userData.curve = curve;
  mesh.userData.length = length;
  mesh.material.transparent = true;
  const orbs = [];
  for (let index = 0, count = orbCount(length); index < count; index += 1) {
    const orb = new Mesh(shared.sphere, new MeshBasicMaterial({ color: CENTERLINE_COLOR, transparent: true }));
    const halo = new Sprite(new SpriteMaterial({ map: shared.glow, color: CENTERLINE_COLOR, transparent: true,
      blending: AdditiveBlending, depthWrite: false }));
    orb.add(halo);
    orb.renderOrder = 121;
    halo.renderOrder = 122;
    orb.userData = { orbIndex: index, orbCount: count, halo };
    mesh.add(orb);
    orbs.push(orb);
  }
  mesh.userData.orbs = orbs;
  styleCenterline(mesh, 'normal');
}

export function createCenterlines(metadata) {
  const group = new Group();
  group.name = CENTERLINES_GROUP;
  const shared = { sphere: new SphereGeometry(1, 12, 8), glow: glowTexture() };
  for (const lane of metadata.lanes || []) {
    if (!Array.isArray(lane.centerlineLocal) || lane.centerlineLocal.length < 2) continue;
    const curve = centerlineCurve(lane.centerlineLocal, CENTERLINE_HEIGHT_M);
    if (!curve) continue;
    const mesh = new Mesh(tube(curve, CENTERLINE_STYLES.normal.radius),
      new MeshBasicMaterial({ color: CENTERLINE_COLOR }));
    mesh.name = `centerline-${lane.laneId}`;
    mesh.userData = { laneId: lane.laneId, laneGroupId: lane.laneGroupId, kind: lane.kind,
      ndsCenterline: true };
    mesh.renderOrder = 120;
    mesh.visible = lane.kind === 'inferred';   // intersection lanes always; road lanes per lane by the viewer
    if (lane.kind === 'inferred') addIntersectionExtras(mesh, curve, shared);
    group.add(mesh);
  }
  return group;
}

/** Apply a highlight style (normal | emphasis | dim) to an intersection centerline and its orbs. */
export function styleCenterline(mesh, mode) {
  const style = CENTERLINE_STYLES[mode] || CENTERLINE_STYLES.normal;
  if (!mesh.userData.geometries || mesh.userData.style === mode) return;
  mesh.userData.style = mode;
  mesh.geometry = mesh.userData.geometries[mode === 'emphasis' ? 'emphasis' : 'normal'];
  mesh.material.opacity = style.opacity;
  mesh.material.depthWrite = style.opacity >= 1;
  mesh.renderOrder = mode === 'emphasis' ? 123 : 120;
  for (const orb of mesh.userData.orbs || []) {
    orb.scale.setScalar(style.orbRadius);
    orb.material.opacity = style.orbOpacity;
    const halo = orb.userData.halo;
    halo.scale.setScalar(style.haloSize / style.orbRadius);   // halo is a child: undo the orb scale
    halo.material.opacity = style.orbOpacity * 0.85;
  }
}

/** Move the orbs of all visible intersection centerlines to time elapsedS and give them the lane colour. */
export function animateCenterlineOrbs(group, elapsedS) {
  if (!group?.visible) return;
  for (const mesh of group.children) {
    const orbs = mesh.userData.orbs;
    if (!orbs || !mesh.visible) continue;
    for (const orb of orbs) {
      const t = orbParameter(elapsedS, mesh.userData.length, orb.userData.orbIndex, orb.userData.orbCount);
      mesh.userData.curve.getPointAt(t, orb.position);
      orb.material.color.copy(mesh.material.color);
      orb.userData.halo.material.color.copy(mesh.material.color);
    }
  }
}

/** Recolour the floating centerline of one lane (e.g. by signal state); null restores the default. */
export function setCenterlineColor(scene, laneId, color = null) {
  const mesh = scene.getObjectByName(`centerline-${laneId}`);
  if (!mesh) return false;
  mesh.material.color.set(color ?? CENTERLINE_COLOR);
  return true;
}

export function createTileExtras(extras, metadata) {
  const root = new Group();
  root.name = EXTRAS_GROUP;
  const groups = {};
  for (const [key] of EXTRAS_CATEGORIES) {
    groups[key] = new Group();
    groups[key].name = `${EXTRAS_GROUP}:${key}`;
    root.add(groups[key]);
  }
  const built = buildExtras(extras || {}, metadata);
  built.roadSurfaces.forEach((bucket) => groups.surfaces.add(bucketMesh(bucket, 70)));
  built.markings.forEach((bucket) => groups.markings.add(bucketMesh(bucket, 112)));
  built.landmarks.forEach((bucket) => groups.landmarks.add(bucketMesh(bucket, 90)));
  // virtual boundaries only stand in for the generic boundary ribbons that real markings replace;
  // tiles without drawn markings keep their original look
  if (built.markings.size > 0) {
    for (const points of built.virtualLines) groups.markings.add(dashedLine(points, 0x6e8a8c, 0.03));
  }
  for (const pole of built.poles) {
    const [x, y, z] = pole.positionLocal;
    const mesh = new Mesh(new CylinderGeometry(pole.radius, pole.radius, pole.heightM, 8),
      basic(pole.color));
    mesh.position.set(x, (y || 0) + pole.heightM / 2, z);
    groups.landmarks.add(mesh);
    if (pole.type === 'SIGNPOST_POLE') {
      const plate = new Mesh(new BoxGeometry(0.6, 0.6, 0.04), basic(0xf0f3f4));
      plate.position.set(x, (y || 0) + pole.heightM - 0.3, z);
      groups.landmarks.add(plate);
    }
  }
  for (const light of built.lights) {
    const [x, y, z] = light.point;
    const base = y || 0;
    const post = new Mesh(new CylinderGeometry(0.06, 0.06, 3.2, 8), basic(0x39464b));
    post.position.set(x, base + 1.6, z);
    groups.rules.add(post);
    if (light.type !== 'TRAFFIC_LIGHTS') {
      const marker = new Mesh(new SphereGeometry(0.35, 12, 8), basic(0xff5fd2));
      marker.position.set(x, base + 3.4, z);
      groups.rules.add(marker);
      continue;
    }
    const box = new Mesh(new BoxGeometry(0.4, 1.1, 0.4), basic(0x1b2326));
    box.position.set(x, base + 3.75, z);
    groups.rules.add(box);
    [0xff3b30, 0xffcc00, 0x34c759].forEach((lamp, index) => {
      const bulb = new Mesh(new SphereGeometry(0.12, 10, 8), basic(lamp));
      bulb.position.set(x, base + 4.1 - index * 0.34, z + 0.21);
      groups.rules.add(bulb);
    });
  }
  for (const label of built.labels) {
    const sprite = speedSprite(label.text);
    sprite.position.set(label.point[0], (label.point[1] || 0) + 2.2, label.point[2]);
    groups.rules.add(sprite);
  }
  root.userData.hasRealMarkings = built.markings.size > 0;
  root.userData.legend = legend(built);
  root.userData.counts = extras?.counts || {};
  return root;
}

/** Show or hide the extras categories of a tile scene (and swap generic boundaries for real markings). */
export function applyExtrasVisibility(scene, visibility = DEFAULT_EXTRAS_VISIBILITY) {
  const root = scene.getObjectByName(EXTRAS_GROUP);
  if (root) {
    for (const [key] of EXTRAS_CATEGORIES) {
      const group = root.getObjectByName(`${EXTRAS_GROUP}:${key}`);
      if (group) group.visible = visibility[key] !== false;
    }
  }
  const centerlines = scene.getObjectByName(CENTERLINES_GROUP);
  if (centerlines) centerlines.visible = visibility.centerlines !== false;
  const realMarkings = Boolean(root?.userData.hasRealMarkings) && visibility.markings !== false;
  const guidance = scene.getObjectByName('lane-guidance');
  guidance?.children.forEach((mesh) => {
    if (GENERIC_BOUNDARY_MESHES.has(mesh.name)) mesh.visible = !realMarkings;
  });
}
