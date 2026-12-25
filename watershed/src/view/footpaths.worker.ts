import { footpaths, type Trodden } from "./footpaths.ts";

self.onmessage = ({ data }: MessageEvent<Trodden>) => {
  const wear = footpaths(data);
  self.postMessage(wear, { transfer: [wear.buffer] });
};
