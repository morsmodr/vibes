import * as THREE from "three/webgpu";
import { rawGrid, grade } from "./gridData.ts";
export { grade };

/** An n×n vertex grid in the XZ plane, centred, cell world units apart; vertex i = row * n + col. */
export function gridGeometry(n: number, cell: number) {
  const { position, normal, uv, indices } = rawGrid(n, cell);
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}
