// The water surface, displaced in the vertex shader from the ground texture and the depth.
// The depth is a GPU buffer on the WebGPU path and a texture the worker streams in on the
// fallback, so the caller says how to read it. Fog comes from scene.fog.

import * as THREE from "three/webgpu";
import { clamp, cameraPosition, Discard, dot, float, Fn, If, int, ivec2, max, mix, normalize, positionLocal, positionWorld, pow, select, smoothstep, textureLoad, varying, vec3, vec4, vertexIndex } from "three/tsl";
import { gridGeometry } from "./land.ts";
import { sunDir } from "./stage.ts";

type IntNode = THREE.Node<"int">;
/** Water depth at a cell, as a shader node. */
export type DepthAt = (x: IntNode, y: IntNode) => THREE.Node<"float">;

export function createWater(n: number, cell: number, terrainTex: THREE.DataTexture, depthAt: DepthAt) {
  const last = int(n - 1);
  const clampI = clamp as unknown as (v: IntNode, lo: IntNode, hi: IntNode) => IntNode; // the typings only allow floats
  const clampXY = (x: IntNode, y: IntNode) => [clampI(x, int(0), last), clampI(y, int(0), last)] as const;
  const surface = (x: IntNode, y: IntNode) => {
    const [cx, cy] = clampXY(x, y);
    return textureLoad(terrainTex, ivec2(cx, cy)).r.add(depthAt(cx, cy));
  };
  const i = int(vertexIndex);
  const x = i.mod(int(n)), y = i.div(int(n));
  const d = depthAt(x, y);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true });
  material.positionNode = vec3(positionLocal.x, select(d.greaterThan(0.06), surface(x, y), surface(x, y).sub(0.3)), positionLocal.z);
  const vDepth = varying(d);
  const vNormal = varying(
    normalize(vec3(surface(x.sub(1), y).sub(surface(x.add(1), y)), float(2 * cell), surface(x, y.sub(1)).sub(surface(x, y.add(1))))),
  );
  material.colorNode = Fn(() => {
    // Thin rain films stay invisible; water fades in as it gathers into channels.
    const film = smoothstep(0.06, 0.35, vDepth);
    If(film.lessThanEqual(0), () => { Discard(); });
    const nrm = normalize(vNormal);
    const view = normalize(cameraPosition.sub(positionWorld));
    const shallow = clamp(vDepth.div(2.5), 0, 1);
    const base = mix(vec3(0.45, 0.78, 0.8), vec3(0.1, 0.36, 0.55), shallow);
    const diffuse = float(0.55).add(max(dot(nrm, sunDir), 0).mul(0.45));
    const spec = pow(max(dot(nrm, normalize(sunDir.add(view))), 0), 80);
    const fresnel = pow(float(1).sub(max(dot(nrm, view), 0)), 4);
    const color = base.mul(diffuse).add(vec3(1, 0.96, 0.88).mul(spec.mul(0.6))).add(vec3(0.85, 0.93, 0.96).mul(fresnel.mul(0.15)));
    return vec4(color, mix(0.55, 0.92, shallow).mul(film));
  })();
  return new THREE.Mesh(gridGeometry(n, cell), material);
}
