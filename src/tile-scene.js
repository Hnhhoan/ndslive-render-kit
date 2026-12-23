// How a decoded tile is drawn: lane GLB + gateway metadata (+ drawn content, extras). Shared by the render
// (NDSLiveTile) and the Tile Manager preview, which keeps a verbatim copy of this folder's scene modules in
// hdmap-builder/tile-server/manager-web/src/tile-scene/ (see TILE_SCENE_FILES), so both draw the model the same way.
// Pure three.js, no React. Viewer-specific behaviour (vehicle, SPAT colours, camera, map) stays in the viewers.
import { DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import { createBicycleLaneIcons, disposeBicycleLaneIcons } from './bicycle-lane-icons';
import { bicycleLaneIds } from './bicycle-lane-icons.mjs';
import { createCrosswalkStripes } from './crosswalk-stripes';
import { createLaneGuidance } from './lane-guidance';
import { addPlanarUvs, createAsphaltMaterial } from './road-material';
import { applyExtrasVisibility, createCenterlines, createTileExtras, DEFAULT_EXTRAS_VISIBILITY } from './tile-extras';

/** Files of the shared tile scene; the Tile Manager copies exactly these (tests compare them byte for byte). */
export const TILE_SCENE_FILES = Object.freeze(['tile-scene.js', 'tile-extras.js', 'tile-extras-geometry.mjs',
  'road-material.js', 'road-material-uv.mjs', 'lane-guidance.js', 'lane-guidance-geometry.mjs', 'crosswalk-stripes.js',
  'centerline-orbs.mjs', 'bicycle-lane-icons.js', 'bicycle-lane-icons.mjs']);

export const BICYCLE_ICONS_GROUP = 'bicycle-lane-icons';
// The selected lane (render: the lane the vehicle is on; preview: the clicked lane) gets a soft translucent indigo
// overlay (not yellow/red/green, so it is never mistaken for a traffic-light state); the asphalt stays visible.
export const LANE_HIGHLIGHT_COLOR = '#6b7cff';
export const LANE_HIGHLIGHT_OPACITY = 0.38;

/** Mark the lane meshes of the GLB (named after metadata.lanes[].glbNode) with their lane identity. */
export function tagLaneMeshes(scene, metadata) {
  const lanesByNode = new Map((metadata.lanes || []).map((lane) => [lane.glbNode, lane]));
  scene.traverse((object) => {
    const lane = lanesByNode.get(object.name);
    if (!lane || !object.isMesh) return;
    object.userData = { ...object.userData, laneId: lane.laneId, laneGroupId: lane.laneGroupId, kind: lane.kind,
      ndsLaneKey: `${metadata.tileId}:${lane.laneId}` };
  });
}

/** Road and intersection lane groups share one asphalt material (the GLB carries two flat unlit colours); planar UVs
 *  in the tile frame keep the texture continuous across lanes and the drawn drivable areas. */
export function applyRoadMaterial(scene) {
  const material = createAsphaltMaterial();
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    if (!object.isMesh || !object.userData.ndsLaneKey) return;
    addPlanarUvs(object.geometry, object.matrixWorld.elements);
    const previous = Array.isArray(object.material) ? object.material : [object.material];
    previous.filter(Boolean).forEach((old) => old.dispose());
    object.material = material;
  });
}

/** Everything drawn from the GLB and the metadata: asphalt, lane guidance (generic boundaries, arrows), crosswalk
 *  stripes, floating centerlines and the bicycle pictograms of the lanes typed BICYCLE_LANE. */
export function decorateTileScene(scene, metadata, visibility = DEFAULT_EXTRAS_VISIBILITY) {
  tagLaneMeshes(scene, metadata);
  applyRoadMaterial(scene);
  scene.add(createLaneGuidance(metadata));
  scene.add(createCrosswalkStripes(metadata));
  scene.add(createCenterlines(metadata));
  setBicycleLaneIcons(scene, metadata, bicycleLaneIds(metadata));
  applyExtrasVisibility(scene, visibility);
  return scene;
}

/** Drawn content of the tile (extras: road surfaces, real markings, kerbs, poles, traffic lights, speed limits). */
export function addTileExtras(scene, extras, metadata, visibility = DEFAULT_EXTRAS_VISIBILITY) {
  scene.add(createTileExtras(extras, metadata));
  applyExtrasVisibility(scene, visibility);
  return scene;
}

/** Replace the bicycle pictograms of a tile scene (ids: bicycle lane IDs; none removes them). */
export function setBicycleLaneIcons(scene, metadata, ids) {
  const previous = scene.getObjectByName(BICYCLE_ICONS_GROUP);
  if (previous) { scene.remove(previous); disposeBicycleLaneIcons(previous); }
  const group = ids?.length ? createBicycleLaneIcons(metadata, ids) : null;
  if (group) scene.add(group);
  return group;
}

/** Show the indigo overlay on the lane with this key (`${tileId}:${laneId}`), hide it on all others (null: none). */
export function highlightLaneSurface(scene, laneKey) {
  scene.traverse((object) => {
    if (!object.isMesh || !object.userData.ndsLaneKey) return;
    const active = object.userData.ndsLaneKey === laneKey;
    let overlay = object.userData.ndsHighlightOverlay;
    if (active && !overlay) {
      overlay = new Mesh(object.geometry, new MeshBasicMaterial({ color: LANE_HIGHLIGHT_COLOR,
        transparent: true, opacity: LANE_HIGHLIGHT_OPACITY, depthWrite: false, side: DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      overlay.name = 'lane-highlight';
      overlay.renderOrder = 100;
      overlay.frustumCulled = false;
      object.add(overlay);
      object.userData.ndsHighlightOverlay = overlay;
    }
    if (overlay) overlay.visible = active;
  });
}

/** Dispose every geometry, material and texture of a tile scene. */
export function disposeTileScene(scene) {
  const materials = new Set();
  scene.traverse((object) => {
    if (object.geometry) object.geometry.dispose();
    Object.values(object.userData.geometries || {}).forEach((geometry) => geometry.dispose());   // centerline styles
    const ownMaterials = Array.isArray(object.material) ? object.material : [object.material];
    ownMaterials.filter(Boolean).forEach((material) => materials.add(material));
  });
  materials.forEach((material) => {
    material.map?.dispose();   // asphalt texture, pictograms, extras speed-limit sprites
    material.dispose();
  });
}
