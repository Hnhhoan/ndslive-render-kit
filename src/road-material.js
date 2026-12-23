import { BufferAttribute, CanvasTexture, DoubleSide, MeshBasicMaterial, RepeatWrapping,
  SRGBColorSpace } from 'three';
import { planarUvs } from './road-material-uv.mjs';

// One asphalt look for every drivable surface of a tile (road lane groups, intersection lane groups and
// drawn DRIVABLE areas), so the road reads as one paved surface instead of two flat colours.
// The texture is generated on a canvas (no image download); the canvas is built once and shared,
// each tile gets its own texture/material so disposing a tile never breaks another one.
const asphaltCanvases = new Map();   // base colour → canvas

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function buildAsphaltCanvas(size = 512, base = '#4a4d50') {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext('2d');
  const random = seeded(20261203);
  context.fillStyle = base;
  context.fillRect(0, 0, size, size);
  // soft wear patches (wrapped so the texture tiles without seams)
  for (let i = 0; i < 26; i += 1) {
    const x = random() * size; const y = random() * size;
    const r = 30 + random() * 90;
    const shade = random() < 0.5 ? '0,0,0' : '255,255,255';
    const alpha = 0.025 + random() * 0.035;
    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        const gradient = context.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        gradient.addColorStop(0, `rgba(${shade},${alpha})`);
        gradient.addColorStop(1, `rgba(${shade},0)`);
        context.fillStyle = gradient;
        context.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  }
  // aggregate grain: per-pixel noise plus a few light stones and dark pits
  const image = context.getImageData(0, 0, size, size);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (random() - 0.5) * 34;
    const speck = random();
    const extra = speck > 0.992 ? 38 : speck < 0.006 ? -30 : 0;
    for (let c = 0; c < 3; c += 1) data[i + c] = Math.max(0, Math.min(255, data[i + c] + n + extra));
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

// base: colour of the asphalt itself (grey road asphalt by default, red for bicycle crossings)
export function createAsphaltMaterial({ color = '#ffffff', polygonOffsetFactor = 0, base = '#4a4d50' } = {}) {
  if (!asphaltCanvases.has(base)) asphaltCanvases.set(base, buildAsphaltCanvas(512, base));
  const texture = new CanvasTexture(asphaltCanvases.get(base));
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new MeshBasicMaterial({ map: texture, color, side: DoubleSide,
    polygonOffset: polygonOffsetFactor !== 0, polygonOffsetFactor, polygonOffsetUnits: polygonOffsetFactor });
  material.name = 'nds-asphalt';
  return material;
}

/** Add planar UVs (tile frame) to a geometry; matrixElements maps its positions to the tile frame. */
export function addPlanarUvs(geometry, matrixElements = null) {
  const position = geometry.getAttribute('position');
  geometry.setAttribute('uv', new BufferAttribute(planarUvs(position.array, undefined, matrixElements), 2));
}
