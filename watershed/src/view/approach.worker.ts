import { vapor, linked } from "./vapor.ts";
import type { eyeAt, Frame, Surface, Valley } from "./approach.ts";

type Opening = { canvas: OffscreenCanvas; frame: Frame; valley: Valley; gpu: boolean };

self.onmessage = async ({ data: { canvas, frame, valley, gpu } }: MessageEvent<Opening>) => {
  // Surface and resize messages may arrive during either async link.
  // Keep their order, even when both grids arrive before the first draw.
  const pending: MessageEvent[] = [];
  self.onmessage = e => { pending.push(e); };
  let banks: ImageBitmap[] | undefined;
  try {
    banks = await vapor(canvas, frame, valley, gpu);
  } catch {
    // Some browsers cannot transfer bitmaps from a connected canvas.
  }
  if (banks) self.postMessage(banks, banks);
  else {
    const { clouds } = await import("./cloudbank.ts");
    const field = clouds(valley);
    self.postMessage(field, [field.data.buffer]);
  }
  // Split the cloud draws and survey link into separate batches, and load the heavier
  // 3D approach relief module (~20 KB gz) lazily AFTER clouds are already visible on screen.
  canvas.getContext("webgl2", { antialias: false, alpha: true })?.flush();
  const previewP = Promise.all([import("./preview.ts"), import("../drainage.ts")]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const [{ approach, prepareApproach, survey }, { valleyFocus }] = await previewP;
  const prepared = prepareApproach(canvas);
  if (!prepared) { self.onmessage = null; return; }
  await linked(prepared.gl, prepared.program, prepared.gl.getExtension("KHR_parallel_shader_compile"));
  let wet: (Surface & { depth: Float32Array }) | undefined;
  let focus: { x: number; y: number } | undefined;
  let maps: { cloud: Uint8Array; rock: Uint8Array } | undefined;
  let following = false;
  function travel() {
    if (following) return;
    flight?.draw();
    requestAnimationFrame(travel);
  }
  let flight: ReturnType<typeof approach>;
  const receive = ({ data }: MessageEvent<(Surface & { frame: Frame }) | Frame | { eye: ReturnType<typeof eyeAt> } | { maps: NonNullable<typeof maps> }>) => {
    if ("maps" in data) {
      maps = data.maps;
      flight?.detail(maps);
      return;
    }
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
      }
      return;
    }
    if (!flight) {
      flight = approach(canvas, data.frame, valley, data, prepared);
      if (maps) flight?.detail(maps);
    }
    if (!flight) return;
    if (!data.depth) {
      self.postMessage({ prepared: true });
      focus = valleyFocus(data.heights, Math.sqrt(data.heights.length));
      self.postMessage({ focus });
      return;
    }
    focus ??= valleyFocus(data.heights, Math.sqrt(data.heights.length));
    flight.wet(data, survey(data, data.depth, focus));
    wet = { ...data, depth: data.depth };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(travel);
    self.postMessage(true);
  };
  self.onmessage = receive;
  for (const event of pending) receive(event);
  pending.length = 0;
};
