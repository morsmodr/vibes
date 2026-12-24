import { challengeOfSeed } from "../daily.ts";
import { centre, match, version, type Level, type Match } from "../reach/plan.ts";
import { resolveSeed } from "../reach/levelSeeds.ts";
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
// Resolve the valley seed synchronously from the 1 kB seed index so firstPaint(),
// approach.worker, and sim.worker never wait behind the 203 kB levels.json bundle.
export const key = study ? request : resolveSeed(request, practice);
export const basin = landscapeOf(key) === "basin";

export let valleyMatch: Match | null = null;
let matchPromise: Promise<Match | null> | undefined;

async function fetchValleyMatch(): Promise<Match> {
  const daily = practice ? null : challengeOfSeed(request);
  if (!practice && !daily) throw Error("Invalid UTC day");
  try {
    const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
    const res = await fetch(new URL(`${base}levels/${key}.json`, location.href));
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as { version?: Record<string, unknown>; level?: Level };
    if (
      !data?.level ||
      data.level.seed !== key ||
      !data.version ||
      Object.entries(version).some(([k, v]) => data.version![k] !== v)
    ) {
      throw new Error("Outdated survey");
    }
    return match(data.level, daily);
  } catch {
    const { resolve } = await import("../reach/catalog.ts");
    return resolve(request, practice);
  }
}

export function loadValleyMatch(): Promise<Match | null> {
  if (study) return Promise.resolve(null);
  return (matchPromise ??= fetchValleyMatch().then((resolved) => {
    valleyMatch = resolved;
    return valleyMatch;
  }));
}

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
