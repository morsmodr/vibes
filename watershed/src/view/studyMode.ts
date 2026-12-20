// Off by default, including the scored valley.
import { practice, study, integrated } from "./place.ts";
const params = new URLSearchParams(location.search);
export const mode = integrated ? "balanced" : study || practice ? params.get("detail") : null;
export const detailed =
  mode === "reference" || mode === "balanced" || mode === "form" || mode === "cover" || mode === "stone";
export const physical = mode === "reference" || mode === "balanced" || mode === "surface";
export const occlusion = mode === "reference" || mode === "balanced" || mode === "light";
