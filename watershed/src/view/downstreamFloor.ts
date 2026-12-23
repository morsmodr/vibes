// Pure downstream channel floor and riverbed mask math (zero Three.js WebGPU dependency)
// so ranges.worker.ts can build outer terrain off the main thread without pulling in Three.
import { clamp, lerp, smoothstep } from "three/src/math/MathUtils.js";
import { pad, size, width } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";

const edge = (width - 1) / 2;
const half = (size - 1) / 2;

export function outletProfile(o: Outlet, d: number) {
  const joined = o.mouths.length > 1;
  const mid = (o.first + o.last) / 2;
  const radius = (o.last - o.first) / 2;
  const phase = o.side * 1.7 + mid * 0.174 + o.level * 0.13;
  const end = 104 + 19 * Math.sin(phase);
  const t = smoothstep(d, 4, joined ? 73 : 42);
  const bend = 9 * Math.sin(d * 0.058 + phase) + 14 * Math.sin(d * 0.031 - phase);
  const spread = 1 + (1 + 0.4 * Math.cos(phase)) * smoothstep(d, end - 44, end - 7);
  const desired = joined ? (10 + radius * 0.44) * (1 + 0.19 * Math.sin(d * 0.085 + phase))
    : (5.8 + 0.24 * radius + Math.sin(d * 0.14 + phase)) * spread;
  const lo = Math.max(o.low, -pad - d) + 0.25;
  const hi = Math.min(o.high, size - 1 + pad + d) - 0.25;
  const span = lerp(radius, Math.min(desired, (hi - lo) * 0.43), t);
  const center = lerp(mid, clamp(mid + bend, lo + span, hi - span), t) - half;
  const fall = 0.024 * Math.min(joined ? 12 : end - 30, d) + Math.max(0, o.level - 3) * smoothstep(d, 0, Math.min(72, end - 10));
  return { center, span, fall, end, joined };
}

// Mark the banks for local edge splits while sampling the range mesh.
export function valleyFloor(outlets: Outlet[], x: number, z: number, height: number, banks: Uint8Array, index: number, bedLevel?: Float32Array) {
  const outside = Math.max(Math.abs(x), Math.abs(z)) - edge;
  if (outside <= 0 || outside >= 160) return height;
  let cutBed = height, bankTop = height, open = 0;
  for (const o of outlets) {
    const along = o.side < 2 ? z : x;
    const d = (o.side < 2 ? x : z) * (o.side % 2 ? 1 : -1) - edge;
    if (d <= 0 || along < o.first - half - 98 || along > o.last - half + 98) continue;
    const { center, span, fall, end, joined } = outletProfile(o, d);
    const across = Math.abs(along - center);
    const shore = Math.sin(d * 0.31 + along * 0.17) + 0.6 * Math.sin(along * 0.35 - d * 0.21);
    const bank = across - span * (lerp(0.94, 0.72, smoothstep(d, 6, 26)) + 0.065 * shore);
    if (bank >= 54 || d >= end + 35) continue;
    if (bedLevel && across <= span && d <= end + 10)
      bedLevel[index] = Math.max(bedLevel[index], o.level - fall);
    if (bank < 7 && bank > -12 && d < end + 8) banks[index] = 1;
    const approach = lerp(joined ? 16 : 6, 38 + 7 * shore, smoothstep(bank, 0, 15));
    const amount = smoothstep(d, 0, approach) * (1 - smoothstep(bank, 3, 34 + d * 0.11))
      * (1 - smoothstep(d, end + 4, end + 35));
    const headland = joined ? smoothstep(bank, -14, 0) * (1.6 * Math.sin(along * 0.13 + d * 0.035) + 0.7 * shore) : 0;
    const cap = Math.min(across, span);
    const section = o.level - fall - 1.8 + Math.max(0, bank + 3.6) * 0.49
      + Math.max(0, d - end + 0.32 * cap * cap / span + shore * 2) * 0.55
      + headland + Math.max(0, bank) * 0.09 * shore;
    let tongue = 0;
    if (joined && d < 52) {
      let gap = Infinity;
      for (const m of o.mouths) gap = Math.min(gap, Math.abs(along + half - m.center) - m.radius * 0.79);
      const tip = 15 + 17 * smoothstep(gap, 1, 24) + 6 * shore;
      tongue = (3.6 + 0.78 * shore + 1.8 * smoothstep(gap, 3, 21))
        * smoothstep(gap, -1, 7) * (1 - smoothstep(d, tip - 12, tip + 10));
      if (tongue > 0.2) banks[index] = 1;
    }
    let result = lerp(height, section + tongue, amount);
    if (d < 44) {
      const merge = smoothstep(d, 2, 36);
      for (const mouth of o.mouths) {
        const ratio = (2 * mouth.center - o.first - o.last) / (o.last - o.first);
        const axis = center + ratio * span * (1 - 0.46 * merge);
        const r = Math.max(2, Math.min(0.51 * mouth.radius, span * 0.56));
        const distance = Math.abs(along - axis);
        const cut = (1 - smoothstep(distance, r, 2 * r + 3)) * smoothstep(d, 0, 2) * (1 - smoothstep(d, 32, 44));
        result = lerp(result, Math.min(result, o.level - fall - 1.2), cut);
        if (distance < r + 4) banks[index] = 1;
      }
    }
    open = Math.max(open, (1 - smoothstep(bank, 0, 8)) * smoothstep(d, 0, 3)
      * (1 - smoothstep(d, end, end + 29)) * smoothstep(height - result, 0, 0.4));
    cutBed = Math.min(cutBed, result);
    bankTop = Math.max(bankTop, result);
  }
  return cutBed + (bankTop - height) * (1 - open);
}

export function riverbedMask(level: number, floor: number) {
  return smoothstep(level - floor, -0.12, 0.15);
}
