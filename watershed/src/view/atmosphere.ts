import { air as sceneAir, cloudHeight, photographic } from "./scene.ts";
import { lightPalette, optics } from "./materials.ts";
import { cloudVelocity } from "./wind.ts";
import { tiles } from "./tiles.ts";
import { basin } from "./place.ts";
import { bearing, elevation, pitch, warmth } from "./light.ts";
import * as THREE from "three/webgpu";
import { cameraPosition, cameraProjectionMatrix, modelViewMatrix, vec4, varying, float, Fn, If, fog, length, mix, normalize, positionLocal, positionWorld, smoothstep, texture, uniform, vec2, vec3, output } from "three/tsl";
import { createSkyDomeCache } from "../engine/sky-cache.ts";

function pendingCloudMap() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 128;
    data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  const ready = tiles().then(({ cloud }) => {
    data.set(cloud);
    t.needsUpdate = true;
  });
  return { tile: t, ready };
}

const palette = lightPalette(basin);

const cloudEntry = pendingCloudMap();
export const field = cloudEntry.tile;
export const cloudFieldReady: Promise<void> = cloudEntry.ready;
export const clock = uniform(0);
export const storm = uniform(0);
export const clearing = uniform(0);
export const sunshine = storm.oneMinus().mul(clearing.mul(0.4).add(1));
// Keep the program identical across seeds. These are constant for a
// valley, but baking them into GLSL also specializes every lit material.
export const lowSun = uniform(new THREE.Vector3(bearing, elevation, -1).normalize());
const cloudOrigin = uniform(new THREE.Vector2(0.145 - bearing * 0.37, (95 / pitch - 108) / 360 - 0.26));
const wind = uniform(new THREE.Vector2());
const velocity = new THREE.Vector2();

// Integrate only the current step. Changing the weather must never move
// the sky by the entire time spent in the valley. Reflections, light shafts
// and shade all read the same displacement, even when the camera orbits.
export function advanceAtmosphere(dt: number) {
  wind.value.addScaledVector(cloudVelocity(clock.value + dt * .5, storm.value, velocity), dt);
  clock.value += dt;
}

function cloud(p: THREE.Node<"vec2">, projected = false) {
  const sample = texture(field, p.add(wind));
  // Soften the projected edge over a few valley units using the existing
  // mip chain. Retain the fine detail in the sky and its reflection.
  const density = projected ? sample.level(float(2)) : sample;
  return density.r.add(storm.mul(0.23)).sub(clearing.mul(0.05));
}

// Project the same gaps along the light path onto peaks and valley floor.
function cloudUV(point: THREE.Node<"vec3">) {
  const projected = point.xz.add(lowSun.xz.mul(float(cloudHeight).sub(point.y).div(pitch)));
  return projected.div(360).add(cloudOrigin);
}
// The noise tile's cells follow the map's axes, so a thresholded shadow had
// straight sides and square corners. Bend the lookup in two crossing swells,
// and give the shade the wide soft edge of a cloud far overhead.
const straight = cloudUV(positionWorld);
const turned = vec2(straight.x.mul(0.8).sub(straight.y.mul(0.6)), straight.x.mul(0.6).add(straight.y.mul(0.8)));
const bent = straight.add(vec2(
  turned.y.mul(14.3).sin().mul(0.045).add(turned.x.mul(31.7).add(1.3).sin().mul(0.017)),
  turned.x.mul(16.9).add(2.1).sin().mul(0.045).add(turned.y.mul(27.1).sin().mul(0.017))));
const cover = cloud(bent, true);
export const daylight = smoothstep(0.375, 0.572, cover).oneMinus();
// Under full cloud, only diffuse light varies. Let the thicker parts
// of the bank still cast a soft moving shade after direct sun is gone.
const skylight = smoothstep(0.45, 0.83, cover).oneMinus().mul(storm);
const p = positionWorld;
// Preserve reflected light on the snow above the main cloud bank.
const snowLight = smoothstep(80, 142, p.y).mul(sunshine).mul(0.38);
export const groundLight = mix(vec3(...palette.shade),
  vec3(...palette.sun), daylight.mul(sunshine))
  .add(snowLight).add(skylight.mul(vec3(0.24, 0.28, 0.334)));

const pale = uniform(new THREE.Color());
const amber = basin ? vec3(1.86, 0.73, 0.22) : uniform(new THREE.Vector3(1.83, 1.08 - 0.29 * warmth, 0.4 - 0.18 * warmth));
// The upper deck sits far beyond the ridge. Intersect a world-space
// ray with a gently curved layer, rather than sliding a sky texture by the
// full camera offset. Keep the break aligned to the original valley light.
const curvature = 4100;
const base = 620;
const fromSun = Math.sqrt(elevation * elevation * curvature ** 2 + 2 * curvature * (base - 68)) - curvature * elevation;
const origin = vec3(10, 68, 156);
const opening = cloudUV(origin.add(lowSun.mul(182)));
const skyScale = uniform((182 / 360) / fromSun);
const gapCentre = opening.add(cameraPosition.xz.sub(origin.xz).mul(skyScale));

function shell(ray: THREE.Node<"vec3">) {
  const slope = ray.y.max(-0.08).mul(curvature);
  const height = float(base).sub(cameraPosition.y).max(1);
  const distance = slope.mul(slope).add(height.mul(2 * curvature)).sqrt().sub(slope);
  return gapCentre.add(ray.xz.mul(distance).sub(lowSun.xz.mul(uniform(fromSun))).mul(skyScale));
}

function clearSky(ray: THREE.Node<"vec3">, radius: THREE.Node<"float">, includeDisc = true) {
  const blue = basin ? vec3(0.22, 0.31, 0.47) : vec3(0.078, 0.22, 0.43);
  const zenith = mix(blue, vec3(0.053, 0.087, 0.146), storm);
  const sky = mix(pale.rgb.mul(1.07), zenith, smoothstep(0.02, 0.42, ray.y));
  const glow = radius.mul(photographic ? -8.2 : -4.6).exp().mul(sunshine);
  const aureole = radius.mul(-26).exp().mul(0.67);
  if (!includeDisc) return mix(sky, amber, glow.min(1)).add(aureole.mul(sunshine));
  const disc = smoothstep(photographic ? 0.005 : 0.011, photographic ? 0.008 : 0.018, radius).oneMinus();
  return mix(sky, amber, glow.min(1)).add(disc.add(aureole).mul(sunshine));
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
function cloudBankLayers(ray: THREE.Node<"vec3">, includeDisc: boolean) {
  const radius = length(ray.sub(lowSun));
  const sky = clearSky(ray, radius, includeDisc);
  const center = shell(ray).add(wind);
  const backlight = radius.mul(-3.2).exp();
  const gap = smoothstep(0.035, 0.221, radius).oneMinus().mul(sunshine);
  const detail = texture(field, center.mul(4.19).sub(wind.mul(0.54))).r.sub(0.5);
  const threshold = float(photographic ? 0.455 : 0.509).sub(storm.mul(0.072)).add(clearing.mul(0.043))
    .add(gap.mul(0.138)).sub(detail.mul(0.34));
  const scud = texture(field, center.mul(3.43).add(detail.mul(0.13)).sub(wind.mul(0.5))).a.sub(0.5);
  const shade = mix(basin ? vec3(0.192, 0.145, 0.166) : vec3(0.092, 0.135, 0.227),
    vec3(0.018, 0.03, 0.057), storm);
  const silver = mix(vec3(0.83, 0.845, 0.88), amber, backlight.mul(1.27).min(1));
  const light = mix(vec3(0.179, 0.225, 0.29), silver, sunshine.min(1));
  let colour = sky;
  let trans: THREE.Node<"float"> = float(1);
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
    trans = trans.mul(alpha.oneMinus());
  }
  const coverBlend = smoothstep(-0.03, 0.162, ray.y).mul(0.89).add(0.11);
  const lit = mix(sky, colour, coverBlend);
  const discTrans = mix(float(1), trans, coverBlend);
  if (photographic) {
    // Keep the core bright and let the upper cloud bank go into shadow.
    const atten = mix(float(1), float(.52), smoothstep(.06, .32, radius));
    return vec4(lit.mul(atten), discTrans.mul(atten));
  }
  // Preserve colour around the disc when a narrow display crops the sky.
  const excess = lit.sub(0.73).max(0);
  return vec4(lit.sub(excess).add(excess.div(excess.mul(2.7).add(1))), discTrans);
}

function cloudBank(ray: THREE.Node<"vec3">) {
  return cloudBankLayers(ray, true).rgb;
}

/** Work out the haze at the corners of these surfaces and not at each pixel.
 *  For things small on screen and drawn many over each other. */
export function lightAir(scene: THREE.Scene, material: THREE.NodeMaterial) {
  const air = sceneAir.get(scene);
  if (!air) return;
  const veil = varying(air.veil);
  material.fog = false;
  material.outputNode = vec4(mix(output.rgb, veil.rgb, veil.a), output.a);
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
  const useSkyCache = !!scene.userData.quality?.cull;
  // Choose once when building the graph. The dome and the last layer of
  // haze must see the same sky, including cloud cover over the solar disc.
  let skyAlong: (dir: THREE.Node<"vec3">) => THREE.Node<"vec3"> = cloudBank;
  if (useSkyCache) {
    const skyCache = createSkyDomeCache((r) => cloudBankLayers(r, false));
    skyAlong = (dir) => {
      const lut = skyCache.sampleRay(dir);
      const radius = length(dir.sub(lowSun));
      const disc = smoothstep(photographic ? 0.005 : 0.011, photographic ? 0.008 : 0.018, radius).oneMinus();
      return lut.rgb.add(disc.mul(lut.a).mul(sunshine));
    };
    const cachedSun = lowSun.value.clone();
    scene.userData.updateSky = (renderer: THREE.WebGPURenderer, camera: THREE.Camera, cinematic = false, flying = false) => {
      if (!cachedSun.equals(lowSun.value)) {
        cachedSun.copy(lowSun.value);
        skyCache.invalidate();
      }
      return skyCache.update(renderer, clock.value, storm.value, clearing.value, sky, camera.position, cinematic, flying);
    };
    scene.userData.compileSky = (renderer: THREE.WebGPURenderer) => skyCache.compile(renderer);
    scene.userData.invalidateSky = () => skyCache.invalidate();
    scene.userData.disposeSky = () => skyCache.dispose();
  }
  material.colorNode = skyAlong(normalize(positionLocal));
  const dome = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  dome.frustumCulled = false;
  dome.renderOrder = 1000;
  scene.userData.skyDome = dome;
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
  // The lower vapour belongs to the valley. Use the actual air column
  // in front of that slope, so an orbit reveals the opposite side of it.
  const air = cameraPosition.add(ray.mul(distance.min(310)));
  const mist = cloud(air.xz.div(480).add(air.y.mul(0.003)).sub(wind.mul(0.61)));
  // Pack the two low-frequency cloud-shaft factors into one vertex varying so
  // mist stays out of the fragment shader without adding an interpolator slot.
  const shafts = varying(vec2(
    cloud(cloudUV(litAir)),
    photographic ? smoothstep(.32, .72, mist).mul(.32).add(.17) : float(.66),
  ));
  const passage = shafts.x;
  const scatter = shafts.y;
  const beams = Fn(() => {
    const out = float(0).toVar();
    // Uniform-conditioned guard: zero SIMD divergence; skips fragment sun-beam tap in full storms.
    If(sunshine.greaterThan(0.002), () => {
      const slit = cloud(gapCentre.add(vec2(fan.mul(0.28), 0)));
      out.assign(
        smoothstep(0.325, 0.725, slit).oneMinus().mul(away.mul(-2.12).exp())
          .mul(smoothstep(0.38, 0.61, passage).mul(-0.67).add(1))
          .mul(smoothstep(0.01, 0.137, lowSun.y.sub(ray.y)))
          .mul(smoothstep(0.35, 1.24, fan.add(0.28).abs()).oneMinus())
          .mul(smoothstep(60, 200, distance)).mul(smoothstep(-0.3, 0.5, ray.z.negate())),
      );
    });
    return out;
  })();
  const vapour = smoothstep(0.51, 0.74, mist).mul(smoothstep(57, 173, distance))
    .mul(smoothstep(5, 49, air.y).oneMinus()).mul(0.13);
  // Cool vapour pools below the snow line. Keep summits clear of the
  // lower bank so that successive ridgelines separate even in backlight.
  const height = smoothstep(36, 145, positionWorld.y);
  // Looking down, the sight line crosses less of the dense valley air.
  const across = smoothstep(-0.95, -0.14, ray.y);
  const fogDistance = distance.mul(storm.mul(0.82).add(1)).mul(height.mul(-0.39).add(1))
    .mul(across.mul(0.45).add(0.55));
  const haze = smoothstep(optics.hazeNear, optics.hazeFar, fogDistance).pow(optics.hazePower);
  // Advect a descending rain curtain through the back of the valley (skipped when dry).
  const curtain = Fn(() => {
    const out = float(0).toVar();
    If(storm.greaterThan(0.002), () => {
      const shower = cloud(air.xz.div(290).add(wind.mul(1.5)).add(vec2(0, air.y.mul(0.001).add(clock.mul(0.025)))));
      out.assign(smoothstep(0.61, 0.83, shower).mul(storm)
        .mul(smoothstep(146, 362, distance)).mul(0.56));
    });
    return out;
  })();
  const lowMist = smoothstep(0.22, 0.68, mist).mul(smoothstep(176, 418, distance))
    .mul(smoothstep(15, 75, positionWorld.y).oneMinus()).mul(across.mul(0.31).add(0.055));
  // Break up the fan along the line of sight using the moving mist field.
  const light = sunshine.mul(beams.mul(scatter).add(away.mul(-9).exp().mul(0.31)));
  const airTint = mix(basin ? vec3(0.4, 0.48, 0.75) : vec3(0.5, 0.65, 0.87),
    vec3(0.94, 0.79, 0.64), sunshine.mul(away.mul(-3.1).exp()));
  const rainLight = pale.rgb.mul(airTint).mul(photographic ? .69 : 1).mul(curtain.mul(0.91).add(1));
  // Fade distant ridge edges into their local sky, including storm fronts.
  const horizon = smoothstep(560, 1250, distance.mul(storm.mul(0.78).add(1)));
  const cool = mix(rainLight, skyColor(ray), horizon.max(smoothstep(-0.09, 0.049, ray.y).mul(storm.pow(4))));
  // Keep narrow shafts at pixel scale while interpolating the broader haze.
  // Carry the broad haze colour and opacity in one interpolated value.
  const bank = varying(vec4(cool, mix(haze, float(1), lowMist.add(curtain).add(vapour).min(1))));
  // Retain separation on lower slopes without darkening peaks, storms or
  // raking sunlight. Finish the transition before the outer mesh ends.
  const foothill = smoothstep(325, 645, distance).mul(height.oneMinus())
    .mul(smoothstep(0.035, 0.23, away)).mul(storm.oneMinus());
  const diffuse = bank.rgb.mul(foothill.mul(-0.32).add(1));
  const tint = mix(diffuse, amber, light.mul(1.85).min(1));
  const opacity = mix(bank.a, float(1), light.min(1));
  // Only the outer ranges reach the sky. Select at shader construction
  // so playable Basin terrain stays within its 16 fragment textures.
  const veil = Fn((builder) => {
    const local = vec4(tint, opacity);
    if (!builder.geometry.userData.horizon) return local;
    if (!useSkyCache) return mix(local, vec4(skyAlong(ray), 1), smoothstep(625, 1100, distance));
    // Guard cached LUT sampling (uses explicit level(0)) so near/mid ranges skip atan2/sqrt/tap.
    const out = local.toVar();
    If(distance.greaterThan(625), () => {
      out.assign(mix(local, vec4(skyAlong(ray), 1), smoothstep(625, 1100, distance)));
    });
    return out;
  })();
  scene.fogNode = fog(veil.rgb, veil.a);
  sceneAir.set(scene, { veil, dome });
}
