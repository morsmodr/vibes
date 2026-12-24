import { rimByBed } from "./approach.ts";
import type { FromWorker, ToWorker } from "../sim.worker.ts";
import { basin, key, loadValleyMatch } from "./place.ts";

// The entry point and the renderer must request precisely the same assets.
export const surfaces = [
  basin ? new URL("./surfaces/cliff_side.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04.jpg", import.meta.url),
  basin ? new URL("./surfaces/aerial_ground_rock.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock.jpg", import.meta.url),
];

// Physical surface PBR color + RHA maps loaded by topsoil.ts; preloaded alongside strata maps
// so main.ts never stalls behind a second serial network waterfall.
export const physicalSurfaces = [
  basin ? new URL("./surfaces/cliff_side_color.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04_color.jpg", import.meta.url),
  basin ? new URL("./surfaces/cliff_side_rha.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04_rha.jpg", import.meta.url),
  basin ? new URL("./surfaces/aerial_ground_rock_color.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock_color.jpg", import.meta.url),
  basin ? new URL("./surfaces/aerial_ground_rock_rha.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock_rha.jpg", import.meta.url),
];

type Preview = (heights: Float32Array, depth?: Float32Array, homes?: { x: number; y: number }[]) => void;

// Prepare spring while Three downloads. Planning is paused, so only the
// initial terrain, water buffer and year can arrive before the UI.
function start() {
  const worker = new Worker(new URL("../sim.worker.ts", import.meta.url), { type: "module" });
  const pending: FromWorker[] = [];
  let deliver = (message: FromWorker) => { pending.push(message); };
  let surface: Preview | undefined;
  let warming = true;
  let heights: Float32Array | undefined, depth: Float32Array | undefined;
  worker.onerror = () => deliver({type:"failed"});
  worker.onmessageerror = () => deliver({type:"failed"});
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    // The preview takes a copy before the UI transfers this buffer back.
    if (data.type === "ground") {
      performance.mark("watershed-terrain");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("watershed-terrain"));
      try {
        surface?.(data.heights);
      } catch (error) {
        console.warn("Early relief unavailable", error);
      }
    }
    if (warming && data.type === "water") {
      warming = false;
      performance.mark("watershed-water");
    }
    if (data.type === "terrain") {
      if (data.rim) rimByBed.set(data.terrain, { signals: data.rim, outlets: data.outlets });
      if (surface) heights = data.terrain;
    }
    if (surface && heights && data.type === "water") {
      // The UI returns this buffer immediately. Retain one depth grid
      // until the next message supplies the sites that set our bearing.
      depth = new Float32Array(data.buffer, 0, heights.length).slice();
    }
    if (surface && heights && depth && data.type === "game") {
      try {
        surface(heights, depth, data.game.homes);
      } catch (error) {
        console.warn("Relief preview unavailable", error);
      }
      surface = undefined;
      heights = depth = undefined;
    }
    deliver(data);
  };
  // Launch WASM kernel fetch, IndexedDB lookup, and terrain warmup immediately using
  // the 8-byte seed while the full level definition loads in parallel.
  worker.postMessage({ type: "init", key } satisfies ToWorker);
  void loadValleyMatch()
    .then((match) => {
      if (match) worker.postMessage({ type: "match", match } satisfies ToWorker);
    })
    .catch(() => deliver({ type: "failed" }));
  return {
    worker,
    onSurface(show: Preview) { surface = show; },
    listen(receive: typeof deliver) {
      if (!pending.length) {
        deliver = receive;
        return;
      }
      // Pace queued startup messages across animation frames (1/rAF) so the
      // preview canvas keeps animating at 60 fps instead of freezing on a 4-message burst.
      const nextTick = (fn: () => void) => (typeof document !== "undefined" && document.hidden ? setTimeout(fn, 0) : requestAnimationFrame(fn));
      const drain = () => {
        const message = pending.shift();
        if (message) receive(message);
        if (pending.length) nextTick(drain);
        else deliver = receive;
      };
      nextTick(drain);
    },
  };
}

let running: ReturnType<typeof start> | undefined;
export function simulation() {
  return running ??= start();
}
