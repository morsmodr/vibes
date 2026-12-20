// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import { simulation } from "./startup.ts";
import { tiles } from "./tiles.ts";

firstPaint();
void tiles();
if (study) void import("./look.ts");
else {
  simulation();
  void import("../main.ts");
}
