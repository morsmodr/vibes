import {active as raking,look as R,contact,windowReturn} from "./high-water/preview.ts";
import { bankCutoff, surfaces } from "./scene.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { lightPalette, optics } from "./materials.ts";
// The water surface, displaced in the vertex shader from the ground texture and the depth.
// The surface slope tilts the reflection. Signed pipe flow carries its detail.

import { basin } from "./place.ts";
import * as THREE from "three/webgpu";
import { brimTexture, extendWater } from "./downstream.ts";
import { plungeMist } from "./mist.ts";
import type { PlungeFoot } from "./plungeFeet.ts";
import { surveyed } from "./threads.ts";
import { pad } from "../reach/constants.ts";
import { attribute, clamp, cameraPosition, Discard, dot, float, Fn, If, int, ivec2, min, mix, normalize, positionLocal, positionWorld, pow, reflect, select, smoothstep, texture, textureLoad, varying, vec2, vec3, vec4, vertexIndex } from "three/tsl";
import { treeCover } from "./reflection.ts";
import { gridGeometry } from "./land.ts";
import { cloudOffset, windRipples } from "./wind.ts";
import { clearing, clock, daylight, field, lowSun, skyColor, storm, sunshine } from "./atmosphere.ts";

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
  current: THREE.DataTexture, apron = 12, outlets?: Outlet[], detail?: THREE.DataTexture, churn?: THREE.DataTexture,
  wavesOn?: THREE.Node<"float">, precomputedFeet?: PlungeFoot[]) {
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
  // This signed correction moves only the drawn sheet. Keep physical depth
  // and the wet/dry test unchanged. Edge cells are silent by construction.
  const corrected = detail
    ? (wavesOn
        ? Fn(() => {
            const h = d.toVar();
            If(wavesOn.greaterThan(0), () => {
              h.addAssign(textureLoad(detail, ivec2(x.mul(int(2)), y.mul(int(2)))).r
                .mul(255).sub(128).mul(1/1024).mul(smoothstep(.12,.55,d)));
            });
            return h;
          })()
        : d.add(textureLoad(detail, ivec2(x.mul(int(2)), y.mul(int(2)))).r
            .mul(255).sub(128).mul(1/1024).mul(smoothstep(.12,.55,d))))
    : d;
  const offset = select(d.greaterThan(0.06), corrected, bankLevel);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true });
  const surface = ground.add(offset).add(positionLocal.y);
  // Just past the map a flood lies on the drawn land: its height, and how deep.
  // Only a river still follows the solver there.
  const brim = outlets && brimTexture(), margin = attribute("pool", "vec4");
  const flood = brim ? Fn(() => {
    const top = vec2(surface, -1).toVar();
    If(margin.w.greaterThanEqual(0), () => {
      const row = textureLoad(brim, ivec2(int(margin.w), int(0))).rg;
      const arrives = margin.w.fract(), deep = row.r.mul(arrives).sub(arrives.oneMinus().mul(0.05));
      const afloat = deep.greaterThan(0), lies = margin.y.add(deep);
      const over = select(afloat.or(margin.y.greaterThan(margin.z)), min(lies, row.g), lies);
      If(margin.x.lessThanEqual(0).or(afloat.and(over.greaterThan(surface))), () => { top.assign(vec2(over, over.sub(margin.z).max(0))); });
    });
    return top;
  })().toVar() : vec2(surface, -1);
  material.positionNode = vec3(positionLocal.x, flood.x, positionLocal.z);
  // Past the map the solver spreads each river thinly over a receiving floor,
  // while the drawn bed stays a channel. Deepen only its optics, gradually,
  // so the river does not change colour along a straight line.
  const beyondMap = outlets
    ? smoothstep((n - 1) / 2 - 40, (n - 1) / 2 + 14, positionLocal.x.abs().max(positionLocal.z.abs()).div(cell))
    : float(0);
  const deepen = (h: THREE.Node<"float">) => h.add(beyondMap.mul(smoothstep(0.06, 0.4, h)).mul(0.7));
  const body = deepen(offset);
  // The solver pools even a trickle as soon as it has left the map. Start
  // from the depth that crosses the last playable row, and gather from there.
  const arriving = outlets ? Fn(() => {
    const out = positionLocal.x.abs().max(positionLocal.z.abs()).div(cell).sub((n - 1) / 2 - pad).toVar();
    const seen = body.toVar(), fed = float(1).toVar();
    If(out.greaterThan(0), () => {
      const near = clampI(x, int(pad), int(n - 1 - pad)), far = clampI(y, int(pad), int(n - 1 - pad));
      const across = x.notEqual(near);
      const most = float(0).toVar();
      // The channel can bend on its way out, so look a little to each side.
      for (const k of [-9, -6, -3, 0, 3, 6, 9]) {
        const [u, v] = clampXY(select(across, near, near.add(int(k))) as IntNode, select(across, far.add(int(k)), far) as IntNode);
        most.assign(most.max(depthAt(u, v)));
      }
      // At the edge itself follow the river's own shape, shoals included.
      const own = depthAt(near, far), pool = margin.x;
      most.assign(mix(own, most, smoothstep(0, 7, out)));
      // Its pools gather only as much as still arrives, so a river that runs
      // low in the valley runs low below it. A flood outside its banks stays
      // as shallow as it came, or the border shows as a step in colour.
      const held = mix(own, most, smoothstep(0, 0.12, pool).max(smoothstep(12, 24, out)));
      seen.assign(seen.min(held.add(0.02).add(pool.mul(smoothstep(0, 30, out)).mul(smoothstep(0.02, 0.2, most)).mul(0.9))));
      // Rain also pools on the solver's floor out there. Draw only water that
      // has come from the valley.
      fed.assign(mix(1, smoothstep(0.05, 0.3, most), smoothstep(0, 4, out).mul(smoothstep(18, 30, out).oneMinus())));
      If(flood.y.greaterThanEqual(0), () => {
        seen.assign(flood.y);
        fed.assign(1);
      });
    });
    return vec2(seen, fed);
  })().toVar() : vec2(body, 1);
  const vDepth = varying(arriving.x);
  // One where the sheet has soaked away. Below zero it is a river's own bed.
  const reach = varying(source ? source.y.max(source.y.add(1).clamp(0, 1).mul(arriving.y.oneMinus()))
    : outside.div(Math.max(1, apron) * cell));
  const currentVector = textureLoad(current, ivec2(x, y)).rg.mul(255 / 127).sub(128 / 127);
  const flow = varying(currentVector);
  const fall = varying(vec2(left.delta.sub(right.delta), back.delta.sub(front.delta))
    .mul(smoothstep(0, 0.1, d)).div(2 * cell));

  // Surface compression is a cue for broken water. Sample only wet faces
  // on the same flow grid as advection, never infer velocity from colour.
  function velocity(u: IntNode, v: IntNode) {
    const [a,b] = clampXY(u,v);
    return textureLoad(current,ivec2(a,b)).rg.mul(255 / 127).sub(128 / 127);
  }
  const convergence = varying(
    velocity(x.sub(1),y).x.sub(velocity(x.add(1),y).x).mul(left.wet).mul(right.wet)
    .add(velocity(x,y.sub(1)).y.sub(velocity(x,y.add(1)).y).mul(back.wet).mul(front.wet))
    .max(0).mul(.5));
  // Changes in slope concentrate white water at steps and over shoals.
  // A uniform sloping reach has nearly equal and opposite deltas. The drop
  // over the solver's outer controls is not drawn, so it must not foam.
  const inward = min(float(x).min(float(y)), float(n - 1).sub(float(x).max(float(y))));
  const breakover = varying(left.delta.add(right.delta).abs()
    .add(back.delta.add(front.delta).abs()).div(cell).mul(smoothstep(1, 5, inward)));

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
    If(d.add(weight).greaterThan(bankCutoff), () => {
      const near=horizon(3).max(horizon(8)).max(horizon(20));
      angle.assign(raking ? near.max(horizon(38)).max(horizon(67)) : near);
    });
    return angle;
  })());

  const layer = (output: "live" | "wave" | "optics" | "incident") => Fn(() => {
    // A hidden strip still writes depth, and would blank out the river below it.
    If(vDepth.lessThanEqual(bankCutoff).or(reach.greaterThan(0.995)), () => { Discard(); });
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
    if(raking){
      // Resolve short slopes in the near field. A distant storm pool should
      // reflect a broad sky instead of alternating dark and bright strips.
      const agitation=rapid.max(energy.mul(.78)).clamp();
      const resolvedWeight=resolved.mul(.34).add(.66);
      tilt.mulAssign(agitation.mul(.34).add(.56).mul(R.chop).mul(resolvedWeight));
      tilt.addAssign(wave.gb.mul(R.fine).mul(energy.add(.26)).mul(resolved));
    }
    // Two advected scales, driven by signed current. Fine facets break up
    // the sky on the face of a riffle and disappear below pixel resolution.
    const shear = smoothstep(.18,.71,energy).mul(shallow.mul(.65).add(.35));
    const wakes = shear.mul(step.mul(.7).add(.3));
    const detailAt = (t: THREE.Node<"float">) => {
      const q = positionWorld.xz.sub(flow.mul(t.sub(.5).mul(5.15)));
      const eddy = q.add(wave.gb.mul(.18));
      return texture(field,vec2(eddy.x.add(eddy.y.mul(.32)),eddy.y.sub(eddy.x.mul(.32)))
        .mul(vec2(.142,.196)).add(drift)).level(lod.add(.16)).rgb.sub(.5);
    };
    const facets = mix(detailAt(phase),detailAt(phase.add(.5).fract()),blend);
    if (raking) {
      tilt.mulAssign(rapid.mul(.12).add(.82));
      tilt.addAssign(facets.gb.add(flow.mul(dot(flow,facets.gb).mul(.6)))
        .mul(resolved).mul(shear.mul(.18).add(storm.mul(.044)).add(.077)));
    }
    // Small capillary lines cross the flow. Take adjacent samples along
    // the current to form short coherent foam threads without rotating a
    // whole noise field when the flow direction changes.
    const hydraulic = smoothstep(.017,.14,convergence).mul(energy.max(rapid));
    const crestActivity = rapid.mul(.86).max(hydraulic).max(wakes.mul(.63));
    function lineAt(t: THREE.Node<"float">) {
      const q = positionWorld.xz.sub(flow.mul(t.sub(.5).mul(5.15)))
        .add(wave.gb.mul(.38)).add(facets.gb.mul(.056));
      const uv = q.mul(.115).add(drift.mul(.56));
      const delta = flow.mul(.036);
      const sample = (k:number) => texture(field,uv.add(delta.mul(k))).level(lod.add(.3)).a;
      return sample(-1).add(sample(1)).add(sample(0).mul(1.7)).div(3.7);
    }
    const stream = mix(lineAt(phase),lineAt(phase.add(.5).fract()),blend);
    const train = smoothstep(.524,.711,stream.add(wave.r.mul(.14)));
    const gust = smoothstep(-.19,.21,wave.r.add(bend.mul(.53)));
    if (raking) {
      // Restrict short, steep wavelets to resolvable, disturbed patches.
      const ripple = facets.gb.mul(.24).add(flow.mul(dot(flow,facets.gb).mul(.27)));
      tilt.addAssign(ripple.mul(crestActivity.add(gust.mul(.23))).mul(resolved));
      tilt.addAssign(facets.gb.mul(.064).mul(storm).mul(open).mul(resolved));
    }
    const froth = float(0).toVar();
    const entrained = float(0).toVar();
    if(detail){
      const applyDetail = () => {
        const side=2*n-1;
        const st=positionWorld.xz.mul(2/(cell*side)).add(.5);
        const fetch=(a:number,b:number)=>texture(detail,st.add(vec2(a/side,b/side))).level(float(0));
        const wet=smoothstep(.12,.55,vDepth).mul(smoothstep(0,1,reach).oneMinus());
        const slope=vec2(fetch(-1,0).r.sub(fetch(1,0).r),fetch(0,-1).r.sub(fetch(0,1).r));
        tilt.addAssign(slope.mul(255/(1024*cell)).mul(wet));
        froth.assign(fetch(0,0).g.mul(wet).mul(train.mul(.52).add(.48)));
        if(churn){
          // The simulated parcels supply coverage. Two scales already moving
          // with the local current tear its leading edge into strands.
          const aeration=texture(churn,st).level(float(0)).g.mul(smoothstep(.09,.35,vDepth));
          const lace=facets.r.mul(.46).add(wave.a.mul(.74)).add(stream.sub(.5).mul(.52));
          const edge=smoothstep(.11,.72,aeration.add(lace.mul(aeration.sqrt())));
          entrained.assign(edge.mul(.95).max(aeration.mul(.18)));
          const breakSlope=facets.gb.mul(.40).add(flow.mul(wave.a.mul(.51)));
          tilt.addAssign(breakSlope.mul(aeration).mul(resolved.mul(.65).add(.35)));
        }
      };
      if (wavesOn) If(wavesOn.greaterThan(0), applyDetail);
      else applyDetail();
    }
    const normal = normalize(vec3(tilt.x, 1, tilt.y));
    const reflection = reflect(view.negate(), normal);
    const cosine = dot(normal, view).clamp(0, 1);
    const fresnel = pow(cosine.oneMinus(), 5).mul(0.98).add(0.02);
    const visible = smoothstep(-0.06, 0.12, reflection.y.sub(bank.mul(reflection.xz.length())));
    const cliff = vec3(...palette.cliff);
    const bluff=cliff.mul(daylight.add(.45)).mul(storm.mul(-.66).add(1));
    const ridge = smoothstep(.015,.32,bank.sub(reflection.y));
    const cliffLight = raking ? mix(bluff.mul(.53),bluff.mul(.19),ridge)
      .add(vec3(.029,.04,.049).mul(storm.mul(.64).add(.36))) : bluff;
    const cover = treeCover(reflection, distance, wave.a)
      .mul(wave.r.mul(0.38).add(0.86).clamp()).mul(rapid.mul(-0.66).add(1));
    const foliage = vec3(...palette.foliage);
    const reflected = mix(mix(cliffLight, skyColor(reflection), visible),
      foliage.mul(daylight.add(0.4)), cover);

    // Transmission through the water column. The real gravel below the
    // transparent mesh supplies the bed colour where the path is short.
    // Refract the view direction into the water column (1 / 1.33²).
    // Rivers here run ankle deep. Give a shallow reach enough body to read
    // as water from the valley's viewpoint, and leave its margin clear.
    const column = vDepth.add(smoothstep(0.05, 0.36, vDepth).mul(0.4));
    const path = column.div(cosine.mul(cosine).mul(optics.indexSquared).add(1 - optics.indexSquared).sqrt());
    const deep = smoothstep(optics.shallow, optics.deep, path.add(wave.r.mul(0.55)));
    const shoal = vec3(...palette.shoal);
    const pool = vec3(...palette.pool);
    // Light concentrates on the bed below converging ripples. Break it
    // up in the shallows and lose it in deep, aerated or shaded water.
    const focus = wave.a.mul(0.81).add(crest).add(wave.r);
    const threads = smoothstep(0.006, 0.066, focus.abs()).oneMinus();
    const sunlit = daylight.mul(sunshine).mul(rapid.oneMinus());
    const caustic = threads.mul(shallow).mul(sunlit).mul(energy).mul(0.62);
    // A gravel shoal stays legible through a short path. Carry suspended
    // minerals off fast shallows, cool and darken beyond the lit layer.
    const silt = shallow.mul(shear).mul(train.mul(.44).add(.56)).add(hydraulic.mul(.26)).clamp();
    const mineral = basin ? vec3(.175,.148,.095) : vec3(.112,.165,.148);
    const clearWater = mix(basin?vec3(.082,.15,.131):vec3(.058,.166,.149),
      basin?vec3(.013,.048,.044):vec3(.009,.043,.046),
      path.mul(-1.19).exp().oneMinus());
    const pigment = raking ? mix(clearWater,mineral,silt.mul(.61))
      .mul(gust.mul(.15).add(.91)).mul(storm.mul(-.12).add(1))
      : mix(shoal, pool, deep);
    const body = pigment
      .mul(daylight.mul(0.79).add(0.66).add(caustic)).mul(storm.mul(-0.12).add(1));
    const attenuation = raking ? path.mul(silt.mul(.59).add(.82)) : path;
    const scatter = attenuation.mul(-palette.extinction).exp().oneMinus();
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
    // On a real drop the pattern belongs to the falling sheet. Hang threads
    // down the face and let them fall, rather than projecting from above.
    const plunge = smoothstep(0.55, 1.5, speed);
    const veil = float(0).toVar();
    If(plunge.greaterThan(0.004), () => {
      // Read the face along x and along z, whichever lies across the fall.
      // A coordinate turned to the local current swirls where it bends.
      const share = smoothstep(0.25, 0.75, fall.y.mul(fall.y).div(speed.mul(speed).max(0.001)));
      const drop = positionWorld.y;
      const hang = (rate: number, stretch: number, pace: number, shift: number) => {
        const v = drop.mul(stretch).add(clock.mul(pace));
        const read = (u: THREE.Node<"float">) => texture(field, vec2(u.mul(rate).add(shift), v)).level(lod.mul(0.6));
        return mix(read(positionWorld.z), read(positionWorld.x), share);
      };
      const threads = hang(0.118, 0.0115, 0.115, 0).a;
      const curtain = hang(0.043, 0.021, 0.163, 0.37).r;
      const strands = threads.sub(0.5).mul(1.15).add(curtain.sub(0.5).mul(1.3));
      // Thin water at the sides tears first.
      veil.assign(smoothstep(-0.2, 0.3, strands.add(smoothstep(0.03, 0.42, vDepth).mul(0.26)).sub(0.1)).mul(0.86).add(0.08));
    });
    const churned = rapid.mul(0.12).add(lace.mul(rapid.mul(0.78).add(rim.mul(0.32))))
      .add(bubbles).add(flecks).add(splash.mul(0.21)).min(1);
    const foam = mix(churned, veil, plunge);
    // The wet edge comes from the simulated depth. Fade fine perturbations
    // to zero where the surface meets the bank so dry triangles stay dry.
    const edgeDepth=raking ? vDepth.add(runup.sub(vDepth).add(wave.r.mul(.06)).mul(smoothstep(.045,.36,vDepth))) : runup.add(wave.r.mul(.088));
    const film = smoothstep(bankCutoff, raking?.30:.21, edgeDepth).mul(smoothstep(0, 1, reach).oneMinus());
    // Straight-alpha compositing over the real bed. Reflected light
    // bounces at the surface and should not be attenuated again by depth.
    const reflectance = fresnel.mul(0.965).add(0.035);
    const opacity = mix(scatter, float(1), reflectance);
    const water = mix(body, reflected, reflectance.div(opacity)).add(light);
    const white = vec3(0.71, 0.866, 0.888).mul(storm.mul(-0.27).add(daylight.mul(0.34)).add(0.54));
    // Keep the alpha of the Blender optics pass in sync with the river.
    // The renderer applies its own white balance and reflection response.
    const streaks=smoothstep(.065,.30,sheet.add(facets.r.mul(.52)));
    const torn = train.mul(.73).add(streaks.mul(.27));
    const broken = crestActivity.mul(torn).mul(.74).add(hydraulic.mul(lace).mul(.28));
    const baseFoam=raking ? foam.mul(.74).add(broken.mul(resolved.mul(.38).add(.62)))
      .add(streaks.mul(rim).mul(.19)).add(froth.mul(.66)).clamp() : foam;
    const sharedFoam=baseFoam.add(baseFoam.oneMinus().mul(entrained));
    if (output === "wave") return vec4(normal, film);
    if (output === "optics") return vec4(pigment, sharedFoam);
    if(raking && (output==="live" || output==="incident")){
      const day=storm.oneMinus().mul(clearing.mul(.2).add(.8));
      const warm=vec3(1.79,1.06,.365);
      // Broaden unresolved highlights while conserving their integrated energy.
      const concentration=resolved.mul(.45).add(.55).mul(storm.mul(-.26).add(1));
      const glare=pow(glint,concentration.mul(R.width)).mul(R.spark).mul(concentration).add(pow(glint,16).mul(energy).mul(.24));
      const direct=warm.mul(glare).mul(day).mul(storm.oneMinus())
        .mul(visible.mul(R.horizon).add(1-R.horizon)).mul(cover.oneMinus())
        .mul(daylight.mul(R.daylight).add(1-R.daylight)).mul(fresnel.mul(1.6).add(.16));
      const sky=mix(vec3(.81,.87,.96),vec3(.21,.39,.65),reflection.y.mul(2.5).clamp())
        .mul(storm.mul(-.43).add(1)).add(warm.mul(pow(glint,15)).mul(day).mul(R.aureole));
      const haze=storm.mul(.15).add(resolved.oneMinus().mul(.092));
      const horizon=smoothstep(haze.negate().sub(.06),haze.add(.12),reflection.y.sub(bank.mul(reflection.xz.length())));
      const skyReturn=mix(sky,skyColor(reflection),.53);
      // Normal incidence sees the bed. At grazing angles reflect the
      // local terrain and moving sky with their actual occlusion.
      const returnSky=storm.mul(.095).mul(rapid.oneMinus());
      const environment=mix(mix(cliffLight,skyReturn,returnSky),skyReturn,horizon);
      const mirror=mix(environment,foliage.mul(daylight.add(.38)),cover).mul(.82);
      const paneReturn = float(0).toVar();
      const contactShade = float(1).toVar();
      if (detail) {
        const applyNear = () => {
          paneReturn.assign(windowReturn(reflection));
          contactShade.assign(contact());
        };
        if (wavesOn) If(wavesOn.greaterThan(0), applyNear);
        else applyNear();
      }
      const pane=paneReturn.mul(rapid.oneMinus()).mul(cover.oneMinus());
      const glass=vec3(2.5,1.25,.25).mul(pane).mul(reflectance).mul(film);
      const foamMix=sharedFoam.mul(R.white).clamp();
      const softened=mix(reflectance,reflectance.min(.66),storm.mul(.36).mul(rapid.oneMinus()));
      const highlight = direct.mul(daylight.mul(.55).add(.7)).mul(rapid.mul(-.36).add(1));
      // Directional sky visibility, sun and leaf return in linear radiance.
      // Exclude the floor, objects, foam and compositing. Blender traces the
      // actual houses, trees and refracted bed, with its own contact shadows.
      if(output==="incident")return vec4(mirror.mul(softened).add(highlight),scatter.oneMinus());
      const surface=mix(body.pow(R.gamma).mul(R.depth+R.scatter),mirror,softened.div(opacity))
        .add(highlight.div(opacity.max(.15))).mul(contactShade).add(glass);
      return vec4(mix(surface,white,foamMix),mix(opacity,float(1),foamMix).mul(film));
    }
    return vec4(mix(water, white, foam), mix(opacity, float(1), foam).mul(film));
  })();
  material.colorNode = layer("live");
  surfaces.set(material, { kind: "water", depth: vDepth, offset, current: currentVector, layer });
  const geometry = gridGeometry(n + 2 * apron, cell);
  const extend = outlets && extendWater(geometry, outlets, brim);
  // Pre-set conservative bounds covering both the apron and extended downstream rivers
  // (up to ~500 wu along south outlets) so Three skips the 83k+ vertex bounding scan without culling.
  if (outlets) {
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 100), 520);
  } else {
    const halfSpan = (n + 2 * apron) * cell * 0.5;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 30, 0), Math.ceil(Math.hypot(halfSpan, halfSpan, 40)));
  }
  const mesh = new THREE.Mesh(geometry, material);
  let landed = false;
  const updateOutlets = extend && ((depth: Float32Array, recorded?: Uint32Array) => {
    extend(depth, recorded);
    const bed = landed ? undefined : surveyed(outlets)?.bed;
    landed = true;
    const spray = bed && plungeMist(n, bed, depth, terrainTex, depthAt, precomputedFeet);
    if (spray) mesh.add(spray);
  });
  return Object.assign(mesh, { updateOutlets });
}
