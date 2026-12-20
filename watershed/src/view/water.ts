// The water surface, displaced in the vertex shader from the ground texture and the depth.
// Only depths cross the worker boundary. Use the local fall of the free
// surface to estimate current without reading back the simulation fluxes.

import * as THREE from "three/webgpu";
import { clamp, cameraPosition, Discard, dot, float, Fn, If, int, ivec2, max, mix, normalize, positionLocal, positionWorld, pow, reflect, select, smoothstep, texture, textureLoad, varying, vec2, vec3, vec4, vertexIndex } from "three/tsl";
import { gridGeometry } from "./land.ts";
import { clock, daylight, field, lowSun, skyColor, storm, sunshine } from "./atmosphere.ts";

type IntNode = THREE.Node<"int">;
/** Water depth at a cell, as a shader node. */
export type DepthAt = (x: IntNode, y: IntNode) => THREE.Node<"float">;

export function createWater(n: number, cell: number, terrainTex: THREE.DataTexture, depthAt: DepthAt) {
  const last = int(n - 1);
  const clampI = clamp as unknown as (v: IntNode, lo: IntNode, hi: IntNode) => IntNode; // the typings only allow floats
  const clampXY = (x: IntNode, y: IntNode) => [clampI(x, int(0), last), clampI(y, int(0), last)] as const;
  const i = int(vertexIndex);
  const x = i.mod(int(n)), y = i.div(int(n));
  const d = depthAt(x, y);
  const ground = textureLoad(terrainTex, ivec2(x, y)).r;
  const center = ground.add(d);
  function neighbor(u: IntNode, v: IntNode) {
    const [cx, cy] = clampXY(u, v);
    const depth = depthAt(cx, cy);
    const wet = smoothstep(0.015, 0.16, depth);
    const level = textureLoad(terrainTex, ivec2(cx, cy)).r.add(depth);
    return { wet, delta: level.sub(center).mul(wet) };
  }
  const left = neighbor(x.sub(1), y), right = neighbor(x.add(1), y);
  const back = neighbor(x, y.sub(1)), front = neighbor(x, y.add(1));
  // Where the bank is dry, continue the neighbouring surface under the
  // slope. The shoreline is the intersection, not a line of cell centres.
  const weight = left.wet.add(right.wet).add(back.wet).add(front.wet);
  const drop = left.delta.add(right.delta).add(back.delta).add(front.delta).div(weight.max(0.001));
  const offset = select(d.greaterThan(0.06), d, drop.min(-0.025));
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true });
  material.positionNode = vec3(positionLocal.x, ground.add(offset), positionLocal.z);
  const vDepth = varying(offset);
  const fall = varying(vec2(left.delta.sub(right.delta), back.delta.sub(front.delta))
    .mul(smoothstep(0, 0.1, d)).div(2 * cell));

  material.colorNode = Fn(() => {
    // Thin rain films stay invisible; water fades in as it gathers into channels.
    const film = smoothstep(0.025, 0.26, vDepth);
    If(film.lessThanEqual(0), () => { Discard(); });
    const view = normalize(cameraPosition.sub(positionWorld));
    const flow = fall.div(fall.length().add(0.018));
    // Crossfade two short displacements so the pattern can follow bends
    // indefinitely without stretching or jumping back to its origin.
    const phase = clock.mul(0.7).fract();
    function ripples(t: THREE.Node<"float">) {
      const q = positionWorld.xz.sub(flow.mul(t.mul(2.9)));
      // Two wavelengths fold around each other, breaking up the reflected
      // sun without stamping identical waves across the whole channel.
      const broad = texture(field, q.mul(vec2(0.112, 0.224))).level(float(0)).r;
      const small = texture(field, q.mul(vec2(0.25, 0.51)).add(broad.mul(0.1))).level(float(0)).r;
      return broad.add(small).sub(1).mul(4.2);
    }
    const wave = mix(ripples(phase), ripples(phase.add(0.5).fract()), phase.mul(2).sub(1).abs());
    const energy = flow.length();
    const tilt = wave.mul(storm.mul(0.037).add(energy.mul(0.047)).add(0.008));
    const normal = normalize(vec3(fall.x.add(tilt.mul(0.5)), 1, fall.y.add(tilt)));
    const reflection = reflect(view.negate(), normal);
    const fresnel = pow(dot(normal, view).clamp(0, 1).oneMinus(), 3);
    const deep = smoothstep(0.18, 1.35, vDepth);
    const body = mix(vec3(0.072, 0.385, 0.37), vec3(0.013, 0.155, 0.208), deep)
      .mul(storm.mul(-0.23).add(1));
    const water = mix(body, skyColor(reflection), fresnel.mul(0.76).add(0.04));
    const toward = max(dot(flow, view.xz), 0);
    const path = pow(max(dot(reflection, lowSun), 0), 10);
    const crests = smoothstep(0.68, 1.38, wave);
    const sparkle = crests.mul(toward.mul(2.3).add(0.62)).mul(energy).add(0.17);
    const light = path.mul(sparkle).mul(sunshine).mul(daylight.mul(0.51).add(0.72));
    const whitewater = smoothstep(0.12, 0.88, fall.length())
      .mul(smoothstep(-0.9, 1.25, wave.add(energy.mul(0.46))));
    const color = mix(water, vec3(0.79, 0.91, 0.9), whitewater)
      .add(vec3(2.2, 1.32, 0.37).mul(light)).add(crests.mul(energy).mul(0.072));
    const opacity = smoothstep(0.07, 0.68, vDepth).mul(0.49).add(0.48);
    return vec4(color, opacity.max(whitewater).mul(film));
  })();
  return new THREE.Mesh(gridGeometry(n, cell), material);
}
