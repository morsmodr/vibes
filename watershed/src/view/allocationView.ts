// ?allocation shows what the GPU chose to draw, read back four times a
// second: the triangles each culled object drew out of all it holds, the
// version each land tile drew, the frame's GPU time and how the tiles were
// built. Reading back costs a little, so it never runs without the flag.
import * as THREE from "three/webgpu";
import type { Allocation } from "./allocate.ts";

// A tile drawing all its triangles is wheat, one drawing few is deep green; hidden tiles stay empty.
const FEW = [59, 95, 88], ALL = [235, 200, 117];
const shade = (share: number) => `rgb(${FEW.map((c, i) => Math.round(c + (ALL[i] - c) * share)).join(" ")})`;
const number = (x: number) => Math.round(x).toLocaleString("en-US");

export function allocationView(renderer: THREE.WebGPURenderer, allocation: Allocation) {
  const panel = document.createElement("aside");
  panel.setAttribute("aria-label", "GPU allocation");
  panel.style.cssText = `position:fixed;right:var(--pad);top:84px;z-index:20;width:236px;padding:12px 14px;
    background:rgb(17 36 33 / .9);color:var(--paper);font:12px/1.45 var(--sign);font-variant-numeric:tabular-nums;pointer-events:none`;
  const summary = document.createElement("div");
  const rows = document.createElement("div");
  rows.style.cssText = "display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:8px 0";
  const map = document.createElement("canvas");
  map.style.cssText = "display:block;width:96px;height:96px;image-rendering:pixelated";
  const built = document.createElement("div");
  built.style.cssText = "opacity:.72";
  panel.append(summary, rows, map, built);
  document.body.append(panel);
  const pen = map.getContext("2d")!;

  async function read() {
    const named = new Map<string, { drawn: number; most: number }>();
    for (const { name, args, slot, per, most } of allocation.counts) {
      const words = new Uint32Array(await renderer.getArrayBufferAsync(args));
      const row = named.get(name) ?? { drawn: 0, most: 0 };
      row.drawn += words[slot] * per;
      row.most += most;
      named.set(name, row);
    }
    let drawn = 0, most = 0;
    rows.replaceChildren();
    for (const [name, row] of named) {
      drawn += row.drawn;
      most += row.most;
      const label = document.createElement("span"), value = document.createElement("span");
      label.textContent = name;
      value.textContent = `${number(row.drawn)} of ${number(row.most)}`;
      value.style.textAlign = "right";
      rows.append(label, value);
    }
    const gpu = renderer.info.render.timestamp;
    summary.textContent = `${number(drawn)} of ${number(most)} triangles${gpu ? ` · GPU ${gpu.toFixed(1)} ms` : ""}`;

    const { side, versions, lengths, shown, ms, workers } = allocation.land;
    if (!side || !versions || !lengths || !shown) return;
    const tiles = new Uint32Array(await renderer.getArrayBufferAsync(shown));
    map.width = map.height = side;
    pen.clearRect(0, 0, side, side);
    for (let t = 0; t < tiles.length; t++) {
      if (tiles[t] >= versions) continue;
      pen.fillStyle = shade(lengths[t * versions + tiles[t]] / Math.max(1, lengths[t * versions]));
      pen.fillRect(t % side, Math.floor(t / side), 1, 1);
    }
    built.textContent = `Land tiles by share of triangles drawn, built in ${(ms! / 1000).toFixed(1)} s on ${workers} workers`;
  }

  const timer = setInterval(() => void read().catch(() => {}), 250);
  return () => {
    clearInterval(timer);
    panel.remove();
  };
}
