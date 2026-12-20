import * as THREE from "three/webgpu";

// Square rings share the exact vertex spacing of the outermost playable row.
// Each successive ring takes a longer step. Only the inner seam needs updates.
export function createRanges(n: number, cell: number, heights: Float32Array, inner: Float32Array, normals: THREE.BufferAttribute) {
  const half = (n - 1) * cell / 2;
  const edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let i = 0; i < n - 1; i++) edge.push(i * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let i = n - 1; i > 0; i--) edge.push(i * n);
  const width = edge.length;
  const rings = [0];
  while (rings.at(-1)! < 1250) rings.push(rings.at(-1)! * 1.055 + cell);
  const count = rings.length * width;
  const pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const indices = new Uint32Array((count - width) * 6);
  const geometry = new THREE.BufferGeometry();
  const color = new THREE.Color();
  const grass = new THREE.Color("#738d61"), rock = new THREE.Color("#586e6c");

  function build() {
    for (let k = 0; k < rings.length; k++) {
      const d = rings[k];
      for (let j = 0; j < width; j++) {
        const src = edge[j], index = k * width + j;
        const x = ((src % n) * cell - half) * (1 + d / half);
        const z = (Math.floor(src / n) * cell - half) * (1 + d / half);
        const offset = Math.min(half, d * 0.8);
        const px = Math.round((x * (half - offset) / (half + d) + half) / cell);
        const pz = Math.round((z * (half - offset) / (half + d) + half) / cell);
        const mirror = pz * n + px;
        const blend = THREE.MathUtils.smoothstep(d, 0, 52);
        const h = THREE.MathUtils.lerp(heights[mirror], ridgeHeight(x, z, d), blend);
        pos.setXYZ(index, x, h, z);
        color.copy(grass).lerp(rock, THREE.MathUtils.smoothstep(d, 0, 220));
        colors.setXYZ(index,
          THREE.MathUtils.lerp(inner[mirror * 3], color.r, blend),
          THREE.MathUtils.lerp(inner[mirror * 3 + 1], color.g, blend),
          THREE.MathUtils.lerp(inner[mirror * 3 + 2], color.b, blend));
        if (k) {
          const next = k * width + (j + 1) % width;
          const at = 6 * (index - width);
          indices[at] = index;
          indices[at + 1] = index - width;
          indices[at + 2] = next;
          indices[at + 3] = next;
          indices[at + 4] = index - width;
          indices[at + 5] = next - width;
        }
      }
    }
    pos.needsUpdate = colors.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  geometry.setAttribute("position", pos);
  geometry.setAttribute("color", colors);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  build();
  // Only the shared row follows editing. Copy its normals too so grazing
  // light cannot trace a square, and leave the rest of the range untouched.
  function patch() {
    const outer = geometry.attributes.normal as THREE.BufferAttribute;
    for (let j = 0; j < width; j++) {
      const i = edge[j];
      pos.setY(j, heights[i]);
      colors.setXYZ(j, inner[3 * i], inner[3 * i + 1], inner[3 * i + 2]);
      outer.copyAt(j, normals, i);
    }
    for (const attr of [pos, colors, outer]) {
      attr.addUpdateRange(0, width * 3);
      attr.needsUpdate = true;
    }
  }
  patch();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 1 }));
  return { mesh, patch };
}

// Broken ridgelines rise in successive folds, well behind the playable foothills.
function ridgeHeight(x: number, z: number, distance: number) {
  const range = THREE.MathUtils.smoothstep(distance, 35, 670);
  const fold = 0.5 + 0.5 * Math.sin(0.025 * Math.hypot(x, z) + 1.6 * Math.sin(x * 0.014 - z * 0.009));
  let v = 0;
  for (let i = 0, a = 0.5; i < 5; i++, a *= 0.53) {
    v += a * (1 - Math.abs(Math.sin(x * 0.012 + Math.cos(z * 0.015)) * Math.cos(z * 0.015 - x * 0.006)));
    const u = x * 1.63 - z * 1.17;
    z = z * 1.63 + x * 1.17;
    x = u;
  }
  return 4 + (45 + range * 98) * Math.max(0, v - 0.21) * (0.38 + 0.62 * fold);
}
