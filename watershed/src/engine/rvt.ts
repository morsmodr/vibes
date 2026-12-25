// Runtime Virtual Texturing (RVT) / Clipmap Terrain Surface Cache for WebGPU gameplay.
//
// Evaluates Watershed's heavy 38-tap PBR procedural/triplanar ground() + strata() + topsoil()
// shader ONCE into mipmapped RGBA8 world-space caches:
//   - albedoTarget: RGB = sqrt(pigment * 0.25) [0..4.0 HDR-safe], A = roughness
//   - normalTarget: RGB = normalDelta * 0.5 + 0.5 (worldNormal - wallNormal), A = ao (pores)
//
// Incrementally re-bakes dirty rects (terrain edits, moving flood margin) via per-target
// hardware scissor clipping. At runtime, rolling slopes and distant mountain ranges shade in
// just 2 RVT taps + live groundLight cloud shadows + live wallNormal faceted ridges + live shadows.

import * as THREE from "three/webgpu";
import { EarthMaterial } from "./earth.ts";
import { dFdx, dFdy, dot, float, Fn, If, mat4, mix, normalWorldGeometry, outputStruct, positionWorld, smoothstep, texture, transformNormalToView, uv, vec2, vec3, vec4, normalize } from "three/tsl";
import { groundLight, storm } from "../view/atmosphere.ts";
import { computeWallNormal } from "../view/ground.ts";
import { active as raking, look as R } from "../view/high-water/preview.ts";
import { basin, integrated } from "../view/place.ts";
import { photographic } from "../view/quality.ts";
import { occlusion } from "../view/studyMode.ts";
import { surfaceRecipe } from "../view/sunbreak.ts";
import { habitat } from "../view/topsoil.ts";

/** Applies film/scene/trial.js surfaceRecipe dynamic indirect skylight & shaded bounce lift (0 extra textures). */
function applySurfaceLighting(incident: THREE.Node<"vec3">) {
  if (!photographic) return incident;
  const p = positionWorld, n = normalWorldGeometry;
  const steep = smoothstep(0.08, 0.57, n.y.oneMinus()).mul(smoothstep(4, 17, p.y));
  const indirect = vec3(0.72, 0.81, 0.98).mul(surfaceRecipe.fill).mul(steep.mul(0.6).add(0.4));
  const dusk = smoothstep(0.04, 0.8, dot(incident, vec3(0.2126, 0.7152, 0.0722))).oneMinus();
  const bounceLight = vec3(0.95, 0.83, 0.78).mul(surfaceRecipe.bounce).mul(dusk);
  return incident.add(indirect).add(bounceLight);
}

export interface RvtLayer {
  readonly halfExtent: number;
  readonly resolution: number;
  readonly target: THREE.RenderTarget;
  readonly albedoTexture: THREE.Texture;
  readonly normalTexture: THREE.Texture;
  dirtyFull: boolean;
  dirtyRect: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
}

export interface TerrainRvtCache {
  readonly layers: readonly RvtLayer[];
  invalidate(worldRect?: { minX: number; maxX: number; minZ: number; maxZ: number }): void;
  compileBake(
    renderer: THREE.WebGPURenderer,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
    fillerMesh?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial },
  ): Promise<void>;
  bakePending(
    renderer: THREE.WebGPURenderer,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
    prepareFullMesh?: () => void,
    fillerMesh?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial; prepare?: () => void },
    maxLayers?: number,
  ): number;
  dispose(): void;
}

function makeRvtMrtTarget(resolution: number): THREE.RenderTarget {
  const rt = new THREE.RenderTarget(resolution, resolution, {
    count: 2,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
  });
  for (const tex of rt.textures) {
    tex.anisotropy = 8;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  return rt;
}

export function createTerrainRvtCache(
  specs: ReadonlyArray<{ halfExtent: number; resolution: number }>,
): TerrainRvtCache {
  const layers: RvtLayer[] = specs.map(({ halfExtent, resolution }) => {
    const target = makeRvtMrtTarget(resolution);
    return {
      halfExtent,
      resolution,
      target,
      albedoTexture: target.textures[0],
      normalTexture: target.textures[1],
      dirtyFull: true,
      dirtyRect: null,
    };
  });

  const bakeScene = new THREE.Scene();
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000);
  orthoCam.position.set(0, 600, 0);
  orthoCam.up.set(0, 0, -1);
  orthoCam.lookAt(0, 0, 0);
  orthoCam.updateMatrixWorld();

  const clearNeutral = new THREE.Color(0.5, 0.5, 0.5);
  const savedClear = new THREE.Color();

  // Persistent proxy meshes reused across bakes to avoid WebGPU RenderObject/BindGroup churn.
  const placeholderGeo = new THREE.BufferGeometry();
  const placeholderMat = new THREE.NodeMaterial();
  const proxy = new THREE.Mesh(placeholderGeo, placeholderMat);
  proxy.frustumCulled = false;
  proxy.matrixAutoUpdate = false;
  const fillerProxy = new THREE.Mesh(placeholderGeo, placeholderMat);
  fillerProxy.frustumCulled = false;
  fillerProxy.matrixAutoUpdate = false;
  fillerProxy.visible = false;
  bakeScene.add(proxy, fillerProxy);

  function invalidate(worldRect?: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    for (const layer of layers) {
      if (!worldRect) {
        layer.dirtyFull = true;
        layer.dirtyRect = null;
        continue;
      }
      if (layer.dirtyFull) continue;
      if (
        worldRect.maxX < -layer.halfExtent ||
        worldRect.minX > layer.halfExtent ||
        worldRect.maxZ < -layer.halfExtent ||
        worldRect.minZ > layer.halfExtent
      ) {
        continue;
      }
      if (!layer.dirtyRect) {
        layer.dirtyRect = { ...worldRect };
      } else {
        layer.dirtyRect.minX = Math.min(layer.dirtyRect.minX, worldRect.minX);
        layer.dirtyRect.maxX = Math.max(layer.dirtyRect.maxX, worldRect.maxX);
        layer.dirtyRect.minZ = Math.min(layer.dirtyRect.minZ, worldRect.minZ);
        layer.dirtyRect.maxZ = Math.max(layer.dirtyRect.maxZ, worldRect.maxZ);
      }
    }
  }

  async function compileBake(
    renderer: THREE.WebGPURenderer,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
    fillerMesh?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial },
  ): Promise<void> {
    if (!layers.length) return;
    const prevTarget = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.enabled;
    proxy.geometry = mesh.geometry;
    proxy.material = bakeMat;
    proxy.matrix.copy(mesh.matrixWorld);
    proxy.matrixWorld.copy(mesh.matrixWorld);
    if (fillerMesh) {
      fillerProxy.visible = true;
      fillerProxy.geometry = fillerMesh.mesh.geometry;
      fillerProxy.material = fillerMesh.bakeMat;
      fillerProxy.matrix.copy(fillerMesh.mesh.matrixWorld);
      fillerProxy.matrixWorld.copy(fillerMesh.mesh.matrixWorld);
    } else {
      fillerProxy.visible = false;
    }
    const prevDepth = renderer.depth;
    renderer.shadowMap.enabled = false;
    // Match target's depthBuffer: false so Three r187 compileAsync caches the exact d:none pipeline.
    renderer.depth = false;
    try {
      renderer.setRenderTarget(layers[0].target);
      await renderer.compileAsync(bakeScene, orthoCam);
    } finally {
      renderer.depth = prevDepth;
      renderer.shadowMap.enabled = prevShadow;
      renderer.setRenderTarget(prevTarget);
    }
  }

  function bakePending(
    renderer: THREE.WebGPURenderer,
    mesh: THREE.Mesh,
    bakeMat: THREE.NodeMaterial,
    prepareFullMesh?: () => void,
    fillerMesh?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial; prepare?: () => void },
    maxLayers = Infinity,
  ): number {
    const anyDirty = layers.some((l) => l.dirtyFull || l.dirtyRect !== null);
    if (!anyDirty) return 0;

    prepareFullMesh?.();
    fillerMesh?.prepare?.();

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap.enabled;
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(savedClear);

    proxy.geometry = mesh.geometry;
    proxy.material = bakeMat;
    proxy.matrix.copy(mesh.matrixWorld);
    proxy.matrixWorld.copy(mesh.matrixWorld);

    if (fillerMesh) {
      fillerProxy.visible = true;
      fillerProxy.geometry = fillerMesh.mesh.geometry;
      fillerProxy.material = fillerMesh.bakeMat;
      fillerProxy.matrix.copy(fillerMesh.mesh.matrixWorld);
      fillerProxy.matrixWorld.copy(fillerMesh.mesh.matrixWorld);
    } else {
      fillerProxy.visible = false;
    }

    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;

    let bakedCount = 0;
    try {
      for (const layer of layers) {
        if (bakedCount >= maxLayers) break;
        if (!layer.dirtyFull && !layer.dirtyRect) continue;
        const h = layer.halfExtent;
        const res = layer.resolution;
        orthoCam.left = -h;
        orthoCam.right = h;
        orthoCam.top = h;
        orthoCam.bottom = -h;
        orthoCam.updateProjectionMatrix();

        // WebGPURenderer reads scissor/scissorTest from the active RenderTarget itself.
        const useScissor = !layer.dirtyFull && layer.dirtyRect !== null;
        if (useScissor && layer.dirtyRect) {
          const pad = 12;
          const span = 2 * h;
          const x0 = Math.max(0, Math.floor(((layer.dirtyRect.minX + h) / span) * res) - pad);
          const x1 = Math.min(res, Math.ceil(((layer.dirtyRect.maxX + h) / span) * res) + pad);
          const y0 = Math.max(0, Math.floor(((layer.dirtyRect.minZ + h) / span) * res) - pad);
          const y1 = Math.min(res, Math.ceil(((layer.dirtyRect.maxZ + h) / span) * res) + pad);
          const sw = Math.max(1, x1 - x0);
          const sh = Math.max(1, y1 - y0);
          layer.target.scissorTest = true;
          layer.target.scissor.set(x0, y0, sw, sh);
        } else {
          layer.target.scissorTest = false;
        }

        // Single-pass MRT bake: attachment 0 = sqrt(pigment * 0.25) + roughness,
        // attachment 1 = normalDelta * 0.5 + 0.5 + pores (ao).
        renderer.setRenderTarget(layer.target);
        renderer.setClearColor(clearNeutral, 1.0);
        if (!useScissor) renderer.clear(true, false, false);
        renderer.render(bakeScene, orthoCam);

        layer.target.scissorTest = false;
        layer.dirtyFull = false;
        layer.dirtyRect = null;
        bakedCount++;
      }
    } finally {
      for (const layer of layers) {
        layer.target.scissorTest = false;
      }
      renderer.shadowMap.enabled = prevShadow;
      renderer.setClearColor(savedClear, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }

    return bakedCount;
  }

  function dispose() {
    for (const layer of layers) {
      layer.target.dispose();
    }
    placeholderGeo.dispose();
    placeholderMat.dispose();
  }

  return { layers, invalidate, compileBake, bakePending, dispose };
}

/**
 * Runtime PBR RVT material for rolling slopes of the playable valley.
 * Replaces 38 texture fetches with 2 mipmapped RVT lookups + live wetness + live groundLight + live bounce.
 */
export function createPlayableRvtMaterial(
  cache: TerrainRvtCache,
  liveWet: THREE.Node<"float">,
): THREE.MeshStandardNodeMaterial {
  const layer = cache.layers[0];
  const half = layer.halfExtent;
  const invSpan = 1 / (2 * half);

  const p = positionWorld;
  const rvtUV = vec2(p.x.add(half).mul(invSpan), p.z.add(half).mul(invSpan));
  const albedoSample = texture(layer.albedoTexture, rvtUV);
  const normalSample = texture(layer.normalTexture, rvtUV);

  const rockMask = smoothstep(0.08, 0.35, normalWorldGeometry.y.oneMinus());
  const stormMul = mix(float(1), storm.mul(-0.32).add(1), rockMask);
  const pigment = albedoSample.rgb.mul(albedoSample.rgb).mul(4.0).mul(liveWet.mul(-0.47).add(1)).mul(stormMul);
  const roughness = mix(albedoSample.a.max(0.32), float(0.42), liveWet.max(rockMask.mul(storm)).mul(0.81)).max(0.32);
  const pores = normalSample.a.max(0.35);

  const wallNormal = computeWallNormal();
  const normalDelta = normalSample.rgb.mul(2.0).sub(1.0);
  const finalNormal = normalize(wallNormal.add(normalDelta));

  const incident = applySurfaceLighting(basin ? groundLight.mul(vec3(0.81, 0.96, 1.13)) : groundLight);
  const baseApprox = pigment.div(pores.mul(0.52).add(0.48));
  let bounce: THREE.Node<"vec3"> = vec3(0);
  if (occlusion) {
    const border = uv().sub(0.5).abs();
    const edge = integrated ? smoothstep(0.445, 0.5, border.x.max(border.y)).oneMinus() : float(1);
    const siteR = texture(habitat, p.xz.div(256).add(0.5)).r;
    bounce = baseApprox
      .mul(basin ? vec3(0.16, 0.075, 0.043) : vec3(0.046, 0.063, 0.080))
      .mul(siteR)
      .mul(edge)
      .mul(storm.mul(-0.82).add(1));
  }
  if (raking) {
    const warmth = basin ? vec3(1, 0.62, 0.44) : vec3(0.86, 1, 0.96);
    const floor = float(30).sub(p.y).div(25).clamp().mul(R.bounceFloor);
    bounce = bounce.add(baseApprox.mul(warmth).mul(floor).mul(storm.mul(-0.6).add(1)));
  }

  const material = new THREE.MeshStandardNodeMaterial();
  material.normalNode = transformNormalToView(finalNormal);
  material.colorNode = pigment.mul(incident);
  material.roughnessNode = roughness;
  material.aoNode = pores;
  material.emissiveNode = bounce;
  return material;
}

/**
 * Runtime Nested-Clipmap PBR RVT material for the distant mountain ranges.
 * Replaces ~22 texture fetches per mountain pixel with 2 mipmapped RVT lookups + live wetness + live lighting.
 */
export function createRangesRvtMaterial(
  cache: TerrainRvtCache,
  liveWet: THREE.Node<"float">,
  /** Slopes and tone of relief finer than the cache's texels. */
  grain: THREE.Node<"vec3"> = vec3(0),
): EarthMaterial {
  const inner = cache.layers[0];
  const outer = cache.layers[1];
  const h0 = inner.halfExtent, inv0 = 1 / (2 * h0);
  const h1 = outer.halfExtent, inv1 = 1 / (2 * h1);

  const p = positionWorld;
  const uv0 = vec2(p.x.add(h0).mul(inv0), p.z.add(h0).mul(inv0));
  const uv1 = vec2(p.x.add(h1).mul(inv1), p.z.add(h1).mul(inv1));
  const inInner = p.x.abs().max(p.z.abs()).lessThan(h0 - 8);
  // One branch and one pair of derivatives serve both reads.
  const samples = Fn(() => {
    const dx = dFdx(p.xz).toVar(), dy = dFdy(p.xz).toVar();
    const albedo = vec4(0).toVar(), relief = vec4(0.5, 0.5, 0.5, 1.0).toVar();
    If(inInner, () => {
      const gx = dx.mul(inv0), gy = dy.mul(inv0);
      albedo.assign(texture(inner.albedoTexture, uv0).grad(gx, gy));
      relief.assign(texture(inner.normalTexture, uv0).grad(gx, gy));
    }).Else(() => {
      const gx = dx.mul(inv1), gy = dy.mul(inv1);
      albedo.assign(texture(outer.albedoTexture, uv1).grad(gx, gy));
      relief.assign(texture(outer.normalTexture, uv1).grad(gx, gy));
    });
    return mat4(albedo, relief, vec4(0), vec4(0));
  })().toVar();
  const rows = samples as unknown as { element(i: number): THREE.Node<"vec4"> };
  const albedoSample = rows.element(0), normalSample = rows.element(1);

  const rockMask = smoothstep(0.08, 0.35, normalWorldGeometry.y.oneMinus());
  const stormMul = mix(float(1), storm.mul(-0.32).add(1), rockMask);
  const pigment = albedoSample.rgb.mul(albedoSample.rgb).mul(4.0).mul(liveWet.mul(-0.47).add(1)).mul(stormMul).mul(grain.z.add(1));
  const roughness = albedoSample.a.max(0.32);
  const pores = normalSample.a.max(0.35);

  const wallNormal = computeWallNormal();
  const normalDelta = normalSample.rgb.mul(2.0).sub(1.0).add(vec3(grain.x, 0, grain.y));
  const finalNormal = normalize(wallNormal.add(normalDelta));

  const incident = applySurfaceLighting(basin ? groundLight.mul(vec3(0.81, 0.96, 1.13)) : groundLight);
  let bounce: THREE.Node<"vec3"> = vec3(0);
  if (raking) {
    const warmth = basin ? vec3(1, 0.62, 0.44) : vec3(0.86, 1, 0.96);
    const floor = float(30).sub(p.y).div(25).clamp().mul(R.bounceFloor);
    bounce = pigment.mul(warmth).mul(floor).mul(storm.mul(-0.6).add(1));
  }

  const material = new EarthMaterial();
  material.normalNode = transformNormalToView(finalNormal);
  material.colorNode = pigment.mul(incident);
  material.roughnessNode = roughness;
  material.aoNode = pores;
  material.emissiveNode = bounce;
  return material;
}

/**
 * Constructs a single-pass MRT bake NodeMaterial from ground.ts's exact procedural node graph:
 * attachment 0 = sqrt(pigment * 0.25) + roughness, attachment 1 = normalDelta * 0.5 + 0.5 + pores.
 */
export function makeRvtBakeMaterial(evalSurface: () => {
  pigment: THREE.Node<"vec3">;
  normalDelta: THREE.Node<"vec3">;
  roughness: THREE.Node<"float">;
  pores: THREE.Node<"float">;
}) {
  const s = evalSurface();
  const bakeMat = new THREE.NodeMaterial();
  bakeMat.fog = false;
  bakeMat.depthTest = false;
  bakeMat.depthWrite = false;
  bakeMat.fragmentNode = outputStruct(
    vec4(s.pigment.mul(0.25).clamp(0, 1).sqrt(), s.roughness.clamp(0, 1)),
    vec4(s.normalDelta.mul(0.5).add(0.5).clamp(0, 1), s.pores.clamp(0, 1)),
  );
  return bakeMat;
}
