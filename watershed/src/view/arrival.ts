// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import {
  fetchSurfaceBlob,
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
  // Give approach.worker (~5.5 KB gz), sim.worker, and tiles.worker a brief beat to enqueue
  // their HTTP GETs ahead of the 350 KB gz main.ts/Three.js graph on slow mobile links,
  // avoiding ~1 s of worker socket starvation while adding 0 ms to 1x desktop live time.
  let mainStarted = false;
  const startMain = () => {
    if (mainStarted) return;
    mainStarted = true;
    void import("../main.ts");
  };
  if (noClouds) {
    startMain();
  } else {
    window.addEventListener("watershed-clouds", startMain, { once: true });
    setTimeout(startMain, 25);
  }

  // Stage B: Gate full-res 1.5-1.8 MB surface JPEGs behind watershed-live on Slow 4G mobile
  // so mobile cellular downloads ONLY ~500 KB before entering the 3D valley.
  // On SW repeat visits (0 KB cache hit) or fast connections (<350 ms for 256² LODs), release
  // full-res early so 1024² maps decode before Frame 0 with zero double-bake or late pop.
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

  // Stage A: Start the tiny 62-82 KB 256² WebP mip tier once main.ts/Three.js finish downloading
  // (signaled by watershed-main, with a 2.2 s fallback) so three.js, engine-main, approach.worker,
  // and sim.worker never contend with texture fetches on Slow 4G while WebPs still finish >1.5 s
  // before assetsReady is awaited after shader compilation.
  if (progressiveSurfaces && (typeof document === "undefined" || !document.hidden)) {
    // Repeat-visit SW fast path: if 1024² full-res textures are already in watershed-assets-v1
    // at 0 KB network, release full-res immediately to skip the 256² -> 1024² double-bake!
    if (typeof caches !== "undefined" && surfaces[0]) {
      const fullUrls = [...surfaces, ...physicalSurfaces];
      void caches
        .has("watershed-assets-v1")
        .then((exists) => (exists ? caches.open("watershed-assets-v1") : null))
        .then((c) => (c ? Promise.all(fullUrls.map((u) => c.match(u.href))) : null))
        .then((hits) => {
          if (hits && hits.every(Boolean)) queueMaps();
        })
        .catch(() => {});
    }
    let lodsQueued = false;
    const queueLodMaps = () => {
      if (lodsQueued || mapsQueued) return;
      lodsQueued = true;
      if (typeof document !== "undefined" && document.hidden) return;
      const lodUrls = [...surfaceLods, ...physicalSurfaceLods];
      const t0 = performance.now();
      const saveData = !!(navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData;
      const pending = lodUrls.map((url) => fetchSurfaceBlob(url.href, "auto").catch(() => null));
      if (!saveData && !mapsQueued) {
        void Promise.all(pending).then((blobs) => {
          // Fast Wi-Fi / Desktop / Fast 4G: if all 256² LODs finished cleanly in <350 ms,
          // stream 1024² while shaders compile so Frame 0 opens at full 1024² with 0 double-bake.
          if (!mapsQueued && blobs.every(Boolean) && performance.now() - t0 < 350) {
            queueMaps();
          }
        });
      }
    };
    window.addEventListener("watershed-main", queueLodMaps, { once: true });
    setTimeout(queueLodMaps, 2200);
  }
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
