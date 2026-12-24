import * as THREE from "three/webgpu";
import { face, pad, sides, size, width } from "../reach/domain.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { channelAt, course, profile, riverbedMask, soaking, throat, uneven, valleyFloor } from "./downstreamFloor.ts";
import { settleMouths, settled, surveyed } from "./threads.ts";

export { riverbedMask, throat, valleyFloor };

const { smoothstep } = THREE.MathUtils;
const edge = (width - 1) / 2;
const half = (size - 1) / 2;

export function extendWater(grid: THREE.BufferGeometry, outlets: Outlet[]) {
  const p = grid.getAttribute("position");
  const strips: { start: number; end: number; control: number; controls: number[] }[] = [];
  const extra: number[] = [], cells: number[] = [], indices: number[] = [];
  const fringe: { row: number; cell: number; outlet?: Outlet; distance: number }[] = [];
  const spans: { row: number; side: number; outlet: Outlet; distance: number; t: number }[] = [];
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
            // A wide sheet closes in fast, so a full wave would fold it.
            const wave = Math.sin((first + i) * 0.143 + side) * Math.min(1, 30 / (last - first));
            distance += (6 + 3.5 * wave) * (32 - d) / 26;
          }
          const section = fan ? profile(outlet, distance) : common;
          const axis = (edge + distance) * (side % 2 ? 1 : -1);
          const cross = section ? section.center + section.span * (2 * i / (last - first) - 1) : first + i - half;
          const dy = section ? -section.fall : -0.024 * d;
          if (outlet) spans.push({ row: p.count + cells.length / 2, side, outlet, distance, t: 2 * i / (last - first) - 1 });
          row.push(p.count + cells.length / 2);
          fringe.push({ row: p.count + cells.length / 2, cell: face(side, first + i, pad), outlet, distance });
          // Feather the flood fringe near each permanent channel so
          // adjacent strips cannot leave long overlapping reflections.
          const reach = outlet ? length : Math.min(length, 6 + Math.min(i, last - first - i));
          cells.push(outlet && d > 4 ? outlet.control : face(side, first + i, pad), smoothstep(d, reach - 6, reach) || -1);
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
  for (let i = 0; i < p.count; i++) source.set([i, -1], i * 2);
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
  // If sim.worker already settled mouths before extendWater ran, rows already sit on final channels.
  let placed = settled(outlets), draped = false;
  // The country falls away from the solver's floor in places. Lay the sheet
  // over the drawn land there, so a flood never hangs in the air, and let its
  // far shore soak away unevenly. In steps, because it runs while loading.
  function* drape(survey: NonNullable<ReturnType<typeof surveyed>>) {
    const { bed, banks, washes, drawn } = survey;
    const points = grid.getAttribute("position") as THREE.BufferAttribute;
    const sag = (i: number, x: number, z: number) => Math.min(0, drawn!(x, z) - bed[i]) * smoothstep(banks[i], 0, 4);
    for (let i = 0; i < p.count; i++) {
      if (i % 8192 === 8191) yield;
      const x = points.getX(i), z = points.getZ(i);
      if (Math.max(Math.abs(x), Math.abs(z)) <= half) continue;
      points.setY(i, sag(i, x, z));
      source[2 * i + 1] = soaking(x, z, banks[i], !!washes[i]);
    }
    for (const [i, { row, cell, outlet, distance }] of fringe.entries()) {
      if (i % 1024 === 0) yield;
      const x = points.getX(row), z = points.getZ(row);
      // Beside a river only the solver's own pool is left, and the drawn river
      // has already turned away from it.
      let bank = outlet ? banks[cell] : 1e3, dry = !!washes[cell];
      if (outlet && distance > 4) {
        bank = Infinity;
        const along = outlet.side < 2 ? z : x;
        for (let k = 0; k < course(outlet).channels.length; k++) {
          const c = channelAt(outlet, k, distance);
          const past = Math.abs(along - c.axis) - c.width;
          if (past < bank) { bank = past; dry = c.deep < 0; }
        }
      } else points.setY(row, Math.min(points.getY(row), sag(cell, x, z)));
      // The narrowing sheet ends beside its channel, wherever the flood is higher.
      const side = outlet ? smoothstep(bank, 1.5, 4 + 3 * uneven(2 * x, 2 * z)) * smoothstep(distance, 4, 20)
        : 1 - smoothstep(banks[cell], 2, 6);
      source[2 * row + 1] = Math.max(source[2 * row + 1], soaking(x, z, bank, dry), side || -1);
    }
    // A mouth can switch before the next draw and upload its own rows alone.
    attribute.addUpdateRange(0, source.length);
    points.needsUpdate = attribute.needsUpdate = true;
  }
  return (depth: Float32Array, recorded?: Uint32Array) => {
    if (!placed) {
      // The first water shows where each river really crosses. Move the
      // sheet over those channels once, without changing its triangles.
      settleMouths(outlets, depth);
      placed = settled(outlets);
      const moved = grid.getAttribute("position") as THREE.BufferAttribute;
      for (const { row, side, outlet, distance, t } of spans) {
        const { center, span } = profile(outlet, distance);
        if (side < 2) moved.setZ(row, center + span * t);
        else moved.setX(row, center + span * t);
      }
      moved.needsUpdate = true;
    }
    const survey = draped ? undefined : surveyed(outlets);
    if (survey) {
      // The land takes longer to build than the first water. In calm weather no
      // second frame may follow it.
      draped = true;
      if (survey.drawn) for (const _ of drape(survey));
      else survey.finished = () => drape(survey);
    }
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
