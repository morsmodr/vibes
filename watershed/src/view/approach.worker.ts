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
  let wet = false;
  let flight: ReturnType<typeof approach>;
  self.onmessage = ({ data }: MessageEvent<(Surface & { frame: Frame }) | Frame>) => {
    if (!("heights" in data)) {
      if (!flight) return;
      flight.resize(data);
      if (wet) return;
    } else {
      if (!flight) flight = approach(canvas, data.frame, valley, data);
      else if (data.depth) flight.wet(data);
      if (!flight) return;
      wet = !!data.depth;
    }
    if (!wet) {
      try {
        const dry = canvas.transferToImageBitmap();
        self.postMessage(dry, [dry]);
      } catch {
        // If transfer is unavailable the final water draw will reveal it.
      }
      return;
    }
    self.postMessage(true);
  };
};
