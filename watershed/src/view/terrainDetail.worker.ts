import { buildTiles } from "./terrainDetail.build.ts";

type Mesh = { position: Float32Array; normal: Float32Array; indices: Uint32Array; n: number };
type Share = { part: number; parts: number };
// The first worker receives the mesh and copies it on to the others, so
// the page makes one copy whatever the number of workers.
self.onmessage = ({ data }: MessageEvent<(Mesh & Share & { ports: MessagePort[] }) | (Share & { port: MessagePort })>) => {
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
  self.postMessage(tiles, [tiles.indices.buffer]);
}
