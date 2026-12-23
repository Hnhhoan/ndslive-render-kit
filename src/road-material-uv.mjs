// Planar texture coordinates for road meshes (pure function, unit-tested): u = x / scale, v = -z / scale
// in the tile (GLB) frame, so lane surfaces and drivable areas of one tile share one continuous texture
// and neighbouring meshes show no seams.
export const ASPHALT_TILE_METERS = 6;

export function planarUvs(positions, scale = ASPHALT_TILE_METERS, matrixElements = null) {
  const count = Math.floor(positions.length / 3);
  const uvs = new Float32Array(count * 2);
  const m = matrixElements;   // optional column-major 4x4 (three.js Matrix4.elements) to the tile frame
  for (let i = 0; i < count; i += 1) {
    let x = positions[i * 3];
    let z = positions[i * 3 + 2];
    if (m) {
      const y = positions[i * 3 + 1];
      const px = m[0] * x + m[4] * y + m[8] * z + m[12];
      const pz = m[2] * x + m[6] * y + m[10] * z + m[14];
      x = px; z = pz;
    }
    uvs[i * 2] = x / scale;
    uvs[i * 2 + 1] = -z / scale;
  }
  return uvs;
}
