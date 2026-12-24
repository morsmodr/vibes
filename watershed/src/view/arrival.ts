// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import { physicalSurfaces, simulation, surfaces } from "./startup.ts";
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
  // Queue low-priority surface map preloads one frame later so approach.worker,
  // sim.worker, and core JS chunks never compete for initial HTTP sockets.
  const queueMaps = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    for (const url of [...surfaces, ...physicalSurfaces]) {
      const hint = document.createElement("link");
      hint.rel = "preload";
      hint.as = "fetch";
      hint.crossOrigin = "anonymous";
      hint.fetchPriority = "low";
      hint.href = url.href;
      document.head.appendChild(hint);
    }
  };
  if (typeof document === "undefined" || !document.hidden) {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(queueMaps);
    else setTimeout(queueMaps, 0);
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
  };
  window.addEventListener("watershed-terrain", queueFonts, { once: true });
  setTimeout(queueFonts, 600);
}
