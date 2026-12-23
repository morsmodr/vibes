// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import { physicalSurfaces, simulation, surfaces } from "./startup.ts";
import { tiles } from "./tiles.ts";

firstPaint();
void tiles();
if (study) void import("./look.ts");
else {
  simulation();
  void import("../main.ts");
  // Preload HUD webfonts alongside valley surface maps so the interface never
  // flashes system fallback fonts as the mist clears.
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
    document.head.append(hint);
  }
  // The material needs these at module evaluation. Start fetching all 6 valley
  // maps during the 3D download, behind the code and simulation on a slow link.
  // Match strata.ts:loadImageTexture's fetch() destination ("fetch") so the preload cache hits.
  for (const url of [...surfaces, ...physicalSurfaces]) {
    const hint = document.createElement("link");
    hint.rel = "preload";
    hint.as = "fetch";
    hint.crossOrigin = "anonymous";
    hint.fetchPriority = "low";
    hint.href = url.href;
    document.head.append(hint);
  }
}
