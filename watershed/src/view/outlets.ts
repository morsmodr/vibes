// Scenery beyond an open face of the simulation. Keep the original water
// samples, including dry cells and genuine impoundments, on the inner grid.
// Only the extra margin is a visual continuation. It has no upstream flux.
import * as THREE from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import { createWater, currentTexture } from "./water.ts";
import { channels, displayDepth } from "./channel.ts";
import { packCurrent } from "./current.ts";
import type { WaterSim } from "../sim.ts";
const { lerp, smoothstep: s, clamp } = THREE.MathUtils;
const pad = 108;

function field(sim: WaterSim, range: THREE.BufferGeometry) {
  const half = (sim.n - 1) / 2;
  const pos = range.attributes.position;
  const lines = channels(sim).map((line) => {
    const { side, mid, phase, level } = line;
    const along = new Float32Array(pad + 2);
    const stage = new Float32Array(pad + 2).fill(level);
    // Vary the length, aspect and angle of the lower receiving basin.
    const end = 74 + 10 * Math.cos(phase * 0.73);
    for (let k = 0; k < along.length; k++) {
      const f = s(k, 0, 26);
      along[k] =
        mid +
        f *
          (7 * Math.sin(0.093 * k + phase) +
            3.6 * Math.sin(0.182 * k - 0.42 * phase) +
            0.16 * k * Math.cos(phase));
    }
    // Fit a downstream profile below the existing valley floor. Looking
    // ahead avoids crossing a hollow on top of an artificial embankment.
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        z = pos.getZ(i);
      const d = (side < 2 ? x : z) * (side % 2 === 0 ? -1 : 1) - half;
      if (d < 1 || d > pad) continue;
      const k = Math.round(d),
        off = Math.abs((side < 2 ? z : x) - along[k]);
      if (off > 14) continue;
      stage[k] = Math.min(stage[k], pos.getY(i) + 0.12 * off - 0.28);
    }
    const floor = Math.min(...stage.slice(0, 94));
    for (let i = stage.length - 1; i > 0; i--) stage[i - 1] = Math.min(stage[i - 1], stage[i] + 1.12);
    stage[0] = level;
    for (let i = 1; i < stage.length; i++) stage[i] = Math.min(stage[i], stage[i - 1] - 0.009);
    for (let j = 0; j < 9; j++)
      for (let i = 1; i < pad; i++) stage[i] = 0.25 * (stage[i - 1] + stage[i + 1]) + 0.5 * stage[i];
    const pool = Math.min(floor, stage[pad]);
    for (let k = 0; k < stage.length; k++) stage[k] = lerp(stage[k], pool, s(k, end - 35, end - 17));
    return { ...line, end, along, stage };
  });
  return (x: number, z: number) => {
    let nearest = Infinity,
      result;
    for (const line of lines) {
      const { side, mid, phase, end, along, stage, width, halfWidth } = line;
      const d = (side < 2 ? x : z) * (side % 2 === 0 ? -1 : 1) - half;
      if (d <= 0 || d > pad) continue;
      const t = side < 2 ? z : x;
      if (Math.abs(t - mid) > halfWidth + 51) continue;
      const spread = s(d, 0, 18);
      const axis = lerp(along[Math.floor(d)], along[Math.ceil(d)], d % 1);
      // Widen into a lower pool with a sloping beach at its far shore.
      const lake = s(d, end - 28, end + 3) * (1 - s(d, end + 5, end + 21));
      const shore = 0.86 + 0.19 * Math.sin(0.24 * t + 0.135 * d + phase) + 0.09 * Math.cos(0.37 * d - phase);
      const radius =
        lerp(halfWidth, width, spread) +
        spread * (0.031 * d + 0.66 * Math.sin(0.32 * d + phase)) +
        lake * shore * (7 + 0.59 * width + 4 * Math.sin(phase));
      const distance = Math.hypot(t - axis, Math.max(0, d - end) * 1.25);
      const bank = distance / radius;
      if (bank >= nearest || bank > 3.6) continue;
      const height = lerp(stage[Math.floor(d)], stage[Math.ceil(d)], d % 1);
      const section =
        (bank * bank - 1) * (1.12 + lake) + 0.12 * Math.sin(0.73 * t + 0.31 * d) * s(bank, 0.4, 1.9);
      const blend = (1 - s(bank, 1.46, 3.6)) * (1 - s(d, 94, 107));
      result = { side, bank, blend, height, section, d, line };
      nearest = bank;
    }
    return result;
  };
}

function red(a: Float32Array, n: number) {
  const t = new THREE.DataTexture(a, n, n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export function outlets(scene: THREE.Scene, sim: WaterSim, water: THREE.Mesh) {
  const range = scene.children.find(
    (m) =>
      m instanceof THREE.Mesh && m.geometry.hasAttribute("exposure") && !m.geometry.hasAttribute("shoulder"),
  ) as THREE.Mesh;
  const original = range.geometry,
    outer = original.clone();
  const pos = outer.attributes.position,
    n = sim.n,
    size = n + pad * 2,
    half = (size - 1) / 2;
  const h = new Float32Array(size * size),
    d = new Float32Array(h.length);
  const bed = red(h, size),
    depth = red(d, size);
  const current = currentTexture(size),
    local = currentTexture(n);
  const surface = createWater(size, 1, bed, (x, y) => textureLoad(depth, ivec2(x, y)).r, current.map);
  scene.add(surface);
  const course = field(sim, original);
  const seam = [];
  for (let i = 0; i < pos.count; i++) {
    const q = course(pos.getX(i), pos.getZ(i));
    if (!q) continue;
    const y = pos.getY(i);
    const shape = q.height + q.section;
    // Lower a slot into high ground, but prevent a floating sheet when
    // the ground on the other side of the boundary is lower than the bed.
    const target =
      q.bank < 1 ? shape : clamp(y, q.height + Math.min(0.62, q.section), shape + q.section * 0.36);
    pos.setY(i, lerp(y, target, q.blend * s(q.d, 0, 1.8)));
  }
  outer.computeVertexNormals();
  for (let i = 0; i < pos.count; i++) {
    if (Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))) <= 127.5) seam.push(i);
  }
  for (const i of seam)
    (outer.attributes.normal as THREE.BufferAttribute).copyAt(
      i,
      original.attributes.normal as THREE.BufferAttribute,
      i,
    );
  // Preserve a short feathered margin for overbank floodwater and
  // temporary exits that did not exist when the valley was generated.
  const spill: { i: number; edge: number; taper: number }[] = [];
  const apron: { i: number; edge: number; q: NonNullable<ReturnType<typeof course>> }[] = [];
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      if (x >= pad && z >= pad && x < pad + n && z < pad + n) continue;
      const q = course(x - half, z - half);

      const i = z * size + x,
        edge = clamp(x - pad, 0, n - 1) + n * clamp(z - pad, 0, n - 1);
      const distance = Math.max(Math.abs(x - half), Math.abs(z - half)) - (n - 1) * 0.5;
      if (distance < 12) spill.push({ i, edge, taper: 1 - s(distance, 0, 12) });
      if (q && q.bank <= 2.3) apron.push({ i, edge, q });
    }
  const grouped = new Set(apron.map((p) => p.q.line));
  function refresh() {
    const rates = new Map();
    for (const l of grouped) {
      let flux = 0;
      const w = Math.ceil(l.halfWidth + 2);
      for (let k = -w; k <= w; k++) {
        const v = Math.round(l.mid + (n - 1) / 2) + k;
        if (v < 0 || v >= n) continue;
        flux -= sim.inflow(
          l.side < 2 ? l.side * (n - 1) : v,
          l.side < 2 ? v : (l.side - 2) * (n - 1),
          l.side as 0 | 1 | 2 | 3,
        );
      }
      rates.set(l, clamp(Math.sqrt(flux / l.discharge), 0, 1.38));
    }
    packCurrent(sim, local.data);
    for (let z = 0; z < n; z++) {
      const j = (pad + z) * size + pad,
        i = z * n;
      h.set(sim.terrain.subarray(i, i + n), j);
      d.set(sim.depth.subarray(i, i + n), j);
      current.data.set(local.data.subarray(i * 2, (i + n) * 2), j * 2);
    }
    for (let k = 0; k < sim.depth.length; k++) {
      const d0 = sim.depth[k];
      if (d0 <= 0.012 || d0 > 0.18) continue;
      const i = (Math.floor(k / n) + pad) * size + (k % n) + pad;
      d[i] = displayDepth(sim, k);
      h[i] -= d[i] - d0;
    }
    for (const { i, edge, taper } of spill) {
      h[i] = sim.terrain[edge];
      d[i] = sim.depth[edge] * taper;
      current.data[2 * i] = local.data[edge * 2];
      current.data[2 * i + 1] = local.data[edge * 2 + 1];
    }
    for (const { i, edge, q } of apron) {
      const w = s(q.d, 0, 2.8);
      const rate = rates.get(q.line);
      const overflow = q.d < 12 ? d[i] : 0;
      const stage = lerp(sim.terrain[edge] + sim.depth[edge], q.height, w);
      h[i] = lerp(sim.terrain[edge], q.height + q.section, w);
      // The distal pool retains water when a feeder dries.
      const feed = lerp(rate, 1, s(q.d, q.line.end - 32, q.line.end - 16));
      d[i] = Math.max(0, stage - h[i]) * lerp(1, feed, w);
      if (overflow > d[i] && q.bank > 0.86) {
        d[i] = overflow;
        h[i] = sim.terrain[edge];
      }
      const speed = 48 * rate * (1 - s(q.d, 46, 72)) * (q.side % 2 === 0 ? -1 : 1);
      current.data[2 * i + (q.side < 2 ? 0 : 1)] = 128 + speed;
    }
    bed.needsUpdate = depth.needsUpdate = current.map.needsUpdate = true;
  }
  refresh();
  return {
    refresh,
    show(enabled: boolean) {
      const g = enabled ? outer : original;
      if (range.geometry !== g) scene.userData.invalidateShadows?.();
      range.geometry = g;
      water.visible = !enabled;
      surface.visible = enabled;
    },
  };
}
