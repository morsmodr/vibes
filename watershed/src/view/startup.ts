import type { FromWorker, ToWorker } from "../sim.worker.ts";
import { key } from "./place.ts";

type Preview = (heights: Float32Array, depth: Float32Array) => void;

// Prepare spring while Three downloads. Planning is paused, so only the
// initial terrain, water buffer and year can arrive before the UI.
function start() {
  const worker = new Worker(new URL("../sim.worker.ts", import.meta.url), { type: "module" });
  const pending: FromWorker[] = [];
  let deliver = (message: FromWorker) => { pending.push(message); };
  let surface: Preview | undefined;
  let heights: Float32Array | undefined;
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    // The preview takes a copy before the UI transfers this buffer back.
    if (surface && data.type === "terrain") heights = data.terrain;
    if (surface && heights && data.type === "water") {
      try {
        surface(heights, new Float32Array(data.buffer, 0, heights.length));
      } catch (error) {
        console.warn("Relief preview unavailable", error);
      }
      surface = undefined;
      heights = undefined;
    }
    deliver(data);
  };
  worker.postMessage({ type: "init", seed: key } satisfies ToWorker);
  return {
    worker,
    onSurface(show: Preview) { surface = show; },
    listen(receive: typeof deliver) {
      if (!pending.length) {
        deliver = receive;
        return;
      }
      // A slow download can leave the entire valley waiting. Let the UI
      // finish its own startup task before it builds the terrain meshes.
      setTimeout(() => {
        deliver = receive;
        for (const message of pending) receive(message);
        pending.length = 0;
      }, 0);
    },
  };
}

let running: ReturnType<typeof start> | undefined;
export function simulation() {
  return running ??= start();
}
