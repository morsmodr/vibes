// Run the same weathered D construction as look.html in the simulation
// worker without pulling in Three.js (~110 kB stripped from workers).
// Return only the buffers the live renderer needs. The lattice vertices
// are the bed for the rules, picking, water and edits.
import { generateTerrain } from "../terrain.ts";
import type { TerrainKernel } from "./terrainKernel.ts";
import { landscapeOf } from "../view/landscape.ts";
import { grade, rawGrid } from "../view/gridData.ts";
import {
  buildReliefRaw,
  dryAreaRaw,
  finishVariantRaw,
  refineRaw,
  type PreEvaluatedGeology,
  type RawSurveyMesh,
  type SmoothFields,
} from "../view/surveyMesh.ts";
import { size as n } from "./domain.ts";

export interface PreparedSurveyBase {
  key: number;
  terrain: Float32Array;
  mask: Float32Array;
  refined: RawSurveyMesh;
}

/**
 * Survey Part 1: grid, relief, dryArea, home pad mask, and mesh refinement.
 * Has zero dependency on fine (1024² terrain), so sim.worker can run it in
 * parallel while FineWorker is still eroding the 1024² heightfield.
 */
export function prepareSurveyBase(
  key: number,
  terrain: Float32Array,
  depth: Float32Array,
  homes: { x: number; y: number }[],
): PreparedSurveyBase {
  const source = rawGrid(n, 1);
  const { position, normal } = source;
  for (let i = 0; i < n * n; i++) {
    const { dx, dz } = grade(terrain, n, 1, i % n, i >> 8);
    const f = 1 / Math.hypot(dx, 1, dz);
    const i3 = i * 3;
    normal[i3] = dx * f;
    normal[i3 + 1] = f;
    normal[i3 + 2] = dz * f;
    position[i3 + 1] = terrain[i];
  }
  const base = buildReliefRaw(source, n, depth, 1, key, landscapeOf(key) === "basin", true);
  const mask = dryAreaRaw(terrain, depth);
  // Keep the seed's original house pads intact. A different list of
  // candidates also changes the bearing of the opening camera.
  for (const { x, y } of homes) {
    for (let z = Math.max(0, y - 7); z <= Math.min(n - 1, y + 7); z++) {
      for (let u = Math.max(0, x - 7); u <= Math.min(n - 1, x + 7); u++) {
        const k = z * n + u;
        mask[k] *= Math.max(0, Math.min(1, (Math.hypot(u - x, z - y) - 3) / 4));
      }
    }
  }
  const refined = refineRaw(base, mask);
  return { key, terrain, mask, refined };
}

/** Survey Part 2: apply 1024² geology, cuts, normals, row reordering, and Morton-style triangle binning. */
export function finishSurvey(
  prepared: PreparedSurveyBase,
  fine?: Float32Array,
  precomputed?: { fields?: SmoothFields; preEvaluated?: PreEvaluatedGeology; kernel?: TerrainKernel },
) {
  const { key, terrain, mask, refined } = prepared;
  const rock = finishVariantRaw(
    key,
    refined,
    terrain,
    mask,
    fine ?? generateTerrain(1024, key),
    true,
    true,
    precomputed,
  );
  const pa = rock.position;
  const uva = rock.uv;
  const count = pa.length / 3;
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
  function reorder(src: Float32Array, size: number) {
    const data = new Float32Array(src.length);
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
  const faces = rock.indices;
  const bins = new Uint32Array(n * n), keys = new Uint16Array(faces.length / 3);
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3, b = faces[i + 1] * 3, c = faces[i + 2] * 3;
    const x = Math.floor((pa[a] + pa[b] + pa[c]) / 3 + 127.5);
    const z = Math.floor((pa[a + 2] + pa[b + 2] + pa[c + 2]) / 3 + 127.5);
    const k = (z >> 2) * (4 * n) + (x >> 2) * 16 + (z & 3) * 4 + (x & 3);
    keys[i / 3] = k;
    bins[k] += 3;
  }
  for (let k = 0, start = 0; k < bins.length; k++) {
    const length = bins[k];
    bins[k] = start;
    start += length;
  }
  // Each 16-cell tile row (tz = 0..15) is a contiguous span of 16*n Morton bins (4*n per 4-row strip).
  const tileRowOffsets = new Uint32Array(17);
  for (let tz = 0; tz < 16; tz++) tileRowOffsets[tz] = bins[tz * 16 * n];
  tileRowOffsets[16] = faces.length;
  const indices = new Uint32Array(faces.length);
  for (let i = 0; i < faces.length; i += 3) {
    const k = keys[i / 3], j = bins[k];
    indices[j] = to[faces[i]];
    indices[j + 1] = to[faces[i + 1]];
    indices[j + 2] = to[faces[i + 2]];
    bins[k] += 3;
  }
  const position = reorder(pa, 3);
  // Precompute exact bounding sphere in sim.worker so main thread skips lazy 448k-vertex scan on warm render.
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i], y = position[i + 1], z = position[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
  let maxR2 = 0;
  for (let i = 0; i < position.length; i += 3) {
    const dx = position[i] - cx, dy = position[i + 1] - cy, dz = position[i + 2] - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
  }
  return {
    rows,
    indices,
    position,
    uv: reorder(uva, 2),
    normal: reorder(rock.normal, 3),
    exposure: reorder(rock.exposure, 1),
    shoulder: reorder(rock.shoulder, 1),
    boundingSphere: [cx, cy, cz, Math.sqrt(maxR2)] as [number, number, number, number],
    tileRowOffsets,
  };
}

export function survey(
  key: number,
  terrain: Float32Array,
  depth: Float32Array,
  homes: { x: number; y: number }[],
  fine?: Float32Array,
) {
  return finishSurvey(prepareSurveyBase(key, terrain, depth, homes), fine);
}
export type Survey = ReturnType<typeof survey>;
