// Dispatch the small preview before the heavier game download.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";
import { tiles } from "./tiles.ts";

firstPaint();
void tiles();
if (study) void import("./look.ts");
else void import("../main.ts");
