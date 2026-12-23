// Spray where a fall lands. Seated once on the first river, but shown by the
// live water, so a diverted or dried fall loses it.
import * as THREE from "three/webgpu";
import { cameraWorldMatrix, float, instancedBufferAttribute, int, ivec2, mix, positionView, smoothstep, texture, textureLoad, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import { clock, daylight, field, storm, sunshine } from "./atmosphere.ts";
import { basin } from "./place.ts";

const feet = 18, puffs = 3;
export function plungeMist(n: number, bed: Float32Array, depth: Float32Array,
  bedMap: THREE.DataTexture, depthAt: (x: THREE.Node<"int">, y: THREE.Node<"int">) => THREE.Node<"float">) {
  const surface = (i: number) => bed[i] + depth[i];
  const around = Array.from({ length: 16 }, (_, a) => Math.round(3 * Math.cos(a * Math.PI / 8)) * n + Math.round(3 * Math.sin(a * Math.PI / 8)));
  const found: { drop: number; x: number; z: number; from: number }[] = [];
  for (let z = 18; z < n - 18; z++) for (let x = 18; x < n - 18; x++) {
    const i = z * n + x;
    if (depth[i] < 0.1) continue;
    let drop = 0, from = i;
    for (const step of around) {
      const j = i + step;
      if (depth[j] > 0.08 && surface(j) - surface(i) > drop) { drop = surface(j) - surface(i); from = j; }
    }
    // Spray belongs to the landing, where the river has levelled again.
    let below = 0;
    for (const j of [i - 2, i + 2, i - 2 * n, i + 2 * n]) if (depth[j] > 0.08) below = Math.max(below, surface(i) - surface(j));
    if (drop > 2.6 && below < 0.6) found.push({ drop, x, z, from });
  }
  found.sort((a, b) => b.drop - a.drop);
  const kept: typeof found = [];
  for (const f of found) {
    if (kept.length === feet) break;
    if (kept.every((k) => Math.hypot(k.x - f.x, k.z - f.z) > 6)) kept.push(f);
  }
  if (!kept.length) return;
  const seat = new Float32Array(kept.length * puffs * 4), cells = new Float32Array(kept.length * puffs * 4);
  kept.forEach(({ drop, x, z, from }, k) => {
    for (let p = 0; p < puffs; p++) {
      const turn = k * 2.4 + p * 2.1, out = 0.5 + 0.55 * p, o = 4 * (k * puffs + p);
      const size = Math.min(9.5, 3.4 + 0.7 * drop) * (0.8 + 0.2 * p);
      seat.set([x - (n - 1) / 2 + out * Math.sin(turn), z - (n - 1) / 2 + out * Math.cos(turn), size, (k * 0.37 + p * 0.29) % 1], o);
      cells.set([x, z, from % n, Math.floor(from / n)], o);
    }
  });
  const pose = instancedBufferAttribute(new THREE.InstancedBufferAttribute(seat, 4), "vec4") as THREE.Node<"vec4">;
  const cell = instancedBufferAttribute(new THREE.InstancedBufferAttribute(cells, 4), "vec4") as THREE.Node<"vec4">;
  const level = (u: THREE.Node<"float">, v: THREE.Node<"float">) => {
    const x = int(u), y = int(v), d = depthAt(x, y);
    return vec2(textureLoad(bedMap, ivec2(x, y)).r.add(d), d);
  };
  const foot = level(cell.x, cell.y), head = level(cell.z, cell.w);
  const live = varying(smoothstep(1.4, 3.4, head.x.sub(foot.x)).mul(smoothstep(0.05, 0.2, head.y)));
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = vec3(pose.x, foot.x.add(pose.z.mul(0.2)), pose.y);
  material.scaleNode = vec2(pose.z.mul(1.2), pose.z);
  const phase = varying(pose.w);
  const drift = vec2(phase, phase.mul(1.7).sub(clock.mul(0.021)));
  const wisp = texture(field, uv().mul(vec2(0.16, 0.12)).add(drift)).level(float(1)).r.sub(0.5)
    .add(texture(field, uv().mul(vec2(0.37, 0.31)).add(drift.mul(1.6))).level(float(1)).a.sub(0.5).mul(0.7));
  // Fade to nothing well inside the card, and hang lower than it is wide.
  const body = uv().sub(vec2(0.5, 0.42)).mul(vec2(2.1, 2.5)).length().oneMinus().max(0);
  const alpha = smoothstep(0, 0.95, body.mul(body).add(body.mul(wisp).mul(1.5))).mul(live).mul(0.3);
  // Thin out where the card meets the rock, which would cut it like paper.
  const place = varying(cameraWorldMatrix.mul(vec4(positionView, 1)).xyz);
  const at = place.xz.add((n - 1) / 2).clamp(0, n - 1.01), cellAt = at.floor(), part = at.fract();
  const land = (dx: number, dz: number) => textureLoad(bedMap, ivec2(int(cellAt.x).add(int(dx)), int(cellAt.y).add(int(dz)))).r;
  const rock = mix(mix(land(0, 0), land(1, 0), part.x), mix(land(0, 1), land(1, 1), part.x), part.y);
  const clear = smoothstep(0, 2.2, place.y.sub(rock));
  const sky = basin ? vec3(0.78, 0.66, 0.55) : vec3(0.62, 0.72, 0.78);
  material.colorNode = vec4(sky.mul(daylight.mul(sunshine).mul(0.5).add(0.62)).mul(storm.mul(-0.3).add(1)), alpha.mul(clear));
  const sprite = new THREE.Sprite(material);
  sprite.count = kept.length * puffs;
  sprite.name = "Plunge mist";
  sprite.frustumCulled = false;
  sprite.renderOrder = 2;
  return sprite;
}
