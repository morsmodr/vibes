import { study } from "./place.ts";
const params = new URLSearchParams(location.search);
export const mode = study ? params.get("detail") : "balanced";
export const detailed =
  mode === "reference" || mode === "balanced" || mode === "form" || mode === "cover" || mode === "stone";
export const physical = mode === "reference" || mode === "balanced" || mode === "surface";
export const occlusion = mode === "reference" || mode === "balanced" || mode === "light";
