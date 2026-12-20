// Opt-in dry catchment study. The source grids use the game's x/n convention,
// so a sample at 4*x on the 1024 map coincides with x on the 256 map.
import * as THREE from "three/webgpu";
import { generateTerrain } from "../terrain.ts";
import { variant, dryArea } from "./geology.ts";
import { seat } from "./seat.ts";
import { key } from "./place.ts";

export function structure(
  scene: THREE.Scene,
  terrain: Float32Array,
  depth: Float32Array,
  precomputed?: Float32Array,
) {
  const mesh = scene.children.find(
    (m) => m instanceof THREE.Mesh && m.geometry.hasAttribute("shoulder"),
  ) as THREE.Mesh;
  const ranges = scene.children.find(
    (m) => m !== mesh && m instanceof THREE.Mesh && m.geometry.hasAttribute("exposure"),
  ) as THREE.Mesh;
  const base = mesh.geometry,
    mask = dryArea(terrain, depth);
  let fine = precomputed;
  const clay = new THREE.Scene();
  clay.background = new THREE.Color(0xadb6bd);
  const sun = new THREE.DirectionalLight(0xfff6ea, 2.75);
  sun.position.set(-0.62, 0.78, 0.35);
  const material = new THREE.MeshStandardNodeMaterial({ color: 0xbdb8ad, roughness: 1, flatShading: true });
  const land = new THREE.Mesh(base, material);
  clay.add(
    sun,
    new THREE.HemisphereLight(0xf7faff, 0xc4b9a9, 1.2),
    land,
    new THREE.Mesh(ranges.geometry, material),
  );
  const align = seat(scene, base, mask);
  scene.userData.reseat = align;
  let seated = "A";
  const cache = new Map([["A", base]]);
  return (id: string, plain: boolean) => {
    if (!cache.has(id)) {
      const dense = id === "B" || id === "D" || id === "E";
      if (dense) fine ??= generateTerrain(1024, key);
      const rules = id === "C" || id === "D" || id === "E";
      cache.set(id, variant(key, base, terrain, mask, dense ? fine! : null, rules, id === "E"));
    }
    land.geometry = mesh.geometry = cache.get(id)!;
    if (!plain && seated !== id) {
      align(mesh.geometry);
      scene.userData.invalidateShadows?.();
      seated = id;
    }
    return plain ? clay : scene;
  };
}
