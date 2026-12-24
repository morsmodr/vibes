// Configure graphics presets for WebGPU and WebGL2. On WebGPU, Performance
// and Cinematic share the same compiled materials and can switch live in place.
export type Quality = "performance" | "cinematic";
export const preference = "watershed.quality.v1";
const choice = (v: unknown): v is Quality => v === "performance" || v === "cinematic";
export function preset(mode: Quality, webgpu: boolean) {
  const full = webgpu && mode === "cinematic";
  return {
    mode: full ? "cinematic" : "performance", full,
    shadows: full ? 4096 : 2048, adaptive: !full,
    waves: full, allocation: webgpu && !full, photographic: webgpu,
    limit: full ? 8_294_400 : webgpu ? 1_440_000 : 1_024_000,
  } as const;
}
const page = typeof location === "undefined" || !location.href ? null : new URL(location.href);
const params = page?.searchParams;
export const reel = !!page?.pathname.endsWith("/high-water-valley.html");
const study = /\/(look|film-valley)\.html$/.test(page?.pathname ?? "");
export const film = reel || study;
function selected(): Quality {
  if (film) return reel && params?.has("raking") ? "cinematic" : "performance";
  const requested = params?.get("quality");
  if (choice(requested)) return requested;
  try {
    const value = localStorage.getItem(preference);
    if (choice(value)) return value;
  } catch { /* Settings may be unavailable in private browsing. */ }
  return "performance";
}
export const requested = selected();
export let photographic = reel || (study && params?.get("photographic") === "1");
export let raking = reel && requested === "cinematic";
export function configure(webgpu: boolean, override?: Quality) {
  const config = preset(override ?? requested, webgpu);
  if (!film) {
    raking = config.photographic;
    photographic = config.photographic;
  }
  return {...config, originalInstances: config.full || !!page?.pathname.endsWith("/film-valley.html"), gameplay: !film, allocation: !film && config.allocation, cull: !film && webgpu};
}
export function nativeRatio(w: number, h: number, dpr: number, limit: number, maxSide: number) {
  return Math.min(dpr, Math.sqrt(limit / Math.max(1,w*h)), maxSide / Math.max(1,w,h));
}
