import * as THREE from "three/webgpu";
import { face, pad, sides, size, width } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { outletProfile, riverbedMask, valleyFloor } from "./downstreamFloor.ts";

export { riverbedMask, valleyFloor };

const { smoothstep } = THREE.MathUtils;
const edge = (width - 1) / 2;
const half = (size - 1) / 2;
const profile = outletProfile;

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
