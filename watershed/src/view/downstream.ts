import * as THREE from "three/webgpu";
import { face, pad, sides, size, width } from "../reach/constants.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { channelAt, course, profile, riverbedMask, soaking, throat, uneven, valleyFloor } from "./downstreamFloor.ts";
import { cellAt, stride, surveyed, type Thread } from "./threads.ts";

export { riverbedMask, throat, valleyFloor };

const { smoothstep } = THREE.MathUtils;
const edge = (width - 1) / 2;
const half = (size - 1) / 2;

/** For each cell of the last playable row, how far a flood stands above the calm
 *  river there, and the level it stands at. */
export function brimTexture() {
  const map = new THREE.DataTexture(new Float32Array(8 * size), 4 * size, 1, THREE.RGFormat, THREE.FloatType);
  map.needsUpdate = true;
  return map;
}

export function extendWater(grid: THREE.BufferGeometry, outlets: Outlet[], brim?: THREE.DataTexture) {
  const sunk = new Map((surveyed(outlets)?.threads ?? []).filter((t) => t.head !== undefined).map((t) => [t.outlet!, t]));
  const p = grid.getAttribute("position");
  const strips: { start: number; end: number; control: number; controls: number[] }[] = [];
  const extra: number[] = [], cells: number[] = [], indices: number[] = [];
  const fringe: { row: number; cell: number; outlet?: Outlet; distance: number }[] = [];
  const carried: { side: number; rows: { d: number; center: number; span: number }[] }[] = [];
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
    // A river that sinks short of the controls has no water of its own to
    // follow there. Lay its sheet from where it sinks, at the depth it still
    // has in the last playable row.
    function carry(o: Outlet, { path, sinks, head }: Thread) {
      const from = p.count + cells.length / 2, across = 12;
      const facing = side % 2 ? 1 : -1, along = side < 2 ? 1 : 0;
      const outward = (k: number) => (path[k + 1 - along] - half) * facing - edge;
      const rows: { d: number; center: number; span: number; fall: number }[] = [];
      let reached = -Infinity;
      for (let k = Math.max(0, sinks! - 3) * stride; k < path.length; k += stride) {
        const d = outward(k);
        if (d < reached + 0.7) continue;
        reached = d;
        // It rises from under the last of the solver's film, so no line shows
        // where one takes over, then fills its bed from bank to bank.
        const full = 0.1 - 0.3 * (1 - smoothstep(k / stride, sinks! - 3, sinks!));
        rows.push({ d, center: path[k + along] - half, span: path[k + 3] + 4, fall: o.level - path[k + 2] - full });
      }
      const end = profile(o, 0).end + 10;
      for (let d = Math.max(0, reached) + 2; d <= end; d += d < 36 ? 2 : 4) {
        const { center, span, fall } = profile(o, d);
        rows.push({ d, center, span, fall: fall - 0.1 });
      }
      carried.push({ side, rows });
      for (const [r, { d, center, span, fall }] of rows.entries()) for (let i = 0; i <= across; i++) {
        const row = p.count + cells.length / 2, cross = center + span * (2 * i / across - 1), axis = (edge + d) * facing;
        extra.push(side < 2 ? axis : cross, -fall - head!, side < 2 ? cross : axis);
        fringe.push({ row, cell: o.control, outlet: o, distance: d });
        cells.push(o.control, Math.max(smoothstep(d, end - 6, end), 1 - smoothstep(d, rows[0].d, rows[0].d + 4)) || -1);
        if (!r || !i) continue;
        const [a, b] = side === 0 || side === 3 ? [row - across - 1, row] : [row, row - across - 1];
        indices.push(a - 1, b - 1, a, b - 1, b, a);
      }
      strips.push({ start: from, end: p.count + cells.length / 2, control: o.control, controls: o.controls });
    }
    let start = -pad;
    for (const o of outlets) {
      if (o.side !== side) continue;
      const own = sunk.get(o);
      if (own) { carry(o, own); continue; }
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
  // How deep each point past the map may look: shallow along its banks and
  // over its shoals. One shared depth painted a flat band of colour there.
  // In the margin it also carries what a flood lies on there, the land drawn
  // beneath, and its cell of the brim with how much of the flood gets so far.
  const pools = new Float32Array(2 * source.length).map((_, k) => [0.5, 0, 0, -1][k % 4]);
  const pool = new THREE.BufferAttribute(pools, 4);
  grid.setAttribute("pool", pool);
  const poolAt = (x: number, z: number, bank: number) =>
    smoothstep(-bank, 0, 3.6) * (0.35 + 0.65 * smoothstep(uneven(1.9 * x, 1.9 * z), 0.2, 0.75));
  const base = grid.index!.array;
  const all = new Uint32Array(indices.length + base.length);
  all.set(indices);
  all.set(base, indices.length);
  grid.setIndex(new THREE.BufferAttribute(all, 1));

  // A flood can move the main flow to a different mouth. Switch only
  // when the new weir has appreciably more head, or the old one dries.
  // Update only the distant rows. The seam always reads its own cells.
  let draped = false;
  // The country falls away from the solver's floor in places. Lay the sheet
  // over the drawn land there, so a flood never hangs in the air, and let its
  // far shore soak away unevenly. In steps, because it runs while loading.
  // The solver's water gives way to a river's own sheet. Both at once showed
  // a double edge, and foam where the solver spills over its controls.
  function under(x: number, z: number) {
    let hidden = 0;
    for (const { side, rows } of carried) {
      const d = (side < 2 ? x : z) * (side % 2 ? 1 : -1) - edge, along = side < 2 ? z : x;
      if (d <= rows[0].d || d > 0) continue;
      const row = rows.find((r) => r.d >= d) ?? rows[0];
      hidden = Math.max(hidden, smoothstep(d, rows[0].d + 1, rows[0].d + 5) * (1 - smoothstep(Math.abs(along - row.center), row.span - 2, row.span)));
    }
    return hidden;
  }
  function* drape(survey: NonNullable<ReturnType<typeof surveyed>>) {
    const { bed, banks, washes, drawn, depth: calm } = survey;
    const points = grid.getAttribute("position") as THREE.BufferAttribute;
    const sag = (i: number, x: number, z: number) => Math.min(0, drawn!(x, z) - bed[i]) * smoothstep(banks[i], 0, 4);
    for (let i = 0; i < p.count; i++) {
      if (i % 8192 === 8191) yield;
      const x = points.getX(i), z = points.getZ(i);
      if (Math.max(Math.abs(x), Math.abs(z)) <= half) continue;
      points.setY(i, sag(i, x, z));
      source[2 * i + 1] = Math.max(soaking(x, z, banks[i], !!washes[i]), under(x, z) || -1);
      const land = drawn!(x, z), out = Math.max(Math.abs(x), Math.abs(z)) - half, s = Math.abs(x) >= Math.abs(z) ? +(x > 0) : 2 + +(z > 0);
      const along = Math.min(size - 1, Math.max(0, Math.round((s < 2 ? z : x) + half)));
      // It soaks away over the meadow unevenly, and farther on beside a river.
      const from = Math.min(8.5, 0.5 + 6 * uneven(1.7 * x, 1.7 * z) + 4 * (1 - smoothstep(banks[i], 2, 14)));
      pools.set([poolAt(x, z, banks[i]), Math.max(land, calm && calm[i] > 0.02 ? bed[i] + calm[i] : -Infinity), land,
        s * size + along + 0.99 * (1 - smoothstep(out, from, from + 7))], 4 * i);
    }
    for (const [i, { row, cell, outlet, distance }] of fringe.entries()) {
      if (i % 1024 === 0) yield;
      const x = points.getX(row), z = points.getZ(row), own = outlet && sunk.get(outlet);
      // Beside a river only the solver's own pool is left, and the drawn river
      // has already turned away from it.
      let bank = outlet ? banks[cell] : 1e3, dry = !!washes[cell];
      if (own && distance <= 0) {
        bank = banks[cellAt(x + half, z + half)];
      } else if (outlet && (own || distance > 4)) {
        bank = Infinity;
        const along = outlet.side < 2 ? z : x;
        for (let k = 0; k < course(outlet).channels.length; k++) {
          const c = channelAt(outlet, k, distance);
          const past = Math.abs(along - c.axis) - c.width;
          if (past < bank) { bank = past; dry = c.deep < 0; }
        }
      } else points.setY(row, Math.min(points.getY(row), sag(cell, x, z)));
      // The narrowing sheet ends beside its channel, wherever the flood is higher.
      const side = outlet ? smoothstep(bank, 1.5, 4 + 3 * uneven(2 * x, 2 * z)) * (own ? 1 : smoothstep(distance, 4, 20))
        : 1 - smoothstep(banks[cell], 2, 6);
      source[2 * row + 1] = Math.max(source[2 * row + 1], soaking(x, z, bank, dry), side || -1);
      pools[4 * row] = poolAt(x, z, bank);
    }
    // Faces that have soaked away everywhere are never seen again, yet each of
    // their pixels ran the water shader to find that out. Fold them up.
    const index = grid.index!, faces = index.array;
    for (let i = 0; i < faces.length; i += 3) {
      if (i % 49152 === 0) yield;
      if (source[2 * faces[i] + 1] >= 1 && source[2 * faces[i + 1] + 1] >= 1 && source[2 * faces[i + 2] + 1] >= 1)
        faces[i + 1] = faces[i + 2] = faces[i];
    }
    index.needsUpdate = true;
    // A mouth can switch before the next draw and upload its own rows alone.
    attribute.addUpdateRange(0, source.length);
    points.needsUpdate = attribute.needsUpdate = pool.needsUpdate = true;
  }
  // A flood keeps its height over the border and lies on the drawn land. The
  // solver's own floor falls away there, and took it under the grass in a line.
  const high = new Float32Array(size), stands = new Float32Array(size);
  function overflow({ bed, depth: calm }: NonNullable<ReturnType<typeof surveyed>>, depth: Float32Array) {
    if (!brim || !calm) return;
    const data = brim.image.data as Float32Array;
    let changed = false;
    for (const side of sides) {
      for (let j = 0; j < size; j++) {
        const i = face(side, j), over = depth[i] - Math.max(0, calm[i]);
        high[j] = Math.max(0, over) * smoothstep(over, 0.03, 0.12);
        // It may follow the ground up a little, but never climbs a hill.
        stands[j] = high[j] ? bed[i] + depth[i] + 0.15 : -1e4;
      }
      // Its sides thin out over a cell or two, and no farther: the ground there is dry.
      for (let j = 1; j < size; j++) { high[j] = Math.max(high[j], Math.min(0.12, high[j - 1]) - 0.05); stands[j] = Math.max(stands[j], stands[j - 1] - 0.03); }
      for (let j = size - 2; j >= 0; j--) { high[j] = Math.max(high[j], Math.min(0.12, high[j + 1]) - 0.05); stands[j] = Math.max(stands[j], stands[j + 1] - 0.03); }
      for (let j = 0; j < size; j++) {
        const i = face(side, j), k = 2 * (side * size + j);
        // Without a flood its river may have drained, and nothing stands above it.
        const level = high[j] ? stands[j] : calm[i] > 0.02 ? bed[i] + Math.max(0, depth[i]) : 1e4;
        if (data[k] !== high[j] || Math.abs(data[k + 1] - level) > 0.01) changed = true;
        data[k] = high[j];
        data[k + 1] = level;
      }
    }
    if (changed) brim.needsUpdate = true;
  }
  return (depth: Float32Array, recorded?: Uint32Array) => {
    const known = surveyed(outlets), survey = draped ? undefined : known;
    if (known) overflow(known, depth);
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
