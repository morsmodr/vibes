// Shared outskirts plant buffer layout constants (kept separate from outskirts.ts so
// groves.ts does not drag outskirts/downstreamFloor/forest builders into engine-main).
export const planted = 10;
export const outskirtsLimit = { trees: 2600, scrub: 450 };
export type Outskirts = { trees: Float32Array; scrub: Float32Array };
