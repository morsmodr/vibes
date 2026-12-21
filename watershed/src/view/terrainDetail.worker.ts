import { buildTiles } from "./terrainDetail.build.ts";

self.onmessage = async ({ data }: MessageEvent<{ position: Float32Array; normal: Float32Array; indices: Uint32Array; n: number }>) => {
  const tiles = await buildTiles(data.position, data.normal, data.indices, data.n);
  self.postMessage(tiles, [tiles.indices.buffer]);
};
