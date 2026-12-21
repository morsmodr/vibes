import type { Outlet } from "../reach/outfalls.ts";
import { lightPalette, optics } from "./materials.ts";
// The water surface, displaced in the vertex shader from the ground texture and the depth.
// The surface slope tilts the reflection. Signed pipe flow carries its detail.

import { basin } from "./place.ts";
import * as THREE from "three/webgpu";
import { extendWater } from "./downstream.ts";
import { attribute, clamp, cameraPosition, Discard, dot, float, Fn, If, int, ivec2, mix, normalize, positionLocal, positionWorld, pow, reflect, select, smoothstep, texture, textureLoad, varying, vec2, vec3, vec4, vertexIndex } from "three/tsl";
import { treeCover } from "./reflection.ts";
import { gridGeometry } from "./land.ts";
import { cloudOffset, windRipples } from "./wind.ts";
import { clock, daylight, field, lowSun, skyColor, storm, sunshine } from "./atmosphere.ts";

type IntNode = THREE.Node<"int">;
/** Water depth at a cell, as a shader node. */
export type DepthAt = (x: IntNode, y: IntNode) => THREE.Node<"float">;

export function currentTexture(n: number) {
  const data = new Uint8Array(n * n * 2).fill(128);
  const map = new THREE.DataTexture(data, n, n, THREE.RGFormat);
  map.needsUpdate = true;
  return { data, map };
}

const palette = lightPalette(basin);

export function createWater(n: number, cell: number, terrainTex: THREE.DataTexture, depthAt: DepthAt,
  current: THREE.DataTexture, apron = 12, outlets?: Outlet[]) {
  const last = int(n - 1);
  const clampI = clamp as unknown as (v: IntNode, lo: IntNode, hi: IntNode) => IntNode; // the typings only allow floats
  const clampXY = (x: IntNode, y: IntNode) => [clampI(x, int(0), last), clampI(y, int(0), last)] as const;
  const source = outlets && attribute("sourceCell", "vec2");
  const i = source ? int(source.x) : int(vertexIndex);
  // Let the outer waterline meet the continuation of the hills. The
  // extra vertices only read edge samples, never extend the simulation.
  const width = int(n + 2 * apron);
  const [x, y] = clampXY(i.mod(width).sub(apron), i.div(width).sub(apron));
  const outside = positionLocal.x.abs().max(positionLocal.z.abs()).sub((n - 1) * cell / 2).max(0);
  const reach = varying(source ? source.y : outside.div(Math.max(1, apron) * cell));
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
  // A dry corner can touch the channel only across a triangle diagonal.
  // Tuck it under the bank so a narrow spike cannot climb the cliff.
  const bankLevel = select(weight.greaterThan(0.01), drop.min(-0.085), float(-2 * cell));
  const offset = select(d.greaterThan(0.06), d, bankLevel);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true });
  material.positionNode = vec3(positionLocal.x, ground.add(offset).add(positionLocal.y), positionLocal.z);
  const vDepth = varying(offset);
  const flow = varying(textureLoad(current, ivec2(x, y)).rg.mul(255 / 127).sub(128 / 127));
  const fall = varying(vec2(left.delta.sub(right.delta), back.delta.sub(front.delta))
    .mul(smoothstep(0, 0.1, d)).div(2 * cell));

  // Changes in slope concentrate white water at steps and over shoals.
  // A uniform sloping reach has nearly equal and opposite deltas.
  const breakover = varying(left.delta.add(right.delta).abs()
    .add(back.delta.add(front.delta).abs()).div(cell));

  // Interpolate the horizon across the mirror ray. March whole cells
  // on its dominant axis so a slow orbit never snaps to a new bank.
  const mirror = normalize(positionWorld.xz.sub(cameraPosition.xz).add(0.0001));
  const major = mirror.x.abs().max(mirror.y.abs());
  const along = mirror.div(major.max(0.001));
  function horizon(cells: number) {
    const uv = vec2(x, y).add(along.mul(cells));
    const a = uv.floor(), b = uv.ceil();
    function level(p: THREE.Node<"vec2">) {
      const [u, v] = clampXY(int(p.x), int(p.y));
      return textureLoad(terrainTex, ivec2(u, v)).r;
    }
    const f = select(mirror.x.abs().greaterThan(mirror.y.abs()), uv.y.fract(), uv.x.fract());
    return mix(level(a), level(b), f).sub(center).mul(major).div(cells * cell);
  }
  const bank = varying(Fn(() => {
    const angle = float(0).toVar();
    // Most vertices on the grid are dry. Skip their six height reads.
    If(d.add(weight).greaterThan(0.008), () => {
      angle.assign(horizon(3).max(horizon(8)).max(horizon(20)));
    });
    return angle;
  })());

  material.colorNode = Fn(() => {
    If(vDepth.lessThanEqual(0.008), () => { Discard(); });
    const view = normalize(cameraPosition.sub(positionWorld));
    const speed = fall.length();
    const energy = flow.length();
    const shallow = smoothstep(0.23, 1.58, vDepth).oneMinus();
    const step = smoothstep(0.025, 0.33, breakover);
    const rapid = smoothstep(0.026, 0.285, speed.mul(shallow.mul(0.52).add(0.75))
      .add(step.mul(energy.mul(0.13))));
    // Blend overlapping flow cycles. Offset the clock spatially so the
    // entire river never slackens at once.
    const reachUV = positionWorld.xz.mul(0.0037);
    const bend = texture(field, reachUV).level(float(0)).r.sub(0.5);
    const phase = clock.mul(0.53).add(positionWorld.x.mul(0.013)).add(bend.mul(0.58)).fract();
    // Wind roughens the surface. The worker current still carries the water.
    const drift = cloudOffset(clock).mul(1.76);
    // Let the current carry short filaments past a stationary break.
    // Filter the fine layer as it recedes to keep the far falls steady.
    const distance = cameraPosition.sub(positionWorld).length();
    const lod = smoothstep(44, 215, distance).mul(2.25);
    function ripples(t: THREE.Node<"float">) {
      const q = positionWorld.xz.sub(flow.mul(t.sub(0.5).mul(5.15)));
      const broad = texture(field, q.mul(vec2(0.022, 0.029)).add(bend.mul(0.47)).add(drift)).level(lod.mul(0.55));
      const chop = texture(field, vec2(q.x.add(q.y.mul(0.56)), q.y.sub(q.x.mul(0.56))).mul(0.069).add(broad.r.mul(0.13)).add(drift)).level(lod.add(0.33));
      const eddy = q.add(chop.gb.sub(0.5).mul(0.23)).add(broad.gb.mul(0.56));
      const froth = texture(field, eddy.mul(0.074).add(bend.mul(0.33)).add(drift.mul(0.62))).level(lod.add(0.28));
      const filament = froth.a.sub(0.5).mul(0.65).add(dot(flow, froth.gb.sub(0.5)).mul(0.44))
        .add(chop.a.sub(0.5).mul(0.42));
      return vec4(broad.rgb.mul(0.67).add(chop.rgb.mul(0.33)).sub(0.5), filament);
    }
    const blend = smoothstep(0, 1, phase.mul(2).sub(1).abs());
    const wave = mix(ripples(phase), ripples(phase.add(0.5).fract()), blend);
    const chop = energy.mul(0.48).add(rapid.mul(0.27)).add(storm.mul(0.18)).add(0.116);
    // Sharpen the moving faces perpendicular to the local current.
    // The sheltered parts of the same pool keep a smooth reflection.
    const crest = dot(wave.gb, flow);
    const slope = wave.gb.mul(0.71).add(flow.mul(crest.mul(0.92)));
    const tilt = fall.mul(0.56).add(slope.mul(chop)).add(flow.mul(wave.a.mul(rapid).mul(0.52))).toVar();
    // Break the wind lines with the existing current texture. Only tilt
    // reflections, leaving the shoreline, foam and signed flow intact.
    const wind = windRipples(positionLocal.xz, clock, storm, wave.r.mul(12).add(bend.mul(24)));
    const open = smoothstep(0.08, 0.54, vDepth).mul(rapid.oneMinus());
    const resolved = smoothstep(0.0016, 0.006, view.y.div(distance));
    tilt.addAssign(wind.mul(open).mul(resolved));
    // Individual impacts in sheltered pools. The ring travels outwards
    // from a jittered fixed point and vanishes before the next drop.
    const splash = float(0).toVar();
    If(storm.greaterThan(0.03).and(distance.lessThan(90)), () => {
      const p = positionWorld.xz;
      const grid = vec2(p.x.mul(1.23).sub(p.y.mul(0.8)), p.x.mul(0.74).add(p.y.mul(1.35))).add(bend.mul(6));
      const seed = texture(field, grid.floor().mul(vec2(0.217, 0.327))).level(float(0));
      const time = clock.mul(seed.r.mul(1.95).add(0.71)).add(seed.a.mul(7.13));
      const age = time.fract().mul(1.65);
      const center = seed.gb.mul(5.43).add(time.floor().mul(vec2(0.618, 0.414))).fract();
      const radial = grid.fract().sub(0.5).sub(center.sub(0.5).mul(0.56));
      const radius = age.mul(center.x.mul(0.082).add(0.15));
      const rim = smoothstep(0, 0.042, radial.length().sub(radius).abs()).oneMinus();
      const fade = smoothstep(0.18, 1, age).oneMinus().mul(smoothstep(39, 90, distance).oneMinus());
      splash.assign(rim.mul(storm).mul(fade).mul(rapid.oneMinus()));
      tilt.addAssign(radial.mul(splash).mul(2.61));
    });
    const normal = normalize(vec3(tilt.x, 1, tilt.y));
    const reflection = reflect(view.negate(), normal);
    const cosine = dot(normal, view).clamp(0, 1);
    const fresnel = pow(cosine.oneMinus(), 5).mul(0.98).add(0.02);
    const visible = smoothstep(-0.06, 0.12, reflection.y.sub(bank.mul(reflection.xz.length())));
    const cliff = vec3(...palette.cliff);
    const cliffLight = cliff.mul(daylight.add(0.45)).mul(storm.mul(-0.66).add(1));
    const cover = treeCover(reflection, distance, wave.a)
      .mul(wave.r.mul(0.38).add(0.86).clamp()).mul(rapid.mul(-0.66).add(1));
    const foliage = vec3(...palette.foliage);
    const reflected = mix(mix(cliffLight, skyColor(reflection), visible),
      foliage.mul(daylight.add(0.4)), cover);

    // Transmission through the water column. The real gravel below the
    // transparent mesh supplies the bed colour where the path is short.
    // Refract the view direction into the water column (1 / 1.33²).
    const path = vDepth.div(cosine.mul(cosine).mul(optics.indexSquared).add(1 - optics.indexSquared).sqrt());
    const deep = smoothstep(optics.shallow, optics.deep, path.add(wave.r.mul(0.55)));
    const shoal = vec3(...palette.shoal);
    const pool = vec3(...palette.pool);
    // Light concentrates on the bed below converging ripples. Break it
    // up in the shallows and lose it in deep, aerated or shaded water.
    const focus = wave.a.mul(0.81).add(crest).add(wave.r);
    const threads = smoothstep(0.006, 0.066, focus.abs()).oneMinus();
    const sunlit = daylight.mul(sunshine).mul(rapid.oneMinus());
    const caustic = threads.mul(shallow).mul(sunlit).mul(energy).mul(0.62);
    const body = mix(shoal, pool, deep)
      .mul(daylight.mul(0.79).add(0.66).add(caustic)).mul(storm.mul(-0.12).add(1));
    const scatter = path.mul(-palette.extinction).exp().oneMinus();
    const glint = dot(reflection, lowSun).clamp();
    const sunlight = sunlit.mul(visible).mul(cover.oneMinus());
    // Long, unresolved facets carry a softer glint below the disc.
    const streak = smoothstep(0.045, 0.272, wave.b.negate().add(wave.a.mul(0.17))).mul(energy);
    const spark = pow(glint, 242).mul(7.8).add(pow(glint, 14).mul(streak.mul(3.45).add(0.12)));
    const light = vec3(1.79, 1.06, 0.365).mul(spark).mul(sunlight);
    // Bright broken lips at drops, streaming bubbles on the outflow.
    const sheet = wave.r.mul(0.57).add(crest.mul(0.68)).add(wave.a.mul(0.91));
    const lace = smoothstep(-0.058, 0.348, sheet.add(step.mul(0.06)));
    const runup = vDepth.add(wave.a.mul(chop).mul(0.16));
    const rim = smoothstep(0.08, 0.54, runup).oneMinus().mul(energy);
    const riffle = smoothstep(0.22, 0.68, energy).mul(smoothstep(0.003, 0.048, breakover));
    const bubbles = smoothstep(0.19, 0.37, sheet).mul(riffle.mul(0.72).add(rim.mul(0.49)));
    const flecks = smoothstep(0.24, 0.39, wave.a.add(crest.mul(0.78))).mul(energy).mul(0.39);
    const foam = rapid.mul(0.12).add(lace.mul(rapid.mul(0.78).add(rim.mul(0.32))))
      .add(bubbles).add(flecks).add(splash.mul(0.21)).min(1);
    const film = smoothstep(0.008, 0.21, runup.add(wave.r.mul(0.088))).mul(smoothstep(0, 1, reach).oneMinus());
    // Straight-alpha compositing over the real bed. Reflected light
    // bounces at the surface and should not be attenuated again by depth.
    const reflectance = fresnel.mul(0.965).add(0.035);
    const opacity = mix(scatter, float(1), reflectance);
    const water = mix(body, reflected, reflectance.div(opacity)).add(light);
    const white = vec3(0.71, 0.866, 0.888).mul(storm.mul(-0.27).add(daylight.mul(0.34)).add(0.54));
    return vec4(mix(water, white, foam), mix(opacity, float(1), foam).mul(film));
  })();
  const geometry = gridGeometry(n + 2 * apron, cell);
  const updateOutlets = outlets && extendWater(geometry, outlets);
  return Object.assign(new THREE.Mesh(geometry, material), { updateOutlets });
}
