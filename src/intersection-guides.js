import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import { buildLaneGuidanceGeometry } from './lane-guidance-geometry.mjs';
import { EXTRAS_GROUP } from './tile-extras';
import { bicycleIntersectionLanes, intersectionGuidesShown } from './intersection-guides.mjs';

export const BICYCLE_INTERSECTION_ARROWS = 'intersection-bicycle-arrows';
// lane-guidance.js meshes of the intersection lanes
const INTERSECTION_LINES = ['inferredBoundaries', 'inferredBoundaryCasings'];
const INTERSECTION_ARROWS = 'inferredArrows';

/** Adds (hidden) the direction arrows of the bicycle lanes in junctions, shown instead of all intersection arrows
 *  while the switch is off. Same geometry and look as lane-guidance.js's inferredArrows. */
export function addBicycleIntersectionArrows(scene, metadata) {
  const lanes = bicycleIntersectionLanes(metadata?.lanes);
  if (!lanes.length) return;
  const positions = buildLaneGuidanceGeometry(lanes, {})[INTERSECTION_ARROWS];
  if (!positions.length) return;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: '#e8ffff', side: DoubleSide, transparent: true,
    opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  mesh.name = BICYCLE_INTERSECTION_ARROWS;
  mesh.renderOrder = 111;
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
}

/** Applies the switch; call it after applyExtrasVisibility, which decides the generic boundaries otherwise. */
export function applyIntersectionGuides(scene, visibility) {
  const shown = intersectionGuidesShown(visibility);
  const guidance = scene.getObjectByName('lane-guidance');
  guidance?.children.forEach((mesh) => {
    if (mesh.name === INTERSECTION_ARROWS) mesh.visible = shown;
    else if (!shown && INTERSECTION_LINES.includes(mesh.name)) mesh.visible = false;
  });
  const bicycle = scene.getObjectByName(BICYCLE_INTERSECTION_ARROWS);
  if (bicycle) bicycle.visible = !shown;
  // the dashed virtual boundaries of the drawn content: on the Berlin tiles all of them belong to intersection lanes
  const markings = scene.getObjectByName(EXTRAS_GROUP)?.getObjectByName(`${EXTRAS_GROUP}:markings`);
  markings?.children.forEach((child) => {
    if (child.isLine && child.material?.isLineDashedMaterial) child.visible = shown;
  });
}
