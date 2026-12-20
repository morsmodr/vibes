import { clouds } from "./cloudbank.ts";
import type { Frame, Valley } from "./approach.ts";
import { approach } from "./preview.ts";

type Opening = { canvas: OffscreenCanvas; frame: Frame; valley: Valley };

self.onmessage = ({ data }: MessageEvent<Opening>) => {
  const field = clouds(data.valley);
  self.postMessage(field, [field.data.buffer]);
  const flight = approach(data.canvas, data.frame, data.valley);
  if (!flight) return self.postMessage(false);
  self.onmessage = ({ data }: MessageEvent<Frame>) => flight.resize(data);
  self.postMessage(true);
};
