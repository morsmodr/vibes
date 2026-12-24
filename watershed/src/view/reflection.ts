import * as THREE from "three/webgpu";
import { float, If, ivec2, positionWorld, smoothstep, textureLoad, vec2 } from "three/tsl";
import { basin } from "./place.ts";

// One nearest trunk per world unit. Each probe recovers the original
// sub-cell trunk position, root elevation and height. Rebuild only when
// the stand changes, never when the camera or the water moves.
const size = 256;
const data = new Uint8Array(size * size * 4);
const canopy = new THREE.DataTexture(data, size, size);

export function* indexTreesAsync(mesh: THREE.InstancedMesh) {
  data.fill(0);
  const m = mesh.instanceMatrix.array;
  const end = mesh.count * 16;
  for (let j = 0; j < end; j += 16) {
    if (j && j % 3200 === 0) yield;
    const x = m[j + 12] + (size - 1) / 2, z = m[j + 14] + (size - 1) / 2;
    const base = Math.round((m[j + 13] + 5) * 6);
    const height = Math.round(50 * Math.hypot(m[j + 4], m[j + 5], m[j + 6]));
    for (let v = Math.max(0, Math.ceil(z - 3)); v <= Math.min(size - 1, z + 3); v++) {
      for (let u = Math.max(0, Math.ceil(x - 3)); u <= Math.min(size - 1, x + 3); u++) {
        const i = (v * size + u) * 4;
        const dx = Math.round((x - u) * 40), dz = Math.round((z - v) * 40);
        if (data[i + 3] && dx * dx + dz * dz >= (data[i] - 128) ** 2 + (data[i + 1] - 128) ** 2) continue;
        data[i] = dx + 128;
        data[i + 1] = dz + 128;
        data[i + 2] = THREE.MathUtils.clamp(base, 0, 255);
        data[i + 3] = height;
      }
    }
  }
  canopy.needsUpdate = true;
}

export function indexTrees(mesh: THREE.InstancedMesh) {
  const gen = indexTreesAsync(mesh);
  while (!gen.next().done) {}
}

export function copyCanopyData(): Uint8Array<ArrayBuffer> {
  return data.slice();
}

export function restoreCanopyData(src: Uint8Array) {
  data.set(src);
  canopy.needsUpdate = true;
}

type Scalar = THREE.Node<"float">;

// Intersect the disturbed mirror ray with tapered firs or rounded
// cottonwoods. The sky and the sun must disappear behind the same crown.
export function treeCover(ray: THREE.Node<"vec3">, distance: Scalar, flutter: Scalar) {
  const cover = float(0).toVar();
  If(distance.lessThan(96).and(ray.y.greaterThan(0)).and(ray.y.lessThan(0.8)), () => {
    const length = ray.xz.length().max(0.001);
    const dir = ray.xz.div(length);
    const slope = ray.y.div(length);
    const origin = positionWorld.xz.add((size - 1) / 2);
    function probe(reach: number) {
      const cell = origin.add(dir.mul(reach)).add(0.5).floor().clamp(0, size - 1);
      const tree = textureLoad(canopy, ivec2(cell)).mul(255);
      const delta = cell.sub(origin).add(tree.rg.sub(128).div(40));
      const along = delta.dot(dir);
      const side = delta.dot(vec2(dir.y, dir.x.negate())).abs();
      const h = tree.a.div(50);
      const y = positionWorld.y.add(along.mul(slope)).sub(tree.b.div(6).sub(5));
      const dy = y.sub(h.mul(0.57));
      const crown = basin ? h.mul(0.39).sub(dy.mul(dy).mul(1.8).div(h.max(0.01)))
        : h.sub(y).mul(0.31);
      const radius = crown.add(flutter.mul(h).mul(0.18)).max(h.mul(0.02));
      // Signed margin inside the crown. Filter the union only once.
      return radius.sub(side).min(y).min(h.sub(y)).min(along).min(h.sub(0.3));
    }
    const margin = probe(2).max(probe(5)).max(probe(8.5)).max(probe(13));
    cover.assign(smoothstep(-0.15, 0.23, margin)
      .mul(smoothstep(60, 96, distance).oneMinus()).mul(smoothstep(0.65, 0.8, ray.y).oneMinus()));
  });
  return cover;
}
