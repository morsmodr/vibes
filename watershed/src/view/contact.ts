import * as THREE from "three/webgpu";

// Bake the footprint of the actual stones and tree stands. Instances are
// only removed during play, so the count invalidates the whole field.
export function contacts(n: number, cell: number) {
  const size = 2 * n, scale = 2 / cell;
  const data = new Uint8Array(size * size);
  const map = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  let count = 0;

  function stamp(mesh: THREE.InstancedMesh, reach: number, strength: number) {
    const end = mesh.count * 16;
    for (let i = 0; i < end; i += 2048)
      stampRange(mesh.instanceMatrix.array, i, Math.min(i + 2048, end), reach, strength);
  }

  function stampRange(m: ArrayLike<number>, start: number, end: number, reach: number, strength: number) {
    for (let i = start; i < end; i += 16) {
      const x = m[i + 12] * scale + (size - 1) * 0.5;
      const y = m[i + 14] * scale + (size - 1) * 0.5;
      const radius = Math.max(1.2, scale * reach * Math.hypot(m[i], m[i + 1], m[i + 2]));
      const r2 = 1 / (radius * radius);
      const right = Math.min(size - 1, x + radius), bottom = Math.min(size - 1, y + radius);
      for (let v = Math.max(0, Math.ceil(y - radius)); v <= bottom; v++) {
        const row = v * size, fall = 1 - (v - y) * (v - y) * r2;
        for (let u = Math.max(0, Math.ceil(x - radius)); u <= right; u++) {
          const d = fall - (u - x) * (u - x) * r2;
          if (d > 0) data[row + u] = Math.min(255, data[row + u] + strength * d * d);
        }
      }
    }
  }
  return {
    map,
    update(trees: THREE.InstancedMesh, brush: THREE.InstancedMesh, stones: THREE.InstancedMesh) {
      if (count === trees.count + brush.count + stones.count) return;
      count = trees.count + brush.count + stones.count;
      data.fill(0);
      stamp(trees, 0.71, 189);
      stamp(brush, 0.89, 104);
      stamp(stones, 1.84, 215);
      map.needsUpdate = true;
    },
  };
}
