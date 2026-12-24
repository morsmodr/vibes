// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import {
  noClouds,
  physicalSurfaceLods,
  physicalSurfaces,
  prefetchSurface,
  progressiveSurfaces,
  releaseFullSurfaces,
  simulation,
  surfaceLods,
  surfaces,
} from "./startup.ts";
import { tiles } from "./tiles.ts";

// Start preview clouds and simulation worker BEFORE queueing main.ts, JPEGs, or fonts
// so workers claim HTTP sockets immediately on Fast 4G / mobile cellular networks.
firstPaint();
if (study) {
  void tiles();
  void import("./look.ts");
} else {
  simulation();
  void tiles();
  void import("../main.ts");

  // Stage A: Start the tiny 62-82 KB 256² WebP mip tier right after workers & main.ts queue
  // so mobile 4G unblocks watershed-live in ~150 ms instead of waiting for 1.82 MB of JPEGs.
  if (progressiveSurfaces && (typeof document === "undefined" || !document.hidden)) {
    const queueLodMaps = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      for (const url of [...surfaceLods, ...physicalSurfaceLods]) {
        prefetchSurface(url.href, "auto");
      }
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(queueLodMaps);
    else setTimeout(queueLodMaps, 0);
  }

  // Stage B: Gate full-res 1.5-1.8 MB surface JPEGs behind watershed-live so mobile cellular
  // downloads ONLY ~600 KB (including the 62-82 KB 256² WebP LODs) before entering the 3D valley,
  // then streams full-res 1024² detail cleanly during descent with zero bandwidth contention.
  // Keep noClouds (?still / reduced-motion) loading full-res upfront for instant settled parity.
  let mapsQueued = false;
  const queueMaps = () => {
    if (mapsQueued) return;
    mapsQueued = true;
    releaseFullSurfaces();
    if (typeof document !== "undefined" && document.hidden) return;
    // Share the single-flight fetch map with strata.ts / topsoil.ts so Fast 4G never double-downloads JPEGs.
    for (const url of [...surfaces, ...physicalSurfaces]) {
      prefetchSurface(url.href, "low");
    }
  };
  if (typeof document === "undefined" || !document.hidden) {
    if (noClouds) {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(queueMaps);
      else setTimeout(queueMaps, 0);
    } else {
      window.addEventListener("watershed-live", queueMaps, { once: true });
      window.addEventListener("watershed-landed", queueMaps, { once: true });
    }
  } else {
    releaseFullSurfaces();
  }

  // Defer 102 KB HUD webfont preloads until watershed-live (HUD stays display:none until
  // watershed-clear >1.4 s later), avoiding Slow 4G bandwidth theft before the 3D scene opens.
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
  if (noClouds) {
    window.addEventListener("watershed-terrain", queueFonts, { once: true });
    setTimeout(queueFonts, 600);
  } else {
    window.addEventListener("watershed-live", queueFonts, { once: true });
    window.addEventListener("watershed-landed", queueFonts, { once: true });
  }
}
