// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import { physicalSurfaces, prefetchSurface, simulation, surfaces } from "./startup.ts";
import { tiles } from "./tiles.ts";

// Start preview clouds and simulation worker BEFORE queueing main.ts, JPEGs, or fonts
// so workers claim HTTP/1.1 sockets immediately on Fast 4G / slow networks.
firstPaint();
if (study) {
  void tiles();
  void import("./look.ts");
} else {
  simulation();
  void tiles();
  void import("../main.ts");
  // Gate 1.5-1.8 MB surface JPEG preloads behind watershed-clouds so approach.worker,
  // sim.worker, pipes.wasm, level JSON, and core JS chunks never starve on Fast 4G.
  let mapsQueued = false;
  const queueMaps = () => {
    if (mapsQueued) return;
    mapsQueued = true;
    if (typeof document !== "undefined" && document.hidden) return;
    // Share the single-flight fetch map with strata.ts / topsoil.ts so Fast 4G never double-downloads JPEGs.
    for (const url of [...surfaces, ...physicalSurfaces]) {
      prefetchSurface(url.href);
    }
  };
  if (typeof document === "undefined" || !document.hidden) {
    const noClouds =
      typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ||
      new URLSearchParams(location.search).has("still");
    if (noClouds) {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(queueMaps);
      else setTimeout(queueMaps, 0);
    } else {
      window.addEventListener("watershed-clouds", queueMaps, { once: true });
      setTimeout(queueMaps, 1200);
    }
  }

  // Defer HUD webfont preloads until terrain arrives (fonts aren't visible until
  // watershed-clear >3 s later), avoiding High-priority font contention with workers.
  let fontsQueued = false;
  const queueFonts = () => {
    if (fontsQueued) return;
    fontsQueued = true;
    for (const font of [
      new URL("../hud/fonts/national-park.woff2", import.meta.url),
      new URL("../hud/fonts/newsreader-italic.woff2", import.meta.url),
    ]) {
      const hint = document.createElement("link");
      hint.rel = "preload";
      hint.as = "font";
      hint.type = "font/woff2";
      hint.crossOrigin = "anonymous";
      hint.href = font.href;
      document.head.appendChild(hint);
    }
    // Low-priority preload secondary workers (terrainDetail & ranges) once terrain arrives
    // so they are already cached in HTTP memory before water triggers them on Fast 4G.
    const secondary = (window as unknown as { __wsWorkers?: string[] }).__wsWorkers;
    if (secondary) {
      for (const href of secondary) {
        const hint = document.createElement("link");
        hint.rel = "modulepreload";
        hint.href = href;
        document.head.appendChild(hint);
      }
    }
  };
  window.addEventListener("watershed-terrain", queueFonts, { once: true });
  setTimeout(queueFonts, 600);
}
