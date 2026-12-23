// Run the same weathered D construction as look.html in the simulation
// worker. Return only the buffers the live renderer needs. The lattice
// vertices are the bed for the rules, picking, water and edits.
import { generateTerrain } from "../terrain.ts";
import { landscapeOf } from "../view/landscape.ts";
import { variant, dryArea } from "../view/geology.ts";
import { grade, gridGeometry } from "../view/grid.ts";
import { relief } from "../view/relief.ts";
import { size as n } from "./domain.ts";
export function survey(
  key: number,
  terrain: Float32Array,
  depth: Float32Array,
  homes: { x: number; y: number }[],
  fine?: Float32Array,
) {
  const source = gridGeometry(n, 1);
  const { position, normal } = source.attributes;
  for (let i = 0; i < n * n; i++) {
    const { dx, dz } = grade(terrain, n, 1, i % n, i >> 8);
    const f = 1 / Math.hypot(dx, 1, dz);
    normal.setXYZ(i, dx * f, f, dz * f);
    position.setY(i, terrain[i]);
  }
  const work = relief(source, n, depth, 1, key, landscapeOf(key) === "basin", true);
  let part = work.next();
  while (!part.done) part = work.next();
  const mask = dryArea(terrain, depth);
  // Keep the seed's original house pads intact. A different list of
  // candidates also changes the bearing of the opening camera.
  for (const { x, y } of homes)
    for (let z = Math.max(0, y - 7); z <= Math.min(n - 1, y + 7); z++)
      for (let u = Math.max(0, x - 7); u <= Math.min(n - 1, x + 7); u++) {
        const k = z * n + u;
        mask[k] *= Math.max(0, Math.min(1, (Math.hypot(u - x, z - y) - 3) / 4));
      }
  const rock = variant(key, part.value.geometry, terrain, mask, fine ?? generateTerrain(1024, key), true, true);
  const { position: p, uv, normal: normals, exposure, shoulder } = rock.attributes;
  const count = p.count;
  const pa = p.array as Float32Array;
  const uva = uv.array as Float32Array;
  // Keep the hydraulic lattice rectilinear even at chipped edges.
  for (let i = 0; i < count; i++) {
    pa[i * 3] = Math.round(uva[i * 2] * 1020) / 4 - 127.5;
    pa[i * 3 + 2] = Math.round((1 - uva[i * 2 + 1]) * 1020) / 4 - 127.5;
  }
  // Keep the lattice prefix for plants and rules. Sort all extra
  // vertices by row so a brush stroke uploads only nearby rows.
  const rows = new Uint32Array(n + 1);
  rows[0] = n * n;
  for (let i = n * n; i < count; i++) rows[Math.floor(pa[i * 3 + 2] + 127.5) + 1]++;
  for (let z = 1; z <= n; z++) rows[z] += rows[z - 1];
  const cursor = rows.slice(),
    to = new Uint32Array(count);
  for (let i = 0; i < n * n; i++) to[i] = i;
  for (let i = n * n; i < count; i++) to[i] = cursor[Math.floor(pa[i * 3 + 2] + 127.5)]++;
  function reorder(attr: typeof p) {
    const size = attr.itemSize,
      src = attr.array as Float32Array,
      data = new Float32Array(src.length);
    if (size === 3) {
      for (let i = 0; i < count; i++) {
        const dst = to[i] * 3, s = i * 3;
        data[dst] = src[s]; data[dst + 1] = src[s + 1]; data[dst + 2] = src[s + 2];
      }
    } else if (size === 2) {
      for (let i = 0; i < count; i++) {
        const dst = to[i] * 2, s = i * 2;
        data[dst] = src[s]; data[dst + 1] = src[s + 1];
      }
    } else {
      for (let i = 0; i < count; i++) data[to[i]] = src[i];
    }
    return data;
  }
  // Subdivision appends child faces far from their siblings. Visit nearby
  // cells together so the GPU can reuse their transformed vertices. Keep
  // vertex IDs and the order within each picking cell exactly as before.
  const faces = rock.index!.array;
  const bins = new Uint32Array(n * n), keys = new Uint16Array(faces.length / 3);
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3, b = faces[i + 1] * 3, c = faces[i + 2] * 3;
    const x = Math.floor((pa[a] + pa[b] + pa[c]) / 3 + 127.5);
    const z = Math.floor((pa[a + 2] + pa[b + 2] + pa[c + 2]) / 3 + 127.5);
    const k = (z >> 2) * (4 * n) + (x >> 2) * 16 + (z & 3) * 4 + (x & 3);
    keys[i / 3] = k;
    bins[k] += 3;
  }
  for (let key = 0, start = 0; key < bins.length; key++) {
    const length = bins[key];
    bins[key] = start;
    start += length;
  }
  const indices = new Uint32Array(faces.length);
  for (let i = 0; i < faces.length; i += 3) {
    const key = keys[i / 3], j = bins[key];
    indices[j] = to[faces[i]];
    indices[j+1] = to[faces[i+1]];
    indices[j+2] = to[faces[i+2]];
    bins[key] += 3;
  }
  return {
    rows,
    indices,
    position: reorder(p),
    uv: reorder(uv),
    normal: reorder(normals),
    exposure: reorder(exposure),
    shoulder: reorder(shoulder),
  };
}
export type Survey = ReturnType<typeof survey>;
