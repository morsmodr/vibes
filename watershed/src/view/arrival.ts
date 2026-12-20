// Lightweight Vite entry. Give the browser a paint before fetching the
// renderer. The live game and the postcard page share the same flight.
import { firstPaint } from "./flyover.ts";
import { study } from "./place.ts";

firstPaint();
if (study) void import("./look.ts");
else void import("../main.ts");
