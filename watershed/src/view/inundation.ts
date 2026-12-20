// Only used when stepping a frozen study forward. Preserve the original
// triangulation at the moving shoreline, even after a fill or a dig.
import * as THREE from "three/webgpu";
import type { WaterSim } from "../sim.ts";
import { brush } from "../terrain.ts";
import { WEATHER } from "../weather.ts";
import { DT } from "../game.ts";
import { packCurrent } from "./current.ts";

export function sequence(
  scene: THREE.Scene,
  sim: WaterSim,
  water: THREE.DataTexture,
  current: { data: Uint8Array; map: THREE.DataTexture },
  texture: THREE.DataTexture,
) {
  const { n, depth, terrain } = sim;
  const grid = scene.children.find(
    (m) => m instanceof THREE.Mesh && m.geometry.hasAttribute("shoulder"),
  ) as THREE.Mesh;
  const fixed = terrain.slice();
  const snapshots = new WeakMap<THREE.BufferGeometry, Float32Array>();
  let cx = 128;
  function update() {
    const g = grid.geometry,
      { position: p, uv } = g.attributes;
    if (!snapshots.has(g)) snapshots.set(g, new Float32Array(p.array));
    const src = snapshots.get(g)!;
    const active = new Float32Array(n * n);
    for (let i = 0; i < active.length; i++) {
      const q = terrain[i] !== fixed[i] ? 1 : THREE.MathUtils.smoothstep(depth[i], 0.012, 0.058);
      if (!q) continue;
      const x = i % n,
        z = Math.floor(i / n);
      for (let b = Math.max(0, z - 2); b <= Math.min(n - 1, z + 2); b++) {
        for (let a = Math.max(0, x - 2); a <= Math.min(n - 1, x + 2); a++) {
          const k = b * n + a;
          active[k] = Math.max(active[k], q * (Math.abs(a - x) > 1 || Math.abs(b - z) > 1 ? 0.52 : 1));
        }
      }
    }
    let hidden = 0,
      covered = 0,
      wet = 0;
    for (let i = 0; i < p.count; i++) {
      const x = Math.round(uv.getX(i) * 1020) / 4,
        z = Math.round((1 - uv.getY(i)) * 1020) / 4;
      const u = Math.min(254, Math.floor(x)),
        v = Math.min(254, Math.floor(z));
      const j = u + n * v,
        a = x - u,
        b = z - v;
      const at = (f: Float32Array) =>
        a + b <= 1
          ? f[j] * (1 - a - b) + f[j + 1] * a + f[j + n] * b
          : f[j + n + 1] * (a + b - 1) + f[j + n] * (1 - a) + f[j + 1] * (1 - b);
      const amount = at(active),
        h = at(terrain),
        d = at(depth);
      const old = src[3 * i + 1],
        y = THREE.MathUtils.lerp(old, h, amount);
      if (d > 0.06) {
        wet++;
        if (old >= h + d) hidden++;
        if (y >= h + d) covered++;
      }
      p.setXYZ(
        i,
        THREE.MathUtils.lerp(src[3 * i], x - 127.5, amount),
        y,
        THREE.MathUtils.lerp(src[3 * i + 2], z - 127.5, amount),
      );
    }
    p.needsUpdate = true;
    g.computeVertexNormals();
    scene.userData.reseat?.(g);
    texture.needsUpdate = water.needsUpdate = current.map.needsUpdate = true;
    packCurrent(sim, current.data);
    scene.userData.continuation.refresh();
    scene.userData.invalidateShadows?.();
    return { wet, hidden, covered, cx, volume: sim.volume() };
  }
  return (phase: "flow" | "flood" | "recession" | "fill" | "dig", ticks: number, edit = false) => {
    if (phase === "flow" && edit)
      for (let j = 8; j < 248; j++) if (depth[170 * n + j] > depth[170 * n + cx]) cx = j;
    if (edit && (phase === "fill" || phase === "dig"))
      brush(terrain, n, cx, 170, 4, phase === "fill" ? 2.5 : -3.4);
    const weather = WEATHER[phase === "flood" ? "storm" : phase === "recession" ? "drought" : "calm"];
    sim.rain = weather.rain;
    sim.evaporation = weather.evaporation;
    sim.step(DT, ticks);
    return update();
  };
}
