// Cached Hemisphere Sky-Dome LUT for WebGPU gameplay.
//
// Evaluates atmosphere.ts's 10-tap 4-layer volumetric cloudBank() raymarch into a
// compact 768x384 RGBA16F hemisphere lookup table only when time, weather, or
// camera position shifts noticeably (0 ms on stationary frames).
//
// Uses nonlinear elevation encoding v = sqrt(clamp((ray.y + 0.08) / 1.08, 0, 1))
// to concentrate angular precision near the horizon and low solar disc.

import * as THREE from "three/webgpu";
import { atan, clamp, cos, float, positionLocal, sin, sqrt, texture, vec2, vec3, vec4 } from "three/tsl";

export const SKY_LUT_WIDTH = 1024;
export const SKY_LUT_HEIGHT = 512;

export interface SkyDomeCache {
  readonly target: THREE.RenderTarget;
  invalidate(): void;
  compile(renderer: THREE.WebGPURenderer): Promise<void>;
  update(
    renderer: THREE.WebGPURenderer,
    clockVal: number,
    stormVal: number,
    clearingVal: number,
    skyColor: THREE.Color,
    cameraPos: THREE.Vector3,
    cinematic?: boolean,
    flying?: boolean,
  ): boolean;
  sampleRay(ray: THREE.Node<"vec3">): THREE.Node<"vec4">;
  dispose(): void;
}

export function createSkyDomeCache(
  evalSky: (ray: THREE.Node<"vec3">) => THREE.Node<"vec4">,
): SkyDomeCache {
  const target = new THREE.RenderTarget(SKY_LUT_WIDTH, SKY_LUT_HEIGHT, {
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
  });
  target.texture.wrapS = THREE.RepeatWrapping;
  target.texture.wrapT = THREE.ClampToEdgeWrapping;

  const bakeScene = new THREE.Scene();
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const u = positionLocal.x.mul(0.5).add(0.5);
  const v = float(0.5).sub(positionLocal.y.mul(0.5));
  const az = u.mul(Math.PI * 2).sub(Math.PI);
  const sinEl = v.mul(v).mul(1.08).sub(0.08).clamp(-0.08, 1.0);
  const cosEl = sqrt(float(1).sub(sinEl.mul(sinEl)).max(0));
  const ray = vec3(cosEl.mul(cos(az)), sinEl, cosEl.mul(sin(az)));

  const bakeMat = new THREE.NodeMaterial();
  bakeMat.fog = false;
  bakeMat.depthTest = false;
  bakeMat.depthWrite = false;
  bakeMat.vertexNode = vec4(positionLocal.x, positionLocal.y, 0, 1);
  bakeMat.fragmentNode = evalSky(ray);

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat);
  quad.frustumCulled = false;
  bakeScene.add(quad);

  let hasBaked = false;
  let lastClock = NaN;
  let lastStorm = NaN;
  let lastClearing = NaN;
  let lastR = NaN, lastG = NaN, lastB = NaN;
  let lastCamX = NaN, lastCamY = NaN, lastCamZ = NaN;

  function invalidate() {
    hasBaked = false;
  }

  async function compile(renderer: THREE.WebGPURenderer) {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap.enabled;
    const prevDepth = renderer.depth;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    // Match target's depthBuffer: false so Three r187 compileAsync caches the exact d:none pipeline.
    renderer.depth = false;
    try {
      renderer.setRenderTarget(target);
      await renderer.compileAsync(bakeScene, bakeCam);
    } finally {
      renderer.depth = prevDepth;
      renderer.shadowMap.enabled = prevShadow;
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  }

  function update(
    renderer: THREE.WebGPURenderer,
    clockVal: number,
    stormVal: number,
    clearingVal: number,
    skyColor: THREE.Color,
    cameraPos: THREE.Vector3,
    cinematic = false,
    flying = false,
  ): boolean {
    const camShiftSq =
      (cameraPos.x - lastCamX) ** 2 +
      (cameraPos.y - lastCamY) ** 2 +
      (cameraPos.z - lastCamZ) ** 2;
    const clockEps = cinematic ? 0.2 : 0.35;
    // Loosen camera re-bake shift during rapid descent glide (40 wu) while keeping 25 wu once landed.
    const camShiftLimit = !flying && cinematic ? 625 : 1600;
    const dirty =
      !hasBaked ||
      Math.abs(clockVal - lastClock) > clockEps ||
      Math.abs(stormVal - lastStorm) > 0.002 ||
      Math.abs(clearingVal - lastClearing) > 0.002 ||
      Math.abs(skyColor.r - lastR) > 0.002 ||
      Math.abs(skyColor.g - lastG) > 0.002 ||
      Math.abs(skyColor.b - lastB) > 0.002 ||
      camShiftSq > camShiftLimit;

    if (!dirty) return false;

    // Copy real camera position so cameraPosition inside evalSky(ray) matches exact cloud parallax.
    bakeCam.position.copy(cameraPos);
    bakeCam.updateMatrixWorld();

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap.enabled;

    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    try {
      renderer.setRenderTarget(target);
      renderer.render(bakeScene, bakeCam);
    } finally {
      renderer.shadowMap.enabled = prevShadow;
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }

    hasBaked = true;
    lastClock = clockVal;
    lastStorm = stormVal;
    lastClearing = clearingVal;
    lastR = skyColor.r;
    lastG = skyColor.g;
    lastB = skyColor.b;
    lastCamX = cameraPos.x;
    lastCamY = cameraPos.y;
    lastCamZ = cameraPos.z;
    return true;
  }

  function sampleRay(dir: THREE.Node<"vec3">): THREE.Node<"vec4"> {
    const uCoord = atan(dir.z, dir.x).add(Math.PI).div(Math.PI * 2);
    const t = clamp(dir.y.add(0.08).div(1.08), 0, 1);
    const vCoord = sqrt(t);
    // LUT has 1 mip level (generateMipmaps: false); explicit level(0) emits textureSampleLevel
    // so callers can safely evaluate skyAlong inside non-uniform distance guards.
    return texture(target.texture, vec2(uCoord, vCoord)).level(float(0));
  }

  function dispose() {
    target.dispose();
    quad.geometry.dispose();
    bakeMat.dispose();
  }

  return { target, invalidate, compile, update, sampleRay, dispose };
}
