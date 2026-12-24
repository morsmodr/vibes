// Loader and bit-exact (0 ULP) wrapper for terrain.wasm (WASM SIMD128 terrain relief,
// droplet erosion, priority-flood drainage, and tributary incision).
// Automatically falls back to pure JS generateTerrain() if WASM is unavailable.
import { landscapeOf } from "../view/landscape.ts";
import { MAX_HEIGHT } from "../terrain.ts";

const MAX_N = 1024;
const MAX_CELLS = MAX_N * MAX_N;
const MAX_MESH_VERTS = 524_288;
const MAX_CUTS_IDX_CHUNK = 2_097_150;
const MAX_NORM_IDX_CHUNK = 1_048_575;
const DIR_SIZE = 32768;
const MAX_WEIGHTS = 512;
const MAX_ROWS = 64;

export interface TerrainKernel {
  generate(n: number, seed: number): Float32Array;
  lastLandRange(seed?: number): [number, number] | undefined;
  smooth1024(field: Float32Array, r: number): Float32Array | undefined;
  supportedCuts(y: Float32Array, index: Uint32Array, cut: Float32Array): Float32Array | undefined;
  accumulateNormals(
    position: Float32Array,
    indices: Uint32Array,
    before: Float32Array,
    mix: Float32Array,
    out: Float32Array,
  ): boolean;
}

export function createTerrainKernel(module: WebAssembly.Module): TerrainKernel {
  let dirCos!: Float64Array;
  let dirSin!: Float64Array;
  let rowTrig!: Float64Array;
  let softness!: Float64Array;
  const twoPi = Math.PI * 2;
  const instance = new WebAssembly.Instance(module, {
    env: {
      fill_dir(h: number, idx: number) {
        const a = ((h >>> 0) / 4294967296) * twoPi;
        dirCos[idx] = Math.cos(a);
        dirSin[idx] = Math.sin(a);
      },
      sin_row(len: number) {
        for (let x = 0; x < len; x++) rowTrig[x] = Math.sin(rowTrig[x]);
      },
      log1p_batch(len: number) {
        for (let i = 0; i < len; i++) softness[i] = Math.log1p(softness[i]);
      },
    },
  });
  const exports = instance.exports as {
    memory: WebAssembly.Memory;
    state_ptr(): number;
    softness_ptr(): number;
    bedrock_ptr(): number;
    bed078_ptr(): number;
    seen_ptr(): number;
    level_ptr?: () => number;
    minmax128_ptr?: () => number;
    relief_raw(n: number, basin: number, seedMod11: number): void;
    erode_full(n: number, rngSeed: number, radius: number, weightSum: number, rowCount: number): void;
    cuts_begin(n: number): void;
    cuts_edges(n: number, idxLen: number): void;
    cuts_finish(n: number): void;
    normals_begin(n: number): void;
    normals_accum(n: number, idxLen: number): void;
    normals_blend(n: number): void;
    smooth_grid?: (width: number, reach: number) => void;
  };
  const base = exports.state_ptr();
  const buf = exports.memory.buffer;
  let off = base;
  const hView = new Float32Array(buf, off, MAX_CELLS);
  off += MAX_CELLS * 4;
  dirCos = new Float64Array(buf, off, DIR_SIZE);
  off += DIR_SIZE * 8;
  dirSin = new Float64Array(buf, off, DIR_SIZE);
  off += DIR_SIZE * 8;
  const kWeights = new Float64Array(buf, off, MAX_WEIGHTS);
  off += MAX_WEIGHTS * 8;
  const kRows = new Int32Array(buf, off, MAX_ROWS * 3);
  off += MAX_ROWS * 3 * 4;
  const seeds = new Int32Array(buf, off, 16);
  off += 16 * 4;
  const minmax = new Float64Array(buf, off, 2);
  off += 2 * 8;
  rowTrig = new Float64Array(buf, off, MAX_N);
  off += MAX_N * 8;
  softness = new Float64Array(buf, off, MAX_CELLS);

  // Views aliasing TerrainState scratch fields for 0-ULP survey mesh acceleration.
  const softOff = exports.softness_ptr();
  const bedrockOff = exports.bedrock_ptr();
  const bed078Off = exports.bed078_ptr();
  const seenOff = exports.seen_ptr();
  const cutsYView = new Float32Array(buf, base, MAX_MESH_VERTS);
  const cutsCutView = new Float32Array(buf, base + MAX_MESH_VERTS * 4, MAX_MESH_VERTS);
  const cutsTotalView = new Float32Array(buf, softOff + MAX_MESH_VERTS * 8, MAX_MESH_VERTS);
  const cutsFloorView = new Float32Array(buf, softOff + MAX_MESH_VERTS * 12, MAX_MESH_VERTS);
  const cutsCountView = new Uint8Array(buf, seenOff, MAX_MESH_VERTS);
  const cutsIdxView = new Uint32Array(buf, bed078Off, MAX_CUTS_IDX_CHUNK);

  const normPosView = new Float32Array(buf, softOff, MAX_MESH_VERTS * 3);
  const normOutView = new Float32Array(buf, bed078Off, MAX_MESH_VERTS * 3);
  const normIdxView = new Uint32Array(buf, bedrockOff, MAX_NORM_IDX_CHUNK);
  const normMixView = new Float32Array(buf, base, MAX_MESH_VERTS);
  const levelView = exports.level_ptr ? new Float32Array(buf, exports.level_ptr(), MAX_CELLS) : undefined;
  const minmax128View = exports.minmax128_ptr ? new Float64Array(buf, exports.minmax128_ptr(), 2) : undefined;
  let capturedLandRange: [number, number] | undefined;
  let capturedSeed: number | undefined;

  return {
    lastLandRange(seed?: number): [number, number] | undefined {
      if (!capturedLandRange) return undefined;
      if (seed !== undefined && capturedSeed !== seed) return undefined;
      return [capturedLandRange[0], capturedLandRange[1]];
    },

    smooth1024(field: Float32Array, r: number): Float32Array | undefined {
      if (!exports.smooth_grid || !levelView || field.length !== MAX_CELLS) return undefined;
      const reach = r * 4;
      if (!Number.isInteger(reach) || reach <= 0 || reach >= MAX_N) return undefined;
      hView.set(field);
      exports.smooth_grid(MAX_N, reach);
      return levelView.slice(0, MAX_CELLS);
    },

    generate(n: number, seed: number): Float32Array {
      if (n > MAX_N) throw new RangeError(`Terrain size ${n} exceeds WASM limit ${MAX_N}`);
      const basin = landscapeOf(seed) === "basin";
      for (let i = 0; i < 3; i++) seeds[i] = seed + i * 101;
      for (let i = 0; i < 3; i++) seeds[3 + i] = seed + 7 + i * 101;
      for (let i = 0; i < 5; i++) seeds[6 + i] = seed + 13 + i * 211;
      for (let i = 0; i < 5; i++) seeds[11 + i] = seed + 29 + i * 101;

      exports.relief_raw(n, basin ? 1 : 0, seed % 11);
      if (n === 256 && minmax128View && Number.isFinite(minmax128View[0]) && Number.isFinite(minmax128View[1])) {
        capturedLandRange = [minmax128View[0], minmax128View[1]];
        capturedSeed = seed;
      } else if (capturedSeed !== seed) {
        capturedLandRange = undefined;
        capturedSeed = undefined;
      }

      const min = minmax[0];
      const span = minmax[1] - min;
      const offset = basin ? 2 : 0;
      const m = n * n;
      // Fused power-curve scaling + exact droplet softness precompute (eliminates all
      // WASM->JS Math.cos boundary crossings from the 21,000-droplet inner loop).
      for (let i = 0; i < m; i++) {
        const t = Math.max(0, (hView[i] - min) / span);
        const hv = Math.fround(Math.pow(t, 1.4) * MAX_HEIGHT + offset);
        hView[i] = hv;
        softness[i] = 0.7 + 0.3 * Math.cos(hv * 1.9);
      }

      // Compute exact circular erosion kernel weights & contiguous horizontal rows in JS
      // so Math.hypot rounding matches src/terrain.ts bit-for-bit.
      const scale = n / 256;
      const radius = Math.max(1.6, 1.9 * scale);
      let weightSum = 0;
      let wOff = 0;
      let rowCount = 0;
      const rLo = -Math.floor(radius);
      for (let y = rLo; y <= radius; y++) {
        let rowStart = 0;
        let rowLen = 0;
        for (let x = rLo; x <= radius; x++) {
          const w = Math.max(0, 1 - Math.hypot(x, y) / radius);
          if (w) {
            if (rowLen === 0) rowStart = x;
            kWeights[wOff++] = w;
            weightSum += w;
            rowLen++;
          }
        }
        if (rowLen > 0) {
          kRows[rowCount * 3] = y;
          kRows[rowCount * 3 + 1] = rowStart;
          kRows[rowCount * 3 + 2] = rowLen;
          rowCount++;
        }
      }

      const rngSeed = (seed * 65537 + 17) >>> 0 || 1;
      exports.erode_full(n, rngSeed, radius, weightSum, rowCount);
      return hView.slice(0, m);
    },

    supportedCuts(y: Float32Array, index: Uint32Array, cut: Float32Array): Float32Array | undefined {
      const n = y.length;
      if (n > MAX_MESH_VERTS || cut.length !== n || index.length % 3 !== 0) return undefined;
      cutsYView.set(y);
      cutsCutView.set(cut);
      exports.cuts_begin(n);
      for (let offIdx = 0; offIdx < index.length; offIdx += MAX_CUTS_IDX_CHUNK) {
        const len = Math.min(MAX_CUTS_IDX_CHUNK, index.length - offIdx);
        cutsIdxView.set(index.subarray(offIdx, offIdx + len));
        exports.cuts_edges(n, len);
      }
      // Exact V8 Math.tanh pass directly over WASM linear memory (0 copies, 0 ULP).
      for (let i = 0; i < n; i++) {
        const ci = cutsCutView[i];
        const cnt = cutsCountView[i];
        if (ci && cnt) {
          const depth = (1 - 0.62) * ci + 0.62 * (cutsTotalView[i] / cnt);
          cutsFloorView[i] -= 3 * Math.tanh(depth / 3);
        }
      }
      exports.cuts_finish(n);
      return cutsFloorView.slice(0, n);
    },

    accumulateNormals(
      position: Float32Array,
      indices: Uint32Array,
      before: Float32Array,
      mix: Float32Array,
      out: Float32Array,
    ): boolean {
      const n = mix.length;
      if (n > MAX_MESH_VERTS || position.length !== n * 3 || before.length !== n * 3 || out.length !== n * 3 || indices.length % 3 !== 0) {
        return false;
      }
      normPosView.set(position);
      exports.normals_begin(n);
      for (let offIdx = 0; offIdx < indices.length; offIdx += MAX_NORM_IDX_CHUNK) {
        const len = Math.min(MAX_NORM_IDX_CHUNK, indices.length - offIdx);
        normIdxView.set(indices.subarray(offIdx, offIdx + len));
        exports.normals_accum(n, len);
      }
      normPosView.set(before);
      normMixView.set(mix);
      exports.normals_blend(n);
      out.set(normOutView.subarray(0, n * 3));
      return true;
    },
  };
}

export async function loadTerrainModule(): Promise<WebAssembly.Module | undefined> {
  try {
    const url = new URL("./terrain.wasm", import.meta.url);
    const bytes = await fetch(url).then((r) => r.arrayBuffer());
    return await WebAssembly.compile(bytes);
  } catch (error) {
    console.warn("Using JavaScript terrain generator", error);
    return undefined;
  }
}
