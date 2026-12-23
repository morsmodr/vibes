import { buildSvtTileIndex } from "../engine/svtIndex.ts";
import { writeCache } from "../engine/valleyCache.ts";
import { buildTiles, type Tiles } from "./terrainDetail.build.ts";

type Mesh = { position: Float32Array; normal: Float32Array; indices: Uint32Array; n: number };
type Share = { part: number; parts: number };
type CacheJob = { cacheKey: string; tiles: Tiles };

// The first worker receives the mesh and copies it on to the others, so
// the page makes one copy whatever the number of workers.
self.onmessage = ({ data }: MessageEvent<(Mesh & Share & { ports: MessagePort[] }) | (Share & { port: MessagePort }) | CacheJob>) => {
  if ("cacheKey" in data) {
    void writeCache(data.cacheKey, data.tiles).finally(() => self.close());
    return;
  }
  if ("port" in data) {
    data.port.onmessage = ({ data: mesh }: MessageEvent<Mesh>) => void build({ ...mesh, part: data.part, parts: data.parts });
    return;
  }
  for (const port of data.ports) {
    const copy = { position: data.position.slice(), normal: data.normal.slice(), indices: data.indices.slice(), n: data.n };
    port.postMessage(copy, [copy.position.buffer, copy.normal.buffer, copy.indices.buffer]);
  }
  void build(data);
};

async function build({ position, normal, indices, n, part, parts }: Mesh & Share) {
  const tiles = await buildTiles(position, normal, indices, n, part, parts);
  const transfers: Transferable[] = [tiles.indices.buffer];
  if (part === parts - 1) {
    // Compute the 16x16 SVT per-tile index off the main thread on the final stripe worker.
    const svtIndex = buildSvtTileIndex(position, indices, (n - 1) * 0.5);
    tiles.svtIndex = svtIndex;
    transfers.push(svtIndex.packed.buffer, svtIndex.tileStarts.buffer, svtIndex.tileCounts.buffer);
  }
  self.postMessage(tiles, transfers);
}
