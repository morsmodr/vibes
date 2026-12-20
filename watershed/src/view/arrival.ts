// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import { simulation, surfaces } from "./startup.ts";
import { tiles } from "./tiles.ts";

firstPaint();
void tiles();
if (study) void import("./look.ts");
else {
  simulation();
  void import("../main.ts");
  // The material needs these at module evaluation. Start fetching during
  // the 3D download, behind the code and the simulation on a slow link.
  for (const url of surfaces) {
    const hint = document.createElement("link");
    hint.rel = "preload";
    hint.as = "image";
    hint.crossOrigin = "anonymous";
    hint.fetchPriority = "low";
    hint.href = url.href;
    document.head.append(hint);
  }
}
