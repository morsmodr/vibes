import * as THREE from "three/webgpu";
import { treadSize, type Spot } from "./footpaths.ts";

// Ground wear and contact shade are part of the terrain material. They
// share its grain, slope, wetness and shadows, even on a perfectly flat pad.
const size = treadSize;
const data = new Uint8Array(size * size * 2);
export const yardMap = new THREE.DataTexture(data, size, size, THREE.RGFormat);
yardMap.minFilter = yardMap.magFilter = THREE.LinearFilter;
yardMap.needsUpdate = true;

type Point = { x: number; z: number };
type Yard = {
  foot: { width: number; depth: number };
  walk: Point[];
  supports: Point[];
};

/** Every home marked so far, and the cell where its own stones end. */
export const homesteads: { home: Spot; door: Spot }[] = [];

/** Adds the paths people have worn from door to door. */
export function treadPaths(wear: Uint8Array) {
  for (let i = 0; i < wear.length; i++) if (wear[i] > data[2 * i]) data[2 * i] = wear[i];
  yardMap.needsUpdate = true;
}

export function markYards(n: number, cell: number, basin: boolean) {
  data.fill(0);
  homesteads.length = 0;
  const scale = (n - 1) * cell / size;
  const { smoothstep } = THREE.MathUtils;
  return (x: number, y: number, angle: number, { foot, walk, supports }: Yard) => {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const cx = x * cell / scale - .5, cy = y * cell / scale - .5;
    const r = Math.ceil(5 / scale);
    for (let j = Math.max(0, Math.floor(cy) - r); j <= Math.min(size - 1, cy + r); j++) {
      for (let i = Math.max(0, Math.floor(cx) - r); i <= Math.min(size - 1, cx + r); i++) {
        const u = ((i - cx) * cos - (j - cy) * sin) * scale;
        const v = ((i - cx) * sin + (j - cy) * cos) * scale;
        const edge = Math.hypot(Math.max(0, Math.abs(u) - foot.width/2), Math.max(0, Math.abs(v) - foot.depth/2));
        const distance = (p: Point) => Math.hypot(u - p.x, v - p.z);
        const grit = Math.sin(5*u + 2*v) * .08 + Math.cos(7*v - u) * .05;
        let shade = .74 * (1 - smoothstep(edge, .04, .53));
        let wear = .46 * (1 - smoothstep(edge + grit, .1, .95));
        // Foot traffic broadens at the entrance, then trails off between
        // the last stones. A Basin porch opens onto a wider swept court.
        for (const p of walk) {
          const width = basin ? 1.47 : .94;
          const d = distance(p);
          const fade = 1 - smoothstep(p.z, 2.25, 4.3);
          wear = Math.max(wear, fade * (1 - smoothstep(d + grit, .22, width)));
          shade = Math.max(shade, .44 * (1 - smoothstep(d, .1, .45)));
        }
        for (const p of supports) shade = Math.max(shade, .67 * (1 - smoothstep(distance(p), 0, .42)));
        const k = (j * size + i) * 2;
        data[k] = Math.max(data[k], wear * 255);
        data[k+1] = Math.max(data[k+1], shade * 255);
      }
    }
    yardMap.needsUpdate = true;
    const { x: u, z: v } = walk[walk.length - 1], out = Math.max(v, 3.2);
    homesteads.push({ home: { x, y }, door: { x: x + (cos * u + sin * out) / cell, y: y + (cos * out - sin * u) / cell } });
  };
}
