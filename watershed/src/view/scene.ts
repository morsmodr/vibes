// Renderer-independent meanings for fields in the evaluated scene. Keep the
// actual shader expressions here by reference. No readback on the play path.
import type { DataTexture, Material, Mesh, Node, Scene } from "three/webgpu";

// Still studies can use the same light rig in a live film page. Ordinary
// gameplay, Cut IV and its source cameras never select this profile.
export const photographic = typeof location !== "undefined" &&
  (location.pathname.endsWith("/high-water-valley.html") ||
    (location.pathname.endsWith("/film-valley.html") &&
     new URLSearchParams(location.search).get("photographic") === "1"));

export const sceneFormat = "watershed.scene/3";
export const bankCutoff = .008;
export const cloudHeight = 95;
export type Surface =
  | { kind: "terrain" | "ranges"; moisture?: Uint8Array; base: Node<"vec3">; normal: Node<"vec3">; roughness: Node<"float"> }
  | { kind: "water"; depth: Node<"float">; offset: Node<"float">; current: Node<"vec2">;
      layer: (name: "optics" | "wave" | "incident") => Node<"vec4"> }
  | { kind: "tree"; leaves: HTMLCanvasElement }
  | { kind: "stone" };

export const surfaces = new WeakMap<Material, Surface>();
export const air = new WeakMap<Scene, { veil: Node<"vec4">; dome: Mesh }>();

// Only the synchronous material constructors read this binding.
export let filmSheet: DataTexture | undefined;
export function beginLand(depth?: DataTexture) { filmSheet = depth; }
export function endLand() { filmSheet = undefined; }
