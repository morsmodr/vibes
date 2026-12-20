import { carveRivers, relief } from "../terrain.ts";
import { basin, key } from "./place.ts";

// No renderer, worker or game state on the first paint. Light a coarse
// version of this very catchment from the north, then refine it once.
function reliefMap(canvas: HTMLCanvasElement, n: number) {
  const heights = relief(n, key);
  // A provisional river tracing refines the first wash of light. Reuse
  // the same priority flood on the preview grid without advancing a sim.
  const cut = n > 100 ? heights.slice() : null;
  if (cut) carveRivers(cut, n, key);
  const water = [74, 156, 162];
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext("2d")!;
  const pixels = ctx.createImageData(n, n);
  const low = basin ? [222, 169, 97] : [141, 166, 101];
  const high = basin ? [143, 66, 32] : [58, 90, 88];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, h = heights[i];
    const dx = heights[i + (x < n - 1 ? 1 : 0)] - heights[i - (x ? 1 : 0)];
    const dz = heights[i + (y < n - 1 ? n : 0)] - heights[i - (y ? n : 0)];
    const light = Math.tanh((dz - dx * 0.42) * n / 390);
    const stone = Math.min(1, Math.max(0, (h - 3) / 24));
    const ice = Math.min(1, Math.max(0, (h - 30) / 19));
    const channel = cut ? Math.min(1, Math.max(0, (h - cut[i] - 0.45) * 1.4)) : 0;
    for (let c = 0; c < 3; c++) {
      const colour = low[c] + stone * (high[c] - low[c]);
      const rock = colour + light * (98 - c * 19) + ice * (basin ? 56 : 138);
      pixels.data[i * 4 + c] = rock + (water[c] - rock) * channel;
    }
    pixels.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
}

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const skip = new URLSearchParams(location.search).has("still") || reduce.matches;
let layer: HTMLDivElement | undefined;
let dismissed = skip;

export function firstPaint() {
  if (dismissed) return;
  if (layer) return;
  const map = document.createElement("canvas");
  const veil = document.createElement("div");
  layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:fixed;inset:0;z-index:20;overflow:hidden;pointer-events:none;background:#dce7e9";
  map.style.cssText = "position:absolute;top:50%;left:50%;width:105vmax;height:105vmax;transform:translate(-50%,-50%);mask-image:radial-gradient(ellipse,#000 47%,transparent 71%)";
  veil.style.cssText = `position:absolute;inset:-18%;background:
    radial-gradient(ellipse at 64% 25%,#fff1bdad,transparent 32%),
    radial-gradient(ellipse at 51% 50%,#cee1ed24 8%,#e3ecef66 36%,#dae7ecf5 60%),
    radial-gradient(ellipse at 15% 42%,#f2f6f8,transparent 29%),
    radial-gradient(ellipse at 87% 68%,#dce9ef,transparent 32%)`;
  reliefMap(map, 84);
  layer.append(map, veil);
  document.body.append(layer);
  performance.mark("watershed-relief");
  layer.animate([{ transform: "scale(1)" }, { transform: "scale(1.18)" }], { duration: 5500, fill: "forwards" });
  veil.animate([{ transform: "translateX(-4%)" }, { transform: "translateX(5%)" }], { duration: 6000, fill: "forwards" });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (layer) reliefMap(map, 184);
  }));
}

export function descent(land: (progress: number) => void) {
  let start: number | undefined;
  let landed = false;
  function finish() {
    if (landed) return;
    landed = true;
    dismissed = true;
    layer?.remove();
    layer = undefined;
    removeEventListener("pointerdown", finish, true);
    removeEventListener("wheel", finish, true);
    removeEventListener("keydown", finish, true);
    land(1);
    performance.mark("watershed-landed");
    document.documentElement.dataset.landed = "true";
    window.dispatchEvent(new Event("watershed-landed"));
  }
  return () => {
    if (dismissed) return finish();
    if (start === undefined) {
      start = performance.now();
      performance.mark("watershed-flight");
      addEventListener("pointerdown", finish, true);
      addEventListener("wheel", finish, true);
      addEventListener("keydown", finish, true);
    }
    const t = Math.min(1, (performance.now() - start) / 2750);
    if (t === 1 || reduce.matches) return finish();
    if (layer) {
      layer.style.opacity = String(Math.max(0, 1 - t * 3.7));
      if (t >= 0.28) {
        layer.remove();
        layer = undefined;
      }
    }
    land(t * t * (3 - 2 * t));
  };
}
