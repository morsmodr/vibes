// Persistent helper worker for sim.worker.ts:
// 1. Generates 1024² fine relief using bit-exact terrain.wasm SIMD (or JS fallback).
// 2. Immediately computes mass = smooth(3) and region = smooth(7) in parallel with sim.worker.
// 3. Evaluates the second half [start, end) of finishVariantRaw's geology + incision loop.
// 4. On Basin valleys, computes surveyRim concurrently with Catchment.warm().
import { generateTerrain, withTerrainKernel } from "../terrain.ts";
import { createTerrainKernel } from "../reach/terrainKernel.ts";
import { surveyRim, type RimSignals } from "./basinRim.ts";
import { rangeNoise } from "./horizon.ts";
import { evalGeologySlice, smooth1024, type GeologySliceResult } from "./surveyMesh.ts";

export type FineWorkerRequest =
  | { type: "start"; seed: number; wasm?: WebAssembly.Module }
  | {
      type: "geology";
      key: number;
      start: number;
      end: number;
      local: Float32Array;
      position: Float32Array;
      uv: Float32Array;
      exposure: Float32Array;
      shoulder: Float32Array;
      mask: Float32Array;
    }
  | { type: "rim"; terrain: Float32Array; n: number; key: number };

export type FineWorkerResponse =
  | { type: "fine"; fine: Float32Array }
  | { type: "smooth2"; mass: Float32Array; region: Float32Array }
  | { type: "geologyDone"; result: GeologySliceResult }
  | { type: "rimDone"; rim: RimSignals };

let cachedFine: Float32Array | undefined;
let cachedMass: Float32Array | undefined;
let cachedRegion: Float32Array | undefined;

self.onmessage = ({ data }: MessageEvent<FineWorkerRequest>) => {
  if (data.type === "start") {
    const kernel = data.wasm ? createTerrainKernel(data.wasm) : undefined;
    const fine = withTerrainKernel(kernel, () => generateTerrain(1024, data.seed));
    cachedFine = fine;
    const fineCopy = fine.slice();
    self.postMessage({ type: "fine", fine: fineCopy } satisfies FineWorkerResponse, [fineCopy.buffer]);
    // Immediately smooth mass (r=3) and region (r=7) via 0-ULP WASM SIMD while sim.worker finishes warmYear/smooth(1).
    const mass = kernel?.smooth1024(fine, 3) ?? smooth1024(fine, 3);
    const region = kernel?.smooth1024(fine, 7) ?? smooth1024(fine, 7);
    cachedMass = mass;
    cachedRegion = region;
    const massCopy = mass.slice();
    const regionCopy = region.slice();
    self.postMessage(
      { type: "smooth2", mass: massCopy, region: regionCopy } satisfies FineWorkerResponse,
      [massCopy.buffer, regionCopy.buffer],
    );
  } else if (data.type === "geology") {
    if (!cachedFine || !cachedMass || !cachedRegion) {
      throw new Error("FineWorker geology requested before fine terrain buffers were initialized");
    }
    const result = evalGeologySlice(
      data.key,
      data.start,
      data.end,
      data.position,
      data.uv,
      data.exposure,
      data.shoulder,
      data.mask,
      cachedFine,
      { local: data.local, mass: cachedMass, region: cachedRegion },
      true,
    );
    // Free 1024² smooth buffers once geology finishes so peak worker RAM drops before rim.
    cachedFine = cachedMass = cachedRegion = undefined;
    const transfers: Transferable[] = [
      result.posX.buffer,
      result.posY.buffer,
      result.posZ.buffer,
      result.mix.buffer,
    ];
    if (result.cut) transfers.push(result.cut.buffer);
    self.postMessage({ type: "geologyDone", result } satisfies FineWorkerResponse, transfers);
  } else if (data.type === "rim") {
    const rim = surveyRim(data.terrain, data.n, 1, rangeNoise(data.key));
    self.postMessage(
      { type: "rimDone", rim } satisfies FineWorkerResponse,
      [rim[0].buffer, rim[1].buffer, rim[2].buffer],
    );
  }
};
