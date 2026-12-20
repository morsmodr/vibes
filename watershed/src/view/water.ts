// The water surface, displaced in the vertex shader from the ground texture and the depth.
// Only depths cross the worker boundary. Use the local fall of the free
// surface to estimate current without reading back the simulation fluxes.

import { basin } from "./place.ts";
import * as THREE from "three/webgpu";
import { clamp, cameraPosition, Discard, dot, float, Fn, If, int, ivec2, mix, normalize, positionLocal, positionWorld, pow, reflect, select, smoothstep, texture, textureLoad, varying, vec2, vec3, vec4, vertexIndex } from "three/tsl";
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
  // Let the outer waterline meet the continuation of the hills. The
  // extra vertices only read edge samples, never extend the simulation.
  const apron = 12;
  const width = int(n + 2 * apron);
  const [x, y] = clampXY(i.mod(width).sub(apron), i.div(width).sub(apron));
  const outside = positionLocal.x.abs().max(positionLocal.z.abs()).sub((n - 1) * cell / 2).max(0);
  const reach = varying(outside.div(apron * cell));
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

  // Changes in slope concentrate white water at steps and over shoals.
  // A uniform sloping reach has nearly equal and opposite deltas.
  const breakover = varying(left.delta.add(right.delta).abs()
    .add(back.delta.add(front.delta).abs()).div(cell));

  // Estimate the opposite bank's angular height along the mirror ray.
  // Three probes per vertex let a pool reflect the actual cut through
  // the hillside, including new cuts, without a second scene render.
  const mirror = normalize(positionWorld.xz.sub(cameraPosition.xz).add(0.0001));
  function horizon(distance: number) {
    const uv = ivec2(vec2(x, y).add(mirror.mul(distance / cell)).add(0.5));
    const [u, v] = clampXY(uv.x, uv.y);
    return textureLoad(terrainTex, ivec2(u, v)).r.sub(center).div(distance);
  }
  const bank = varying(horizon(3).max(horizon(8)).max(horizon(18)));

  material.colorNode = Fn(() => {
    const film = smoothstep(0.024, 0.19, vDepth).mul(smoothstep(0, 1, reach).oneMinus());
    If(film.lessThanEqual(0), () => { Discard(); });
    const view = normalize(cameraPosition.sub(positionWorld));
    const speed = fall.length();
    const flow = fall.div(speed.add(0.037));
    const shallow = smoothstep(0.23, 1.58, vDepth).oneMinus();
    const step = smoothstep(0.025, 0.33, breakover);
    const rapid = smoothstep(0.035, 0.39, speed.mul(shallow.mul(0.52).add(0.8))
      .add(step.mul(speed.min(0.095))));
    // Blend overlapping flow cycles. Offset the clock spatially so the
    // entire river never slackens at once.
    const reachUV = positionWorld.xz.mul(0.0037);
    const bend = texture(field, reachUV).level(float(0)).r.sub(0.5);
    const phase = clock.mul(0.49).add(positionWorld.x.mul(0.013)).add(bend.mul(0.58)).fract();
    const drift = vec2(clock.mul(0.0081), clock.mul(-0.0039));
    // Let the current carry short filaments past a stationary break.
    // Filter the fine layer as it recedes to keep the far falls steady.
    const lod = smoothstep(44, 212, cameraPosition.sub(positionWorld).length()).mul(2.4);
    function ripples(t: THREE.Node<"float">) {
      const q = positionWorld.xz.sub(flow.mul(t.sub(0.5).mul(3.4)));
      const broad = texture(field, q.mul(vec2(0.022, 0.029)).add(bend.mul(0.47)).add(drift)).level(lod.mul(0.55));
      const chop = texture(field, vec2(q.x.add(q.y.mul(0.56)), q.y.sub(q.x.mul(0.56))).mul(0.069).add(broad.r.mul(0.13)).sub(drift)).level(lod.add(0.33));
      const eddy = q.add(chop.gb.sub(0.5).mul(0.23)).add(broad.gb.mul(0.56));
      const froth = texture(field, eddy.mul(0.074).add(bend.mul(0.33)).add(drift.mul(0.62))).level(lod.add(0.28));
      const filament = froth.a.sub(0.5).add(dot(flow, froth.gb.sub(0.5)).mul(0.4));
      return vec4(broad.rgb.mul(0.58).add(chop.rgb.mul(0.42)).sub(0.5), filament);
    }
    const wave = mix(ripples(phase), ripples(phase.add(0.5).fract()), phase.mul(2).sub(1).abs());
    const energy = flow.length();
    const chop = energy.mul(0.42).add(rapid.mul(0.37)).add(storm.mul(0.21)).add(0.045);
    // Sharpen the moving faces perpendicular to the local current.
    // The sheltered parts of the same pool keep a smooth reflection.
    const crest = dot(wave.gb, flow);
    const slope = wave.gb.mul(0.71).add(flow.mul(crest.mul(0.92)));
    const tilt = fall.mul(0.51).add(slope.mul(chop)).add(flow.mul(wave.a.mul(rapid).mul(0.43)));
    const normal = normalize(vec3(tilt.x, 1, tilt.y));
    const reflection = reflect(view.negate(), normal);
    const cosine = dot(normal, view).clamp(0, 1);
    const fresnel = pow(cosine.oneMinus(), 5).mul(0.98).add(0.02);
    const visible = smoothstep(-0.12, 0.16, reflection.y.sub(bank.mul(reflection.xz.length())));
    const cliff = basin ? vec3(0.32, 0.108, 0.047) : vec3(0.038, 0.083, 0.072);
    const reflected = mix(cliff.mul(daylight.add(0.51)), skyColor(reflection), visible);

    // Transmission through the water column. The real gravel below the
    // transparent mesh supplies the bed colour where the path is short.
    const path = vDepth.div(view.y.max(0.32));
    const deep = smoothstep(0.23, 2.8, path);
    const shoal = basin ? vec3(0.147, 0.229, 0.155) : vec3(0.076, 0.276, 0.229);
    const pool = basin ? vec3(0.029, 0.102, 0.093) : vec3(0.007, 0.081, 0.096);
    const body = mix(shoal, pool, deep)
      .mul(daylight.mul(0.86).add(0.67)).mul(storm.mul(-0.23).add(1));
    const scatter = path.mul(basin ? -1.54 : -1.05).exp().oneMinus();
    const glint = dot(reflection, lowSun).clamp();
    const sunlight = daylight.mul(sunshine).mul(visible).mul(rapid.oneMinus());
    // Long, unresolved facets carry a softer glint below the disc.
    const streak = smoothstep(0.025, 0.26, wave.b.negate()).mul(energy);
    const spark = pow(glint, 135).mul(4.7).add(pow(glint, 11).mul(streak.mul(2.15).add(0.15)));
    const light = vec3(1.79, 1.06, 0.365).mul(spark).mul(sunlight);
    // Bright broken lips at drops, streaming bubbles on the outflow.
    const sheet = wave.r.mul(0.78).add(crest.mul(0.42)).add(wave.a.mul(1.23));
    const lace = smoothstep(0.025, 0.225, sheet.add(step.mul(0.085)));
    const foam = lace.mul(0.92).add(0.06).mul(rapid);
    const water = mix(body, reflected, fresnel.mul(0.94).add(0.051)).add(light);
    const white = vec3(0.7, 0.89, 0.91).mul(storm.mul(-0.5).add(daylight.mul(0.27)).add(0.77));
    return vec4(mix(water, white, foam), scatter.max(fresnel).max(foam).mul(film));
  })();
  return new THREE.Mesh(gridGeometry(n + 2 * apron, cell), material);
}
