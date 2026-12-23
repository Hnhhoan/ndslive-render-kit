import { BufferGeometry, CanvasTexture, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial,
  SRGBColorSpace } from 'three';
import { bicycleIconPlacements, iconQuads } from './bicycle-lane-icons.mjs';

// White bicycle pictogram (side view, like the German Radweg symbol), drawn on a canvas: no image download.
let iconCanvas = null;

function buildIconCanvas(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const c = canvas.getContext('2d');
  const s = size / 256;
  c.strokeStyle = '#ffffff'; c.fillStyle = '#ffffff';
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.lineWidth = 14 * s;
  const wheel = (x) => { c.beginPath(); c.arc(x * s, 168 * s, 44 * s, 0, Math.PI * 2); c.stroke(); };
  wheel(62); wheel(194);
  c.beginPath();                                  // frame: rear hub - seat tube - crank - down tube - head tube - front hub
  c.moveTo(62 * s, 168 * s); c.lineTo(112 * s, 104 * s); c.lineTo(170 * s, 104 * s); c.lineTo(194 * s, 168 * s);
  c.moveTo(62 * s, 168 * s); c.lineTo(124 * s, 168 * s); c.lineTo(170 * s, 104 * s);
  c.moveTo(112 * s, 104 * s); c.lineTo(124 * s, 168 * s);
  c.moveTo(160 * s, 80 * s); c.lineTo(170 * s, 104 * s);           // fork / handlebar stem
  c.moveTo(146 * s, 76 * s); c.lineTo(176 * s, 76 * s);            // handlebar
  c.moveTo(96 * s, 86 * s); c.lineTo(128 * s, 86 * s);             // saddle
  c.moveTo(112 * s, 86 * s); c.lineTo(112 * s, 104 * s);
  c.stroke();
  return canvas;
}

/** Group with the bicycle pictograms of a tile, or null when the tile has no bicycle lanes. */
export function createBicycleLaneIcons(metadata, bicycleLaneIds) {
  const placements = bicycleIconPlacements(metadata?.lanes, bicycleLaneIds);
  if (placements.length === 0) return null;
  if (!iconCanvas) iconCanvas = buildIconCanvas();
  const { positions, uvs } = iconQuads(placements);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  const texture = new CanvasTexture(iconCanvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new MeshBasicMaterial({ map: texture, color: '#f2f2ec', transparent: true, opacity: 0.9,
    side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'bicycle-lane-icons';
  mesh.renderOrder = 111;                         // with the direction arrows (white road paint)
  mesh.frustumCulled = false;
  const group = new Group();
  group.name = 'bicycle-lane-icons';
  group.add(mesh);
  return group;
}

export function disposeBicycleLaneIcons(group) {
  group?.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    object.material.map?.dispose();
    object.material.dispose();
  });
}
