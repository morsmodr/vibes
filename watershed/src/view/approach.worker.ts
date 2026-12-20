import { Vector3 } from "three/src/math/Vector3.js";
import { valleyFocus } from "../terrain.ts";
import { riverCell } from "./framing.ts";
import { fitHomes } from "./landing.ts";
import { course, type eyeAt } from "./approach.ts";
import { vapor, linked } from "./vapor.ts";
import { clouds } from "./cloudbank.ts";
import type { Frame, Surface, Valley } from "./approach.ts";
import { approach, prepareApproach } from "./preview.ts";

type Opening = { canvas: OffscreenCanvas; frame: Frame; valley: Valley };

function survey({ heights, homes, frame }: Surface & { frame: Frame }, depth: Float32Array, focus: { x: number; y: number }) {
  const n = Math.sqrt(heights.length), cell = 256 / n, half = (n - 1) / 2;
  const index = (x: number) => Math.max(0, Math.min(n - 1, Math.round(x / cell + half)));
  const ground = (x: number, z: number) => heights[index(z) * n + index(x)];
  const at = riverCell(n, focus.x, depth);
  const x = at >= 0 ? at % n : focus.x, y = at >= 0 ? Math.floor(at / n) : focus.y;
  const river = new Vector3((x - half) * cell, 29, (y - half) * cell);
  const roofs = (homes ?? []).map(h => new Vector3((h.x - half) * cell,
    heights[h.y * n + h.x] + 1.8, (h.y - half) * cell));
  const { eye, target } = fitHomes(river, roofs, ground, frame.cssWidth, frame.cssHeight,
    1 / Math.tan(27 * Math.PI / 180), -frame.inset);
  return course(eye, target);
}

self.onmessage = async ({ data: { canvas, frame, valley } }: MessageEvent<Opening>) => {
  // Surface and resize messages may arrive during either async link.
  // Keep their order, even when both grids arrive before the first draw.
  const pending: MessageEvent[] = [];
  self.onmessage = e => { pending.push(e); };
  let banks: ImageBitmap[] | undefined;
  try {
    banks = await vapor(canvas, frame, valley);
  } catch {
    // Some browsers cannot transfer bitmaps from a connected canvas.
  }
  if (banks) self.postMessage(banks, banks);
  else {
    const field = clouds(valley);
    self.postMessage(field, [field.data.buffer]);
  }
  // Split the cloud draws and survey link into separate batches.
  canvas.getContext("webgl2")?.flush();
  await new Promise(resolve => setTimeout(resolve, 0));
  const prepared = prepareApproach(canvas);
  if (!prepared) { self.onmessage = null; return; }
  await linked(prepared.gl, prepared.program, prepared.gl.getExtension("KHR_parallel_shader_compile"));
  let wet: (Surface & { depth: Float32Array }) | undefined;
  let focus: { x: number; y: number } | undefined;
  let previous = 0;
  let following = false;
  function travel(now: number) {
    if (following) return;
    if (now - previous >= 30) {
      previous = now;
      flight?.draw();
    }
    requestAnimationFrame(travel);
  }
  let flight: ReturnType<typeof approach>;
  const receive = ({ data }: MessageEvent<(Surface & { frame: Frame }) | Frame | { eye: ReturnType<typeof eyeAt> }>) => {
    if ("eye" in data) {
      following = true;
      if (wet) flight?.draw(data.eye);
      return;
    }
    if (!("heights" in data)) {
      if (!flight) return;
      if (wet && focus) {
        const resized = { ...wet, frame: data };
        flight.resize(data, survey(resized, wet.depth, focus));
        return;
      }
      flight.resize(data);
    } else {
      if (!flight) flight = approach(canvas, data.frame, valley, data, prepared);
      if (!flight) return;
      if (data.depth) {
        focus ??= valleyFocus(data.heights, Math.sqrt(data.heights.length));
        flight.wet(data, survey(data, data.depth, focus));
        wet = { ...data, depth: data.depth };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(travel);
      }
    }
    if (!wet) {
      try {
        const dry = canvas.transferToImageBitmap();
        self.postMessage(dry, [dry]);
      } catch {
        // If transfer is unavailable the final water draw will reveal it.
      }
      if ("heights" in data && !focus) {
        focus = valleyFocus(data.heights, Math.sqrt(data.heights.length));
        self.postMessage({ focus });
      }
      return;
    }
    self.postMessage(true);
  };
  self.onmessage = receive;
  for (const event of pending) receive(event);
  pending.length = 0;
};
