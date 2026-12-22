import * as THREE from "three/webgpu";
import { face, pad, sides, size, width } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";

const { smoothstep, lerp, clamp } = THREE.MathUtils;
const edge = (width - 1) / 2;
const half = (size - 1) / 2;

// The land and the visible water below the free overfall share a section.
// No extra storage or upstream feedback beyond the simulated valley.
function profile(o: Outlet, d: number) {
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
    // Project each channel into its own local frame. Its banks may
    // cross the diagonal at a corner, so never switch on the nearest side.
    const along = o.side < 2 ? z : x;
    const d = (o.side < 2 ? x : z) * (o.side % 2 ? 1 : -1) - edge;
    if (d <= 0 || along < o.first - half - 98 || along > o.last - half + 98) continue;
    const { center, span, fall, end, joined } = profile(o, d);
    const across = Math.abs(along - center);
    const shore = Math.sin(d * 0.31 + along * 0.17) + 0.6 * Math.sin(along * 0.35 - d * 0.21);
    const bank = across - span * (lerp(0.94, 0.72, smoothstep(d, 6, 26)) + 0.065 * shore);
    if (bank >= 54 || d >= end + 35) continue;
    // Record the resting waterline only within the rendered strip. The
    // smoothed floor will decide which shelves and islands sit above it.
    if (bedLevel && across <= span && d <= end + 10)
      bedLevel[index] = Math.max(bedLevel[index], o.level - fall);
    if (bank < 7 && bank > -12 && d < end + 8) banks[index] = 1;
    // Ease distant banks into the hills farther back than the throat.
    const approach = lerp(joined ? 16 : 6, 38 + 7 * shore, smoothstep(bank, 0, 15));
    const amount = smoothstep(d, 0, approach) * (1 - smoothstep(bank, 3, 34 + d * 0.11))
      * (1 - smoothstep(d, end + 4, end + 35));
    // Keep the lake interior submerged. Peninsula relief belongs near
    // the shore, where it cannot make a line of islands across a lake.
    const headland = joined ? smoothstep(bank, -14, 0) * (1.6 * Math.sin(along * 0.13 + d * 0.035) + 0.7 * shore) : 0;
    // The rounded end cap is defined inside the channel. Extrapolating
    // the parabola up a narrow outlet's banks creates enormous walls.
    const cap = Math.min(across, span);
    const section = o.level - fall - 1.8 + Math.max(0, bank + 3.6) * 0.49
      + Math.max(0, d - end + 0.32 * cap * cap / span + shore * 2) * 0.55
      + headland + Math.max(0, bank) * 0.09 * shore;
    // Between separate mouths, run the dry divides out into the lake.
    // Their taper follows distance from live channels, never a ring index.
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
    // Keep every mouth open while the banks converge. The foothills
    // start rising immediately outside the solver, even in a wet notch.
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
    // At a confluence the deepest channel wins. Combine raised shoulders
    // separately so they cannot close a neighbouring watercourse.
    open = Math.max(open, (1 - smoothstep(bank, 0, 8)) * smoothstep(d, 0, 3)
      * (1 - smoothstep(d, end, end + 29)) * smoothstep(height - result, 0, 0.4));
    cutBed = Math.min(cutBed, result);
    bankTop = Math.max(bankTop, result);
  }
  return cutBed + (bankTop - height) * (1 - open);
}

// A mineral bed can remain exposed at low flow. Only the water mesh
// shows current inundation. Keep raised divides between mouths dry.
export function riverbedMask(level: number, floor: number) {
  return smoothstep(level - floor, -0.12, 0.15);
}

export function extendWater(grid: THREE.BufferGeometry, outlets: Outlet[]) {
  const p = grid.getAttribute("position");
  const strips: { start: number; end: number; control: number; controls: number[] }[] = [];
  const extra: number[] = [], cells: number[] = [], indices: number[] = [];
  for (const side of sides) {
    // Newly wetted benches get a short runout. Permanent channels follow
    // their strongest live control beyond the first two bank-to-bank rows.
    function strip(first: number, last: number, outlet?: Outlet) {
      if (last <= first) return;
      let previous = Array.from({ length: last - first + 1 }, (_, i) => face(side, first + i, pad));
      const start = p.count + cells.length / 2 + 2 * previous.length;
      const length = outlet ? profile(outlet, 0).end + 10 : 22;
      for (let d = 2; d <= length; d += outlet && d < 36 ? 2 : 4) {
        const row = [];
        // Keep the two local rows, then fan the first shared samples out
        // past the shallows. Interpolating across a single uniform row
        // drew a straight colour break through every channel.
        const fan = outlet && d > 4 && d < 32;
        const common = outlet && !fan ? profile(outlet, d) : undefined;
        for (let i = 0; i < previous.length; i++) {
          let distance = d;
          if (fan) {
            const wave = Math.sin((first + i) * 0.143 + side);
            distance += (6 + 3.5 * wave) * (32 - d) / 26;
          }
          const section = fan ? profile(outlet, distance) : common;
          const axis = (edge + distance) * (side % 2 ? 1 : -1);
          const cross = section ? section.center + section.span * (2 * i / (last - first) - 1) : first + i - half;
          const dy = section ? -section.fall : -0.024 * d;
          row.push(p.count + cells.length / 2);
          // Feather the flood fringe near each permanent channel so
          // adjacent strips cannot leave long overlapping reflections.
          const reach = outlet ? length : Math.min(length, 6 + Math.min(i, last - first - i));
          cells.push(outlet && d > 4 ? outlet.control : face(side, first + i, pad), smoothstep(d, reach - 6, reach));
          if (side < 2) extra.push(axis, dy, cross);
          else extra.push(cross, dy, axis);
          if (!i) continue;
          const [a, b] = side === 0 || side === 3 ? [previous, row] : [row, previous];
          indices.push(a[i - 1], b[i - 1], a[i], b[i - 1], b[i], a[i]);
        }
        previous = row;
      }
      if (outlet) strips.push({ start, end: p.count + cells.length / 2, control: outlet.control, controls: outlet.controls });
    }
    let start = -pad;
    for (const o of outlets) {
      if (o.side !== side) continue;
      strip(start, o.first);
      strip(o.first, o.last, o);
      start = o.last;
    }
    strip(start, size - 1 + pad);
  }
  const points = new Float32Array(p.array.length + extra.length);
  points.set(p.array);
  points.set(extra, p.array.length);
  grid.setAttribute("position", new THREE.BufferAttribute(points, 3));
  grid.deleteAttribute("uv");
  grid.deleteAttribute("normal");
  const source = new Float32Array(p.count * 2 + cells.length);
  for (let i = 0; i < p.count; i++) source[i * 2] = i;
  source.set(cells, p.count * 2);
  const attribute = new THREE.BufferAttribute(source, 2);
  grid.setAttribute("sourceCell", attribute);
  const base = grid.index!.array;
  const all = new Uint32Array(indices.length + base.length);
  all.set(indices);
  all.set(base, indices.length);
  grid.setIndex(new THREE.BufferAttribute(all, 1));

  // A flood can move the main flow to a different mouth. Switch only
  // when the new weir has appreciably more head, or the old one dries.
  // Update only the distant rows. The seam always reads its own cells.
  return (depth: Float32Array, recorded?: Uint32Array) => {
    for (let k=0;k<strips.length;k++) {
      const strip=strips[k];
      const next=recorded ? recorded[k] : nextMouth(strip.control,strip.controls,depth);
      if(next===strip.control) continue;
      strip.control = next;
      for (let i = strip.start; i < strip.end; i++) source[2 * i] = next;
      attribute.addUpdateRange(2 * strip.start, 2 * (strip.end - strip.start));
      attribute.needsUpdate = true;
    }
  };
}

// Preserve normal hysteresis for play. During an edited replay choose each
// mouth once in chronological order, even if only one late frame is drawn.
function nextMouth(control:number,controls:number[],depth:Float32Array){
  let next=control;
  for(const i of controls) if(depth[i]>depth[next])next=i;
  return depth[control]>.07 && depth[next]<depth[control]+.12 ? control : next;
}
export function mouthHistory(outlets:Outlet[]) {
  const order=sides.flatMap(side=>outlets.filter(o=>o.side===side && o.last>o.first));
  let state=Uint32Array.from(order,o=>o.control);
  return (depth:Float32Array)=>{
    state=state.map((old,k)=>nextMouth(old,order[k].controls,depth));
    return state;
  };
}
