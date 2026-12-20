import type { Frame, Valley } from "./approach.ts";
import { approach } from "./preview.ts";

type Opening = { canvas: OffscreenCanvas; frame: Frame; valley: Valley };

self.onmessage = ({ data }: MessageEvent<Opening>) => {
  const flight = approach(data.canvas, data.frame, data.valley);
  if (!flight) return self.postMessage(null);
  self.onmessage = ({ data }: MessageEvent<Frame>) => flight.resize(data);
  self.postMessage(flight.started);
};
