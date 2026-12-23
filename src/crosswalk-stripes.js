import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group,
  Mesh, MeshBasicMaterial, Vector3 } from 'three';

export function createCrosswalkStripes(metadata) {
  const group = new Group();
  group.name = 'crosswalk-stripes';
  const style = metadata.roadSurfaceRenderStyle?.crosswalkStripes;
  if (!style || style.orientation !== 'perpendicularToCenterline' ||
      !(style.stripeWidthMeters > 0) || !(style.gapMeters > 0)) return group;
  const material = new MeshBasicMaterial({ color: style.color || '#ffffff',
    side: DoubleSide, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const period = style.stripeWidthMeters + style.gapMeters;
  for (const crosswalk of metadata.crosswalks || []) {
    const corners = crosswalk.polygonLocal;
    if (!Array.isArray(corners) || corners.length !== 4) continue;
    const [nearLeft, nearRight, farRight, farLeft] = corners.map((point) =>
      new Vector3(...point));
    const length = nearLeft.distanceTo(farLeft);
    if (length < style.stripeWidthMeters) continue;
    const vertices = [];
    const indices = [];
    for (let start = style.gapMeters / 2; start + style.stripeWidthMeters <= length;
      start += period) {
      const a = start / length;
      const b = (start + style.stripeWidthMeters) / length;
      const points = [nearLeft.clone().lerp(farLeft, a),
        nearRight.clone().lerp(farRight, a),
        nearRight.clone().lerp(farRight, b),
        nearLeft.clone().lerp(farLeft, b)];
      const offset = vertices.length / 3;
      points.forEach((point) => vertices.push(point.x, point.y + 0.12, point.z));
      indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3);
    }
    if (!vertices.length) continue;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new Mesh(geometry, material);
    mesh.name = `crosswalk-${crosswalk.surfaceId}-stripes`;
    mesh.renderOrder = 80;
    group.add(mesh);
  }
  return group;
}
