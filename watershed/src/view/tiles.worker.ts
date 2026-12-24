import { bake } from "./bake.ts";

self.onmessage = ({ data }: MessageEvent<{ cedar?: boolean }>) => {
  const tiles = bake(data?.cedar !== false);
  const xfer: Transferable[] = [tiles.cloud.buffer, tiles.rock.buffer, tiles.house.buffer];
  if (tiles.cedar.byteLength) xfer.push(tiles.cedar.buffer);
  self.postMessage(tiles, xfer);
};
