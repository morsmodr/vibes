import { rimByBed, riversByBed } from "./approach.ts";
import type { FromWorker, ToWorker } from "../sim.worker.ts";
import { basin, key, loadValleyMatch, study } from "./place.ts";
import { film } from "./quality.ts";

// WebGL2 in balanced gameplay skips the soil PBR color/RHA pair in ground.ts, while
// outcrop.ts only reads cliff rock maps. Skip downloading ~450-490 kB of unused JPEGs.
const search = typeof location !== "undefined" ? new URLSearchParams(location.search) : null;
export const needSoilPbr =
  study ||
  (typeof navigator !== "undefined" && "gpu" in navigator && !search?.has("cpu"));

// Live gameplay without ?still / reduced-motion uses 2-tier progressive 256² WebP -> 1024²
// full-res streaming; ?still / reduced-motion / study / film / checks load full-res directly.
export const noClouds =
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ||
  !!search?.has("still");

export const progressiveSurfaces =
  !study &&
  !film &&
  !noClouds &&
  typeof location !== "undefined" &&
  !/\/checks\//.test(location.pathname);

// The entry point and the renderer must request precisely the same assets.
export const surfaces = [
  basin ? new URL("./surfaces/cliff_side.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04.jpg", import.meta.url),
  basin ? new URL("./surfaces/aerial_ground_rock.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock.jpg", import.meta.url),
];

export const surfaceLods = [
  basin ? new URL("./surfaces/lod/cliff_side.webp", import.meta.url) : new URL("./surfaces/lod/marble_cliff_04.webp", import.meta.url),
  basin ? new URL("./surfaces/lod/aerial_ground_rock.webp", import.meta.url) : new URL("./surfaces/lod/aerial_grass_rock.webp", import.meta.url),
];

// Physical surface PBR color + RHA maps loaded by topsoil.ts; preloaded alongside strata maps
// so main.ts never stalls behind a second serial network waterfall.
export const physicalSurfaces = [
  basin ? new URL("./surfaces/cliff_side_color.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04_color.jpg", import.meta.url),
  basin ? new URL("./surfaces/cliff_side_rha.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04_rha.jpg", import.meta.url),
  ...(needSoilPbr
    ? [
        basin ? new URL("./surfaces/aerial_ground_rock_color.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock_color.jpg", import.meta.url),
        basin ? new URL("./surfaces/aerial_ground_rock_rha.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock_rha.jpg", import.meta.url),
      ]
    : []),
];

export const physicalSurfaceLods = [
  basin ? new URL("./surfaces/lod/cliff_side_color.webp", import.meta.url) : new URL("./surfaces/lod/marble_cliff_04_color.webp", import.meta.url),
  basin ? new URL("./surfaces/lod/cliff_side_rha.webp", import.meta.url) : new URL("./surfaces/lod/marble_cliff_04_rha.webp", import.meta.url),
  ...(needSoilPbr
    ? [
        basin ? new URL("./surfaces/lod/aerial_ground_rock_color.webp", import.meta.url) : new URL("./surfaces/lod/aerial_grass_rock_color.webp", import.meta.url),
        basin ? new URL("./surfaces/lod/aerial_ground_rock_rha.webp", import.meta.url) : new URL("./surfaces/lod/aerial_grass_rock_rha.webp", import.meta.url),
      ]
    : []),
];

// Gate full-res 1024² fetches behind watershed-live so the tiny 62-82 KB 256² LODs,
// workers, and JS chunks never starve behind 1.8 MB of JPEGs on mobile cellular links.
let openFullSurfaces!: () => void;
let fullSurfacesAreReleased = !progressiveSurfaces;
export const fullSurfacesGate: Promise<void> = progressiveSurfaces
  ? new Promise<void>((resolve) => {
      openFullSurfaces = resolve;
    })
  : Promise.resolve();
export function fullSurfacesReleased(): boolean {
  return fullSurfacesAreReleased;
}
export function releaseFullSurfaces(): void {
  fullSurfacesAreReleased = true;
  openFullSurfaces?.();
}

// Single-flight fetch map shared by arrival.ts and strata.ts / topsoil.ts
// so Fast 4G / mobile cellular never downloads the same surface textures twice.
const surfaceBlobs = new Map<string, Promise<Blob>>();
const startedSurfaces = new Set<string>();
export function prefetchSurface(href: string, priority: "auto" | "low" = "low"): void {
  if (typeof createImageBitmap !== "function" || startedSurfaces.has(href)) return;
  void fetchSurfaceBlob(href, priority).catch(() => {});
}
export function fetchSurfaceBlob(href: string, priority: "auto" | "low" = "low"): Promise<Blob> {
  let pending = surfaceBlobs.get(href);
  if (!pending) {
    startedSurfaces.add(href);
    pending = fetch(href, { priority } as RequestInit).then((res) => {
      if (!res.ok) throw new Error(String(res.status));
      return res.blob();
    });
    surfaceBlobs.set(href, pending);
  }
  return pending;
}
export function releaseSurfaceBlob(href: string): void {
  surfaceBlobs.delete(href);
}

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
      if (data.rivers) riversByBed.set(data.terrain, { outlets: data.outlets, outer: data.outer, rivers: data.rivers });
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
  // Launch WASM kernel compilation from index.html's <link rel="preload"> memory cache
  // on the main thread so sim.worker never re-fetches pipes.wasm or terrain.wasm over Slow 4G.
  const canPrecompile = typeof WebAssembly !== "undefined" && typeof fetch === "function";
  worker.postMessage({ type: "init", key, precompiledWasm: canPrecompile } satisfies ToWorker);
  if (canPrecompile) {
    const compileAndSend = (which: "pipes" | "terrain", url: URL) => {
      void (async (): Promise<WebAssembly.Module | undefined> => {
        try {
          const res = await fetch(url);
          if (!res.ok) return undefined;
          if (typeof WebAssembly.compileStreaming === "function") {
            try {
              const mod = await WebAssembly.compileStreaming(res.clone());
              void res.body?.cancel().catch(() => {});
              return mod;
            } catch {
              /* fallback to arrayBuffer when MIME header is not application/wasm */
            }
          }
          return await WebAssembly.compile(await res.arrayBuffer());
        } catch {
          return undefined;
        }
      })().then((mod) => {
        try {
          worker.postMessage({ type: "wasm", which, mod } satisfies ToWorker);
        } catch {
          // Fallback if a browser refuses structured-cloning WebAssembly.Module.
          worker.postMessage({ type: "wasm", which } satisfies ToWorker);
        }
      });
    };
    // Post pipes.wasm and terrain.wasm independently so cached repeat visits never
    // wait on the 40 KB terrain.wasm before compiling pipes.wasm!
    compileAndSend("pipes", new URL("../reach/pipes.wasm", import.meta.url));
    compileAndSend("terrain", new URL("../reach/terrain.wasm", import.meta.url));
  }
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
      // preview canvas keeps animating at 60 fps, coalescing the trivial 0.001 ms
      // "ground" assignment with the immediately following "terrain" message.
      const nextTick = (fn: () => void) => (typeof document !== "undefined" && document.hidden ? setTimeout(fn, 0) : requestAnimationFrame(fn));
      let terrainDelivered = false;
      const drain = () => {
        // Fast-deliver early "survey" messages first so "ground" + "terrain" still coalesce cleanly.
        for (let i = 0; i < pending.length; ) {
          if (pending[i].type === "survey") receive(pending.splice(i, 1)[0]);
          else i++;
        }
        const message = pending.shift();
        if (message) {
          receive(message);
          if (message.type === "terrain") terrainDelivered = true;
          if (message.type === "ground" && pending[0]?.type === "terrain") {
            receive(pending.shift()!);
            terrainDelivered = true;
          }
          // Deliver off-thread tiles without waiting behind water/game rAF pacing once terrain has landed.
          if (terrainDelivered) {
            for (let i = 0; i < pending.length; ) {
              if (pending[i].type === "tiles") receive(pending.splice(i, 1)[0]);
              else i++;
            }
          }
        }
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
