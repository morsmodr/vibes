import { centre } from "../reach/plan.ts";
import { resolve } from "../reach/calendar.ts";
import { landscapeOf, landscapeSeed } from "./landscape.ts";

const url = new URL(location.href);
const params = url.searchParams;
export const study = url.pathname.endsWith("/look.html");
const landscape = params.get("landscape");
const explicit = landscape === "alpine" || landscape === "basin";
export const practice = explicit || params.has("seed");
// The look page owns its comparison variants. Every playable year uses
// the same surveyed bed and downstream boundary, including UTC challenges.
export const integrated = !study;
const today = Number(new Date().toISOString().slice(0, 10).replaceAll("-", ""));
const raw = Number(params.get("seed") ?? (study || practice ? 42 : today));
export const requested = Number.isSafeInteger(raw) ? raw : 42;
export const request = landscapeSeed(requested, landscape);
export const valleyMatch = study ? null : resolve(request, practice);
export const key = valleyMatch?.level.seed ?? request;
export const basin = landscapeOf(key) === "basin";

// The existing game accepts practice links by seed. Resolve a landscape
// shortcut once, before the game captures the URL, so sharing the resulting
// address also works on a fresh load and never changes a scored valley.
if (!study && explicit) {
  params.set("seed", String(request));
  history.replaceState(history.state, "", url);
}

// The opening survey and live camera must frame exactly the same points.
// These are camera targets only. Only homes should draw cottage silhouettes.
export function landmarks(heights: Float32Array) {
  const level = valleyMatch?.level;
  if (!level) return [];
  return [
    ...level.sites.map((s) => {
      const p = centre(s);
      return { x: p.x - 127.5, y: s.crest + 1, z: p.y - 127.5 };
    }),
    ...level.farms.map((f) => ({ x: f.x - 127.5, y: heights[f.y * 256 + f.x] + 1, z: f.y - 127.5 })),
  ];
}
