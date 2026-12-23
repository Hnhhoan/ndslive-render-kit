import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh,
  MeshBasicMaterial } from 'three';
import { buildLaneGuidanceGeometry } from './lane-guidance-geometry.mjs';

export function createLaneGuidance(metadata) {
  const vertices = buildLaneGuidanceGeometry(metadata.lanes, metadata.roadBoundaryRenderStyle);
  const group = new Group();
  group.name = 'lane-guidance';
  const styles = [
    ['sourceBoundaryCasings', '#263948', 0.86, 109],
    ['inferredBoundaryCasings', '#144e5b', 0.95, 109],
    ['sourceBoundaries', '#f7f5e8', 0.95, 110],
    ['inferredBoundaries', '#c7fffa', 1, 110],
    ['sourceArrows', '#f2f2ec', 0.9, 111],   // white road paint
    ['inferredArrows', '#e8ffff', 0.72, 111],
  ];
  for (const [name, color, opacity, renderOrder] of styles) {
    if (vertices[name].length === 0) continue;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertices[name]), 3));
    const material = new MeshBasicMaterial({ color, side: DoubleSide, transparent: true,
      opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}
