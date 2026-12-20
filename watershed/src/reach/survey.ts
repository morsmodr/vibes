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
  const rock = variant(key, part.value.geometry, terrain, mask, generateTerrain(1024, key), true, true);
  const { position: p, uv, normal: normals, exposure, shoulder } = rock.attributes;
  // Keep the hydraulic lattice rectilinear even at chipped edges.
  for (let i = 0; i < p.count; i++) {
    p.setX(i, Math.round(uv.getX(i) * 1020) / 4 - 127.5);
    p.setZ(i, Math.round((1 - uv.getY(i)) * 1020) / 4 - 127.5);
  }
  // Keep the lattice prefix for plants and rules. Sort all extra
  // vertices by row so a brush stroke uploads only nearby rows.
  const rows = new Uint32Array(n + 1);
  const row = (i: number) => Math.floor(p.getZ(i) + 127.5);
  rows[0] = n * n;
  for (let i = n * n; i < p.count; i++) rows[row(i) + 1]++;
  for (let z = 1; z <= n; z++) rows[z] += rows[z - 1];
  const cursor = rows.slice(),
    to = new Uint32Array(p.count);
  for (let i = 0; i < p.count; i++) to[i] = i < n * n ? i : cursor[row(i)]++;
  function reorder(attr: typeof p) {
    const size = attr.itemSize,
      data = new Float32Array(attr.array.length);
    for (let i = 0; i < p.count; i++)
      for (let c = 0; c < size; c++) data[to[i] * size + c] = attr.array[i * size + c];
    return data;
  }
  const indices = rock.index!.array as Uint32Array;
  for (let i = 0; i < indices.length; i++) indices[i] = to[indices[i]];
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
