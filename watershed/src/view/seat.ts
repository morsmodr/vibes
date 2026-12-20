// The high-detail surface is independent of the simulation height samples.
// Index triangles by their XZ bounds, then intersect vertically. This also
// works at transitions where only one edge of a triangle has been split.
import * as THREE from "three/webgpu";

function faceHeight(g: THREE.BufferGeometry) {
  const p = g.attributes.position,
    indices = g.index!.array;
  const cells: Array<number[] | undefined> = new Array(256 * 256);
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k],
      b = indices[k + 1],
      c = indices[k + 2];
    const x0 = Math.floor(Math.min(p.getX(a), p.getX(b), p.getX(c)) + 127.5);
    const x1 = Math.floor(Math.max(p.getX(a), p.getX(b), p.getX(c)) + 127.5);
    const z0 = Math.floor(Math.min(p.getZ(a), p.getZ(b), p.getZ(c)) + 127.5);
    const z1 = Math.floor(Math.max(p.getZ(a), p.getZ(b), p.getZ(c)) + 127.5);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) (cells[x + 256 * z] ??= []).push(k);
  }
  return (x: number, z: number) => {
    const list = cells[Math.floor(x + 127.5) + 256 * Math.floor(z + 127.5)];
    if (!list) return;
    for (const k of list) {
      const a = indices[k],
        b = indices[k + 1],
        c = indices[k + 2];
      const u = x - p.getX(a),
        v = z - p.getZ(a);
      const i = p.getX(b) - p.getX(a),
        j = p.getZ(b) - p.getZ(a);
      const l = p.getX(c) - p.getX(a),
        m = p.getZ(c) - p.getZ(a);
      const det = i * m - l * j;
      const w = (u * m - v * l) / det,
        h = (v * i - u * j) / det;
      if (w >= -1e-5 && h >= -1e-5 && w + h <= 1.00001)
        return p.getY(a) * (1 - w - h) + w * p.getY(b) + h * p.getY(c);
    }
  };
}

export function seat(scene: THREE.Scene, base: THREE.BufferGeometry, mask: Float32Array) {
  const copies = new Map<THREE.InstancedMesh, Float32Array>();
  const before = scene.onBeforeRender;
  let grass: THREE.InstancedMesh | undefined;
  for (const m of scene.children)
    if (m instanceof THREE.InstancedMesh) {
      if (m.name === "Interior detail" && m.instanceMatrix.usage === THREE.DynamicDrawUsage) grass = m;
      else copies.set(m, new Float32Array(m.instanceMatrix.array));
    }
  let height: ReturnType<typeof faceHeight> | undefined;
  let original: Float32Array | undefined;
  let version = -1;
  function settle(m: THREE.InstancedMesh, source: Float32Array) {
    const dst = m.instanceMatrix.array;
    for (let j = 0; j < m.count; j++) {
      const k = j * 16,
        x = source[k + 12],
        z = source[k + 14];
      dst[k + 13] = source[k + 13];
      if (!height || !mask[Math.round(x + 127.5) + 256 * Math.round(z + 127.5)]) continue;
      const top = height(x, z);
      if (top === undefined) continue;
      const tree = m.name === "Standing trees";
      const foot = m === grass ? 0.02 : tree ? 0.06 : 0.29 * Math.abs(source[k + 5]);
      dst[k + 13] = top - foot;
    }
    m.instanceMatrix.needsUpdate = true;
    m.boundingSphere = null;
  }
  // Grass is compacted for each camera before the draw. Retain the original
  // heights so switching to the control never accumulates a displacement.
  scene.onBeforeRender = function (...args) {
    before.apply(this, args);
    if (!grass || version === grass.instanceMatrix.version) return;
    original = new Float32Array(grass.instanceMatrix.array.subarray(0, grass.count * 16));
    if (height) settle(grass, original);
    version = grass.instanceMatrix.version;
  };
  return (g: THREE.BufferGeometry) => {
    height = g === base ? undefined : faceHeight(g);
    for (const [m, source] of copies) settle(m, source);
    if (grass && original) {
      settle(grass, original);
      version = grass.instanceMatrix.version;
    }
  };
}
