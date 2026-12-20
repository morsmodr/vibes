import { basin } from "./place.ts";
import { bearing, elevation, pitch, warmth, wind as drift } from "./light.ts";
import * as THREE from "three/webgpu";
import { cameraPosition, cameraProjectionMatrix, modelViewMatrix, vec4, varying, float, fog, length, mix, normalize, positionLocal, positionWorld, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";

// A seamless bank of cloud, built once. Each octave wraps across both edges.
function cloudMap() {
  const size = 256;
  const sum = new Float32Array(size * size);
  // Keep the short wavelengths separately. Ground and water can reuse
  // the same sample without inheriting the four large cloud shapes.
  const fine = new Float32Array(size * size);
  let seed = 31;
  const ease = (v: number) => v * v * (3 - 2 * v);
  for (let period = 4, weight = 0.46; period <= 128; period *= 2, weight *= 0.56) {
    const grid = Float32Array.from({ length: period ** 2 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    });
    const at = (x: number, y: number) => grid[(y % period) * period + x % period];
    const { lerp } = THREE.MathUtils;
    for (let i = 0; i < sum.length; i++) {
      const u = (i % size) * period / size, v = Math.floor(i / size) * period / size;
      const x = Math.floor(u), y = Math.floor(v), f = ease(u - x);
      const octave = weight * lerp(lerp(at(x, y), at(x + 1, y), f),
        lerp(at(x, y + 1), at(x + 1, y + 1), f), ease(v - y));
      sum[i] += octave;
      if (period >= 16) fine[i] += octave - weight * 0.5;
    }
  }
  // Pack the periodic gradients alongside the height. The river samples
  // these at a much shorter wavelength to perturb both reflection axes.
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < sum.length; i++) {
    const x = i % size;
    const dx = sum[x ? i - 1 : i + size - 1] - sum[x < size - 1 ? i + 1 : i - size + 1];
    const dy = sum[(i + sum.length - size) % sum.length] - sum[(i + size) % sum.length];
    data[4 * i] = sum[i] * 255;
    data[4 * i + 1] = THREE.MathUtils.clamp(128 + 3100 * dx, 0, 255);
    data[4 * i + 2] = THREE.MathUtils.clamp(128 + 3100 * dy, 0, 255);
    data[4 * i + 3] = THREE.MathUtils.clamp(128 + fine[i] * 800, 0, 255);
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export const field = cloudMap();
export const clock = uniform(0);
export const storm = uniform(0);
export const clearing = uniform(0);
export const sunshine = storm.oneMinus().mul(clearing.mul(0.4).add(1));
export const lowSun = normalize(vec3(bearing, elevation, -1));
// Near cloud and its shadow move together. A slow change in the
// crosswind stops the light tracing the same straight path all year.
const wind = vec2(clock.mul(0.0033 * drift),
  clock.mul(-0.00083).add(clock.mul(0.117).sin().mul(0.006)));
function cloud(p: THREE.Node<"vec2">) {
  return texture(field, p.add(wind)).r.add(storm.mul(0.23)).sub(clearing.mul(0.05));
}

// Project the same gaps along the light path onto peaks and valley floor.
function cloudUV(point: THREE.Node<"vec3">) {
  const projected = point.xz.add(lowSun.xz.mul(float(95).sub(point.y).div(pitch)));
  return projected.div(360).add(vec2(0.145 - bearing * 0.37, (95 / pitch - 108) / 360 - 0.26));
}
const cover = cloud(cloudUV(positionWorld));
export const daylight = smoothstep(0.403, 0.538, cover).oneMinus();
const skylight = smoothstep(0.52, 0.75, cover).oneMinus().mul(storm);
const p = positionWorld;
// Preserve reflected light on the snow above the main cloud bank.
const snowLight = smoothstep(80, 142, p.y).mul(sunshine).mul(0.38);
export const groundLight = mix(basin ? vec3(0.143, 0.21, 0.49) : vec3(0.094, 0.205, 0.389),
  basin ? vec3(2.13, 1.138, 0.685) : vec3(1.87, 1.49, 1.04), daylight.mul(sunshine))
  .add(snowLight).add(skylight.mul(vec3(0.24, 0.28, 0.334)));

const pale = uniform(new THREE.Color());
const amber = basin ? vec3(1.86, 0.73, 0.22) : vec3(1.83, 1.08 - 0.29 * warmth, 0.4 - 0.18 * warmth);
// The upper deck sits far beyond the ridge. Intersect a world-space
// ray with a gently curved layer, rather than sliding a sky texture by the
// full camera offset. Keep the break aligned to the original valley light.
const curvature = 4100;
const base = 620;
const fromSun = Math.sqrt(elevation * elevation * curvature ** 2 + 2 * curvature * (base - 68)) - curvature * elevation;
const origin = vec3(10, 68, 156);
const opening = cloudUV(origin.add(lowSun.mul(182)));
const skyScale = (182 / 360) / fromSun;
const gapCentre = opening.add(cameraPosition.xz.sub(origin.xz).mul(skyScale));

function shell(ray: THREE.Node<"vec3">) {
  const slope = ray.y.max(-0.08).mul(curvature);
  const height = float(base).sub(cameraPosition.y).max(1);
  const distance = slope.mul(slope).add(height.mul(2 * curvature)).sqrt().sub(slope);
  return gapCentre.add(ray.xz.mul(distance).sub(lowSun.xz.mul(fromSun)).mul(skyScale));
}

function clearSky(ray: THREE.Node<"vec3">, radius: THREE.Node<"float">) {
  const blue = basin ? vec3(0.22, 0.31, 0.47) : vec3(0.078, 0.22, 0.43);
  const zenith = mix(blue, vec3(0.053, 0.087, 0.146), storm);
  const sky = mix(pale.rgb.mul(1.07), zenith, smoothstep(0.02, 0.42, ray.y));
  const glow = radius.mul(-4.6).exp().mul(sunshine);
  const disc = smoothstep(0.011, 0.018, radius).oneMinus();
  return mix(sky, amber, glow.min(1)).add(disc.add(radius.mul(-26).exp().mul(0.67)).mul(sunshine));
}

// One representative sample for the reflected sky and distant mist.
export function skyColor(ray: THREE.Node<"vec3">) {
  const radius = length(ray.sub(lowSun));
  const cover = cloud(shell(ray));
  const edge = smoothstep(-0.029, 0.16, ray.y);
  const shade = mix(smoothstep(0.04, 0.31, radius).mul(0.32), edge.mul(0.74).add(0.12), storm);
  const dim = smoothstep(0.52, 0.806, cover).mul(shade);
  return clearSky(ray, radius).mul(dim.oneMinus());
}

// Integrate back to front. The cloud core blocks the low sun, while
// shallower edges let warm light through to the shaded base.
function cloudBank(ray: THREE.Node<"vec3">) {
  const radius = length(ray.sub(lowSun));
  const sky = clearSky(ray, radius);
  const center = shell(ray).add(wind);
  const backlight = radius.mul(-3.2).exp();
  const gap = smoothstep(0.035, 0.221, radius).oneMinus().mul(sunshine);
  const detail = texture(field, center.mul(4.19).sub(wind.mul(0.54))).r.sub(0.5);
  const threshold = float(0.509).sub(storm.mul(0.072)).add(clearing.mul(0.043))
    .add(gap.mul(0.138)).sub(detail.mul(0.34));
  const scud = texture(field, center.mul(3.43).add(detail.mul(0.13)).sub(wind.mul(0.5))).a.sub(0.5);
  const shade = mix(basin ? vec3(0.192, 0.145, 0.166) : vec3(0.092, 0.135, 0.227),
    vec3(0.018, 0.03, 0.057), storm);
  const silver = mix(vec3(0.83, 0.845, 0.88), amber, backlight.mul(1.27).min(1));
  const light = mix(vec3(0.179, 0.225, 0.29), silver, sunshine.min(1));
  let colour = sky;
  for (let i = 0; i < 4; i++) {
    const h = 0.91 - i * 0.604;
    const uv = center.add(ray.xz.mul(h * 0.034)).add(wind.mul(h * 0.14));
    // The fine band rides with its layer, including when the eye moves.
    const layer = texture(field, uv);
    const flakes = layer.a.sub(0.5);
    const density = layer.r.add(flakes.mul(0.36)).add(scud.mul(0.21));
    const depth = density.sub(threshold).sub(h * h * 0.126);
    const alpha = smoothstep(-0.032, 0.074, depth).mul(0.82);
    const sunward = texture(field, uv.add(lowSun.xz.mul(0.041))).r;
    const penetration = threshold.sub(sunward).add(density.sub(sunward).mul(0.66));
    const rim = smoothstep(-0.11, 0.156, penetration.add(h * 0.067).add(scud.mul(0.18)));
    const shine = rim.mul(0.83).add(backlight.mul(0.34).mul(sunshine))
      .add(flakes.mul(0.25)).add(0.04).sub(depth.mul(0.28)).max(0);
    colour = mix(colour, shade.add(light.mul(shine)), alpha);
  }
  const lit = mix(sky, colour, smoothstep(-0.03, 0.162, ray.y).mul(0.89).add(0.11));
  // Preserve colour around the disc when a narrow display crops the sky.
  const excess = lit.sub(0.73).max(0);
  return lit.sub(excess).add(excess.div(excess.mul(2.7).add(1)));
}

export function atmosphere(scene: THREE.Scene, sky: THREE.Color) {
  pale.value = sky;
  // Draw at far depth after opaque ground. Hidden sky pixels never need
  // cloud integration. Keep the sky fixed to world directions as we orbit.
  const material = new THREE.NodeMaterial();
  material.side = THREE.BackSide;
  material.depthWrite = false;
  material.fog = false;
  const view = modelViewMatrix.mul(vec4(positionLocal, 0));
  const clip = cameraProjectionMatrix.mul(vec4(view.xyz, 1));
  material.vertexNode = clip.setZ(clip.w);
  material.colorNode = cloudBank(normalize(positionLocal));
  const dome = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  dome.frustumCulled = false;
  dome.renderOrder = 1000;
  scene.add(dome);
  const delta = positionWorld.sub(cameraPosition);
  const ray = normalize(delta);
  const distance = length(delta);
  const away = length(ray.sub(lowSun));
  // Sample illuminated air in front of the ridge. Nearby lines of sight
  // converge on the sun, so the openings fan out towards the valley floor.
  const fan = ray.x.sub(lowSun.x).div(lowSun.y.sub(ray.y).max(0.045)).add(0.19);
  // Let the strongest shafts land where the light reaches the terrain.
  // Project a sample partway along the actual sight line through the gap.
  const litAir = cameraPosition.add(delta.mul(0.76));
  const passage = varying(cloud(cloudUV(litAir)));
  const slit = cloud(gapCentre.add(vec2(fan.mul(0.28), 0)));
  const beams = smoothstep(0.325, 0.725, slit).oneMinus().mul(away.mul(-2.12).exp())
    .mul(smoothstep(0.38, 0.61, passage).mul(-0.67).add(1))
    .mul(smoothstep(0.01, 0.137, lowSun.y.sub(ray.y)))
    .mul(smoothstep(0.35, 1.24, fan.add(0.28).abs()).oneMinus())
    .mul(smoothstep(60, 200, distance)).mul(smoothstep(-0.3, 0.5, ray.z.negate()));
  // The lower vapour belongs to the valley. Use the actual air column
  // in front of that slope, so an orbit reveals the opposite side of it.
  const air = cameraPosition.add(ray.mul(distance.min(310)));
  const mist = cloud(air.xz.div(480).add(air.y.mul(0.003)).sub(wind.mul(0.61)));
  const vapour = smoothstep(0.51, 0.74, mist).mul(smoothstep(57, 173, distance))
    .mul(smoothstep(5, 49, air.y).oneMinus()).mul(0.13);
  // Cool vapour pools below the snow line. Keep summits clear of the
  // lower bank so that successive ridgelines separate even in backlight.
  const height = smoothstep(36, 145, positionWorld.y);
  // Looking down, the sight line crosses less of the dense valley air.
  const across = smoothstep(-0.95, -0.14, ray.y);
  const fogDistance = distance.mul(storm.mul(0.82).add(1)).mul(height.mul(-0.39).add(1))
    .mul(across.mul(0.45).add(0.55));
  const haze = smoothstep(151, 1080, fogDistance).pow(0.89);
  // Advect a descending rain curtain through the back of the valley.
  const shower = cloud(air.xz.div(290).add(vec2(clock.mul(0.005), air.y.mul(0.001).add(clock.mul(0.025)))));
  const curtain = smoothstep(0.61, 0.83, shower).mul(storm)
    .mul(smoothstep(146, 362, distance)).mul(0.56);
  const lowMist = smoothstep(0.22, 0.68, mist).mul(smoothstep(176, 418, distance))
    .mul(smoothstep(15, 75, positionWorld.y).oneMinus()).mul(across.mul(0.31).add(0.055));
  const light = sunshine.mul(beams.mul(0.66).add(away.mul(-9).exp().mul(0.31)));
  const airTint = mix(basin ? vec3(0.4, 0.48, 0.75) : vec3(0.5, 0.65, 0.87),
    vec3(0.94, 0.79, 0.64), sunshine.mul(away.mul(-3.1).exp()));
  const rainLight = pale.rgb.mul(airTint).mul(curtain.mul(0.91).add(1));
  // Fade distant ridge edges into their local sky, including storm fronts.
  const horizon = smoothstep(560, 1250, distance.mul(storm.mul(0.78).add(1)));
  const cool = mix(rainLight, skyColor(ray), horizon.max(smoothstep(-0.09, 0.049, ray.y).mul(storm.pow(4))));
  // Keep narrow shafts at pixel scale while interpolating the broader haze.
  // Carry the broad haze colour and opacity in one interpolated value.
  const bank = varying(vec4(cool, mix(haze, float(1), lowMist.add(curtain).add(vapour).min(1))));
  const veil = mix(bank.rgb, amber, light.mul(1.85).min(1));
  scene.fogNode = fog(veil, mix(bank.a, float(1), light.min(1)));
}
