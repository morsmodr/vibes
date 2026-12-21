import { buildTiles } from "./terrainDetail.build.ts";

type Job = { position: Float32Array; normal: Float32Array; indices: Uint32Array; n: number; part: number; parts: number };
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  const tiles = await buildTiles(data.position, data.normal, data.indices, data.n, data.part, data.parts);
  self.postMessage(tiles, [tiles.indices.buffer]);
};
