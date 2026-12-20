import * as THREE from "three/webgpu";
import { cameraPosition, float, fog, length, mix, normalize, positionLocal, positionWorld, screenUV, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";

// A seamless bank of cloud, built once. Each octave wraps across both edges.
function cloudMap() {
  const size = 256;
  const sum = new Float32Array(size * size);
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
      sum[i] += weight * lerp(lerp(at(x, y), at(x + 1, y), f),
        lerp(at(x, y + 1), at(x + 1, y + 1), f), ease(v - y));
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
    data[4 * i + 3] = 255;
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
export const lowSun = vec3(0.055, 0.056, -0.997);
const wind = vec2(0.003, -0.001).mul(clock);
function cloud(p: THREE.Node<"vec2">) {
  return texture(field, p.add(wind)).r.add(storm.mul(0.23)).sub(clearing.mul(0.05));
}

// Project the same gaps along the light path onto peaks and valley floor.
function cloudUV(point: THREE.Node<"vec3">) {
  return point.xz.add(lowSun.xz.mul(float(95).sub(point.y).div(0.88))).div(360).add(vec2(0.13, -0.26));
}
export const daylight = smoothstep(0.421, 0.575, cloud(cloudUV(positionWorld))).oneMinus();
const p = positionWorld;
// Preserve reflected light on the snow above the main cloud bank.
const snowLight = smoothstep(80, 142, p.y).mul(sunshine).mul(0.38);
export const groundLight = mix(vec3(0.142, 0.302, 0.475), vec3(1.54, 1.33, 0.94), daylight.mul(sunshine))
  .add(snowLight);

const pale = uniform(new THREE.Color());
const amber = vec3(1.47, 0.92, 0.35);
// Anchor the sun break to the same light column as the working ground.
const gapCentre = cloudUV(cameraPosition.add(lowSun.mul(182)));

export function skyColor(direction: THREE.Node<"vec3">) {
  const cover = cloud(direction.xy.sub(lowSun.xy).mul(vec2(1.45, 2.4)).add(gapCentre)).sub(storm.mul(0.23));
  const opening = smoothstep(0.31, 0.65, cover).oneMinus();
  const radius = length(direction.sub(lowSun));
  const halo = sunshine.mul(radius.mul(-4.3).exp().mul(opening.mul(0.32).add(0.79)));
  const disc = smoothstep(0.009, 0.016, radius).oneMinus();
  const sky = pale.mul(opening.mul(0.68).add(0.64));
  return mix(sky, amber, halo).add(disc.add(radius.mul(-30).exp().mul(0.45)).mul(sunshine));
}

export function atmosphere(scene: THREE.Scene, sky: THREE.Color) {
  pale.value = sky;
  scene.backgroundNode = skyColor(normalize(positionLocal));
  const delta = positionWorld.sub(cameraPosition);
  const ray = normalize(delta);
  const distance = length(delta);
  const away = length(ray.sub(lowSun));
  // Sample illuminated air in front of the ridge. Nearby lines of sight
  // converge on the sun, so the openings fan out towards the valley floor.
  const fan = ray.x.sub(lowSun.x).div(lowSun.y.sub(ray.y).max(0.045)).add(0.19);
  const slit = cloud(gapCentre.add(vec2(fan.mul(0.35), 0)));
  const beams = smoothstep(0.32, 0.75, slit).oneMinus().mul(away.mul(-2.1).exp())
    .mul(smoothstep(0.01, 0.137, lowSun.y.sub(ray.y)))
    .mul(smoothstep(0.35, 1.24, fan.add(0.28).abs()).oneMinus())
    .mul(smoothstep(60, 200, distance)).mul(smoothstep(-0.3, 0.5, ray.z.negate()));
  const fringe = smoothstep(0.34, 0.69, length(screenUV.sub(0.5)));
  const mist = cloud(ray.xy.mul(vec2(0.7, 1.9)).add(cameraPosition.xz.div(410)));
  const vapour = smoothstep(0.4, 0.68, mist).mul(fringe).mul(0.46).mul(smoothstep(39, 138, distance));
  // Cool vapour pools below the snow line. Keep summits clear of the
  // lower bank so that successive ridgelines separate even in backlight.
  const height = smoothstep(36, 145, positionWorld.y);
  const fogDistance = distance.mul(storm.mul(0.65).add(1)).mul(height.mul(-0.31).add(1));
  const haze = smoothstep(106, 1010, fogDistance).pow(0.78);
  // Advect a descending rain curtain through the back of the valley.
  const shower = cloud(ray.xy.mul(vec2(1.28, 0.31)).add(vec2(clock.mul(0.005), clock.mul(0.025))));
  const curtain = smoothstep(0.57, 0.85, shower).mul(storm)
    .mul(smoothstep(165, 375, distance)).mul(0.39);
  const lowMist = smoothstep(0.22, 0.68, mist).mul(smoothstep(215, 445, distance))
    .mul(smoothstep(15, 75, positionWorld.y).oneMinus()).mul(0.39);
  const light = sunshine.mul(beams.mul(0.49).add(away.mul(-7).exp().mul(0.31)));
  const rainLight = pale.rgb.mul(vec3(0.78, 0.86, 0.9)).mul(curtain.mul(0.65).add(1));
  const cool = mix(rainLight, skyColor(ray), smoothstep(-0.04, 0.105, ray.y).mul(storm.pow(4)));
  const veil = mix(cool, amber, light.mul(1.85).min(1));
  scene.fogNode = fog(veil, mix(haze, float(1), vapour.add(lowMist).add(curtain).add(light).min(1)));
}
