// Zero-Three packed ScenePrep snapshot for sub-0.5 s repeat visits.
// Captures deterministic per-seed instance matrices, colors, grid IDs, habitat AO/moisture,
// tree reflection canopy, and contact footprints so repeat visits skip ~200-250 ms of
// main-thread geometry/texture baking with 0.000 visual difference.

export interface InstancedBatchData {
  matrices: Float32Array<ArrayBuffer>; // count * 16
  colors: Float32Array<ArrayBuffer>;   // count * 3
  ids: Int32Array<ArrayBuffer>;        // count
}

export interface ScenePrepCache {
  // 100% timing-independent deterministic data (always safe to restore):
  talus: InstancedBatchData;
  floodplainDist: Float32Array<ArrayBuffer>; // 256 * 256
  floodplainSurf: Float32Array<ArrayBuffer>; // 256 * 256
  trees: InstancedBatchData;
  scrub: InstancedBatchData;
  canopy: Uint8Array<ArrayBuffer>;           // 256 * 256 * 4
  // Optional studyLand / habitat / populate data (restored when exact clearedSites signature matches):
  habitatHorizonRA?: Uint8Array<ArrayBuffer>; // 256 * 256 * 2 (R = enclosure, A = wind exposure)
  habitatMoisture?: Uint8Array<ArrayBuffer>;  // 256 * 256
  clearedSites?: string;                      // canonical sorted "x,z;..." of cleared startup site groups
  populateBlocks?: InstancedBatchData[];
  populateChips?: InstancedBatchData;
  habitatGB?: Uint8Array<ArrayBuffer>;        // 256 * 256 * 2 (G = rock contact, B = tree canopy)
  footprints?: Uint8Array<ArrayBuffer>;       // 512 * 512
}

function isValidBatch(b: InstancedBatchData | undefined): b is InstancedBatchData {
  if (!b) return false;
  if (!(b.matrices instanceof Float32Array) || !(b.colors instanceof Float32Array) || !(b.ids instanceof Int32Array)) {
    return false;
  }
  const count = b.ids.length;
  return b.matrices.length === count * 16 && b.colors.length === count * 3;
}

export function isValidScenePrepCache(v: ScenePrepCache | null | undefined): v is ScenePrepCache {
  if (!v) return false;
  if (
    !isValidBatch(v.talus) ||
    !(v.floodplainDist instanceof Float32Array) ||
    v.floodplainDist.length !== 256 * 256 ||
    !(v.floodplainSurf instanceof Float32Array) ||
    v.floodplainSurf.length !== 256 * 256 ||
    !isValidBatch(v.trees) ||
    !isValidBatch(v.scrub) ||
    !(v.canopy instanceof Uint8Array) ||
    v.canopy.length !== 256 * 256 * 4
  ) {
    return false;
  }
  if (v.habitatHorizonRA !== undefined && (!(v.habitatHorizonRA instanceof Uint8Array) || v.habitatHorizonRA.length !== 256 * 256 * 2)) {
    return false;
  }
  if (v.habitatMoisture !== undefined && (!(v.habitatMoisture instanceof Uint8Array) || v.habitatMoisture.length !== 256 * 256)) {
    return false;
  }
  if (v.habitatGB !== undefined && (!(v.habitatGB instanceof Uint8Array) || v.habitatGB.length !== 256 * 256 * 2)) {
    return false;
  }
  if (v.footprints !== undefined && (!(v.footprints instanceof Uint8Array) || v.footprints.length !== 512 * 512)) {
    return false;
  }
  if (v.clearedSites !== undefined && typeof v.clearedSites !== "string") {
    return false;
  }
  if (v.populateBlocks !== undefined) {
    if (!Array.isArray(v.populateBlocks) || !v.populateBlocks.every(isValidBatch)) return false;
  }
  if (v.populateChips !== undefined && !isValidBatch(v.populateChips)) return false;
  return true;
}

export function scenePrepTransferables(v: ScenePrepCache): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const add = (a: ArrayBufferView | undefined) => {
    if (a && a.buffer instanceof ArrayBuffer) seen.add(a.buffer);
  };
  const addBatch = (b: InstancedBatchData | undefined) => {
    if (!b) return;
    add(b.matrices);
    add(b.colors);
    add(b.ids);
  };
  addBatch(v.talus);
  add(v.floodplainDist);
  add(v.floodplainSurf);
  addBatch(v.trees);
  addBatch(v.scrub);
  add(v.canopy);
  add(v.habitatHorizonRA);
  add(v.habitatMoisture);
  if (v.populateBlocks) for (const b of v.populateBlocks) addBatch(b);
  addBatch(v.populateChips);
  add(v.habitatGB);
  add(v.footprints);
  return [...seen];
}
