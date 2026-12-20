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
  const t = new THREE.DataTexture(Uint8Array.from(sum, v => v * 255), size, size, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const field = cloudMap();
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
function gap(p: THREE.Node<"vec3">) {
  const q = p.xz.add(vec2(0.27, -0.85).mul(float(95).sub(p.y)));
  return smoothstep(0.35, 0.59, cloud(q.div(360))).oneMinus();
}

export const daylight = gap(positionWorld);
export const groundLight = mix(vec3(0.44, 0.6, 0.71), vec3(1.2, 1.13, 0.96), daylight.mul(sunshine));

const pale = uniform(new THREE.Color());
const amber = vec3(1.28, 0.94, 0.48);
const gapCentre = vec2(0.18, 0.48);

export function skyColor(direction: THREE.Node<"vec3">) {
  const cover = cloud(direction.xy.sub(lowSun.xy).mul(1.45, 2.4).add(gapCentre)).sub(storm.mul(0.17));
  const opening = smoothstep(0.31, 0.65, cover).oneMinus();
  const radius = length(direction.sub(lowSun));
  const halo = sunshine.mul(radius.mul(-5).exp().mul(opening.mul(0.32).add(0.79)));
  return mix(pale.mul(opening.mul(0.32).add(0.84)), amber, halo)
    .add(radius.mul(-45).exp().mul(0.68).mul(sunshine));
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
  const fan = ray.x.sub(lowSun.x).div(lowSun.y.sub(ray.y).max(0.045));
  const slit = cloud(gapCentre.add(vec2(fan.mul(0.42), 0)));
  const beams = smoothstep(0.26, 0.62, slit).oneMinus().mul(away.mul(-2.45).exp())
    .mul(smoothstep(0.01, 0.137, lowSun.y.sub(ray.y)))
    .mul(smoothstep(0.35, 1.24, fan.add(0.28).abs()).oneMinus())
    .mul(smoothstep(60, 200, distance)).mul(smoothstep(-0.3, 0.5, ray.z.negate()));
  const fringe = smoothstep(0.34, 0.69, length(screenUV.sub(0.5)));
  const mist = cloud(ray.xy.mul(0.7, 1.9).add(cameraPosition.xz.div(410)));
  const vapour = smoothstep(0.4, 0.68, mist).mul(fringe).mul(0.55);
  const haze = smoothstep(94, 1030, distance.mul(storm.mul(0.76).add(1))).pow(0.76);
  const light = sunshine.mul(beams.mul(0.44).add(away.mul(-7).exp().mul(0.37)));
  const veil = mix(pale.mul(0.84), amber, light.mul(1.67).min(1));
  scene.fogNode = fog(veil, mix(haze, float(1), vapour.add(light).min(1)));
}
