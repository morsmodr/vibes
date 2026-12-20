import { landscapeOf, landscapeSeed } from "./landscape.ts";

const url = new URL(location.href);
const params = url.searchParams;
export const study = url.pathname.endsWith("/look.html");
const landscape = params.get("landscape");
const explicit = landscape === "alpine" || landscape === "basin";
export const practice = explicit || params.has("seed");
export const integrated = practice && !study && params.has("integrated");
const today = Number(new Date().toISOString().slice(0, 10).replaceAll("-", ""));
const raw = Number(params.get("seed") ?? (study || practice ? 42 : today));
export const requested = Number.isSafeInteger(raw) ? raw : 42;
export const key = landscapeSeed(requested, landscape);
export const basin = landscapeOf(key) === "basin";

// The existing game accepts practice links by seed. Resolve a landscape
// shortcut once, before the game captures the URL, so sharing the resulting
// address also works on a fresh load and never changes a scored valley.
if (!study && explicit) {
  params.set("seed", String(key));
  history.replaceState(history.state, "", url);
}
