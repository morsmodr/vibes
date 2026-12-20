import { seededRandom } from "../random.ts";
import { basin, key } from "./place.ts";

// A stable sun bearing for each place. Keep the high key light on this
// bearing so a low visible sun can still reach the playable valley floor.
const random = seededRandom(key ^ 0x82af99);
const cloudDrift = random();
export const balance = random() * 2 - 1;
export const bearing = -0.166 + 0.25 * random();
export const elevation = (basin ? 0.035 : 0.041) + 0.041 * random();
export const wind = (cloudDrift < 0.5 ? -1 : 1) * (0.7 + random() * 0.6);
export const warmth = random();
export const pitch = basin ? 0.57 : 0.67;
