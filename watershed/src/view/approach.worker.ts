import { vapor } from "./vapor.ts";
import { clouds } from "./cloudbank.ts";
import type { Frame, Surface, Valley } from "./approach.ts";
import { approach } from "./preview.ts";

type Opening = { canvas: OffscreenCanvas; frame: Frame; valley: Valley };

self.onmessage = ({ data: { canvas, frame, valley } }: MessageEvent<Opening>) => {
  let banks: ImageBitmap[] | undefined;
  try {
    banks = vapor(canvas, frame, valley);
  } catch {
    // Some browsers cannot transfer bitmaps from a connected canvas.
  }
  if (banks) self.postMessage(banks, banks);
  else {
    const field = clouds(valley);
    self.postMessage(field, [field.data.buffer]);
  }
  self.onmessage = ({ data }: MessageEvent<Surface & { frame: Frame }>) => {
    const flight = approach(canvas, data.frame, valley, data);
    if (!flight) return self.postMessage(false);
    self.onmessage = ({ data }: MessageEvent<Frame>) => flight.resize(data);
    self.postMessage(true);
  };
};
