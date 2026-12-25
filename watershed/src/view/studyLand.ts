import { surfaces } from "./scene.ts";
import * as THREE from "three/webgpu";
import { seededRandom } from "../random.ts";
import { createLand as original, waterDepth } from "./land.ts";
import { block, blockLod, rockLodMaterial, rockMaterial } from "./outcrop.ts";
import { basin, key, study } from "./place.ts";
import { attachOpaqueShadowProxy, scatter } from "./stone.ts";
import { bakeHabitat } from "./topsoil.ts";
import { detailed, occlusion, mode } from "./studyMode.ts";
import type { InstancedBatchData, ScenePrepCache } from "../engine/scenePrepCache.ts";
import { writeCache } from "../engine/valleyCache.ts";
type Habitat = ReturnType<typeof bakeHabitat> extends Generator<unknown, infer T> ? T : never;
export { floatTexture, type Land } from "./land.ts";

// The dry preview uses the original grid. Only place solids once the
// river, wet margin and final terrain attributes have been resolved.
export function createLand(...args: Parameters<typeof original>) {
  const land = original(...args);
  if (!detailed && !occlusion) return land;
  const [scene, n, cell, heights] = args;
  let patches: ReturnType<typeof scatter>[] = [];
  let site: Habitat | undefined;
  // Keep firstWater set until the entire scene is ready. The compositor
  // can advance the descent between slices without showing half a stand.
  scene.userData.onRelief = () => {
    const work = prepare();
    let lastStart = 0;
    function resume() {
      const now = performance.now();
      const dt = lastStart ? now - lastStart : 16.7;
      lastStart = now;
      const until = now + (dt > 26 ? 6 : 8);
      for (let step = work.next(); !step.done; step = work.next()) {
        if (step.value === "wait") {
          if (typeof document !== "undefined" && document.hidden) setTimeout(resume, 0);
          else requestAnimationFrame(resume);
          return;
        }
        if (study || performance.now() < until) continue;
        if (typeof document !== "undefined" && document.hidden) setTimeout(resume, 0);
        else requestAnimationFrame(resume);
        return;
      }
      delete scene.userData.firstWater;
    }
    scene.userData.firstWater = () => {};
    resume();
  };
  function* prepare() {
    if (!waterDepth) return;
    const start = performance.now();
    const preloaded = !study ? (scene.userData.preloadedScenePrep as ScenePrepCache | null | undefined) : undefined;
    delete scene.userData.preloadedScenePrep;
    if (!study && scene.userData.awaitSites) {
      // Wait for all startup site groups (dams, homes, farms) before clearing & baking so
      // clearedSites is deterministic across cold and repeat visits (no subset mismatch).
      while (!scene.userData.sitesPlaced) yield "wait";
    }
    yield;
    if (preloaded?.footprints) scene.userData.deferFootprintsUpdate = true;
    if (scene.userData.clearSitesAsync) yield* scene.userData.clearSitesAsync();
    else scene.userData.clearSites?.();
    delete scene.userData.deferFootprintsUpdate;
    const siteCoords: string[] = [];
    for (const o of scene.children) {
      if (o instanceof THREE.Group) {
        siteCoords.push(`${Math.round(o.position.x * 10)},${Math.round(o.position.z * 10)}`);
      }
    }
    siteCoords.sort();
    const clearedSites = siteCoords.join(";");
    yield;
    const grid = scene.children.find(
      (m) => m instanceof THREE.Mesh && m.geometry.hasAttribute("shoulder"),
    ) as THREE.Mesh;
    const trees = scene.children.find(
      (m) => m instanceof THREE.InstancedMesh && m.name === "Standing trees",
    ) as THREE.InstancedMesh;
    if (basin && detailed) {
      const talus = scene.children.find((m) => m.name === "Loose stone") as THREE.InstancedMesh;
      const m = talus.instanceMatrix.array;
      const p = grid.geometry.attributes.position;
      for (let j = 0; j < talus.count * 16; j += 16) {
        const u = m[j + 12] / cell + (n - 1) * 0.5,
          v = m[j + 14] / cell + (n - 1) * 0.5;
        if (!Number.isInteger(u) || !Number.isInteger(v)) continue; // sub-cell river shingle
        const i = u + v * n;
        m[j + 12] = p.getX(i);
        m[j + 13] += p.getY(i) - heights[i];
        m[j + 14] = p.getZ(i);
      }
      talus.instanceMatrix.needsUpdate = true;
    }
    const stones: THREE.InstancedMesh[] = [];
    yield;
    const hasHabitat = !!(preloaded?.habitatHorizonRA && preloaded.habitatMoisture);
    const fullMatch =
      hasHabitat &&
      preloaded!.clearedSites === clearedSites &&
      !!preloaded!.habitatGB &&
      (!detailed || !!preloaded!.populateChips);
    if (occlusion) {
      site = yield* bakeHabitat(
        heights,
        waterDepth,
        trees,
        stones,
        hasHabitat
          ? {
              horizonRA: preloaded!.habitatHorizonRA!,
              moisture: preloaded!.habitatMoisture!,
              gb: fullMatch ? preloaded!.habitatGB : undefined,
            }
          : undefined,
      );
    }
    let popSnapshot: { blocks: InstancedBatchData[]; chips: InstancedBatchData } | undefined;
    if (detailed) {
      if (fullMatch && preloaded?.populateChips) {
        patches = yield* populateFromCache(scene, n, preloaded.populateBlocks ?? [], preloaded.populateChips);
      } else {
        const built = yield* populate(scene, n, cell, heights, waterDepth, grid.geometry, site, land.sampleHeight);
        patches = built.placed;
        popSnapshot = built.snapshot;
      }
    }
    stones.push(...patches.filter((b) => b.mesh.castShadow).map((b) => b.mesh));
    if (!study && !scene.userData.allocation) {
      for (const b of patches) attachOpaqueShadowProxy(scene, b.mesh);
    }
    if (site && stones.length && !fullMatch) yield* site.stampContacts(true);

    // Restore or finish footprints contact map now that clearedGroupCount match is known.
    const fpApi = scene.userData.footprintsApi as
      | {
          copyData(): Uint8Array<ArrayBuffer>;
          restore(src: Uint8Array, totalCount: number): void;
          update(t: THREE.InstancedMesh, b: THREE.InstancedMesh, s: THREE.InstancedMesh): void;
          updateAsync(t: THREE.InstancedMesh, b: THREE.InstancedMesh, s: THREE.InstancedMesh): Generator<void>;
        }
      | undefined;
    const fpMeshes = scene.userData.footprintsMeshes as
      | { trees: THREE.InstancedMesh; brush: THREE.InstancedMesh; debris: THREE.InstancedMesh }
      | undefined;
    if (preloaded?.footprints && fpApi && fpMeshes) {
      if (fullMatch) {
        fpApi.restore(preloaded.footprints, fpMeshes.trees.count + fpMeshes.brush.count + fpMeshes.debris.count);
      } else {
        yield* fpApi.updateAsync(fpMeshes.trees, fpMeshes.brush, fpMeshes.debris);
      }
    }

    // On cold miss in gameplay, finalize the compact ~3 MB ScenePrep cache snapshot (BEFORE
    // allocation.scan() replaces instanceMatrix) for idle persistence after landing.
    const draft = !study ? (scene.userData.scenePrepDraft as ScenePrepCache | undefined) : undefined;
    delete scene.userData.scenePrepDraft;
    if (draft && mode) {
      if (site) {
        const cells = n * n;
        const horizonRA = new Uint8Array(cells * 2);
        const gb = new Uint8Array(cells * 2);
        const f = site.field;
        for (let i = 0; i < cells; i++) {
          horizonRA[2 * i] = f[4 * i];
          horizonRA[2 * i + 1] = f[4 * i + 3];
          gb[2 * i] = f[4 * i + 1];
          gb[2 * i + 1] = f[4 * i + 2];
        }
        draft.habitatHorizonRA = horizonRA;
        draft.habitatMoisture = new Uint8Array(site.moisture);
        draft.habitatGB = gb;
      }
      draft.clearedSites = clearedSites;
      if (popSnapshot) {
        draft.populateBlocks = popSnapshot.blocks;
        draft.populateChips = popSnapshot.chips;
      }
      if (fpApi) draft.footprints = fpApi.copyData();
      const cacheKey = `scene:${key}:${mode}`;
      scene.userData.persistScenePrep = () => {
        void writeCache(cacheKey, draft);
      };
    }

    scene.userData.invalidateRvt?.();
    const clear = scene.userData.clearSites;
    let seen = 0;
    scene.userData.clearSites = () => {
      clear();
      if (seen === scene.children.length) return;
      let cleared = false;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (; seen < scene.children.length; seen++) {
        const m = scene.children[seen];
        if (m instanceof THREE.Group) {
          cleared = true;
          const x0 = Math.round(m.position.x + 127.5) - 3;
          const y0 = Math.round(m.position.z + 127.5) - 3;
          minX = Math.min(minX, x0);
          minY = Math.min(minY, y0);
          maxX = Math.max(maxX, x0 + 7);
          maxY = Math.max(maxY, y0 + 7);
          for (const batch of patches) {
            batch.patch({ x0, y0, w: 7, h: 7 });
          }
        }
      }
      if (!cleared) return;
      site?.contacts({ x0: minX, y0: minY, w: maxX - minX, h: maxY - minY });
      scene.userData.invalidateRvt?.();
    };
    scene.userData.detailMS = performance.now() - start;
    scene.userData.invalidateShadows();
  }
  return {
    ...land,
    patch(rect: Parameters<typeof land.patch>[0], deferGlobal = false) {
      land.patch(rect, deferGlobal);
      for (const patch of patches) patch.patch(rect);
      site?.horizon(rect);
      site?.contacts(rect);
      const half = (n - 1) / 2;
      scene.userData.invalidateRvt?.({
        minX: (rect.x0 - 13 - half) * cell,
        maxX: (rect.x0 + rect.w + 13 - half) * cell,
        minZ: (rect.y0 - 13 - half) * cell,
        maxZ: (rect.y0 + rect.h + 13 - half) * cell,
      });
    },
    clearFarm(rect: Parameters<typeof land.patch>[0], deferGlobal = false) {
      land.clearFarm(rect, deferGlobal);
      for (const patch of patches) patch.patch(rect);
      site?.contacts(rect);
      const half = (n - 1) / 2;
      scene.userData.invalidateRvt?.({
        minX: (rect.x0 - 13 - half) * cell,
        maxX: (rect.x0 + rect.w + 13 - half) * cell,
        minZ: (rect.y0 - 13 - half) * cell,
        maxZ: (rect.y0 + rect.h + 13 - half) * cell,
      });
    },
  };
}

function* populateFromCache(
  scene: THREE.Scene,
  n: number,
  cachedBlocks: InstancedBatchData[],
  cachedChips: InstancedBatchData,
) {
  const useLod = !!scene.userData.allocation;
  const rock = rockMaterial();
  const rockLod = useLod ? rockLodMaterial() : undefined;
  surfaces.set(rock, { kind: "stone" });
  const placed: ReturnType<typeof scatter>[] = [];
  if (!basin) {
    for (let k = 0; k < cachedBlocks.length; k++) {
      const data = cachedBlocks[k];
      if (!data.ids.length) continue;
      const mesh = new THREE.InstancedMesh(block(931 + k, false), rock, data.ids.length);
      mesh.name = "Interior detail";
      if (useLod) {
        mesh.userData.lodGeometry = block(931 + k, true);
        mesh.userData.lodMaterial = rockLod;
        mesh.userData.lodPx = 16;
        mesh.userData.lodPxCinematic = 7;
      }
      (mesh.instanceMatrix.array as Float32Array).set(data.matrices);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(data.colors.slice(), 3);
      mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      placed.push(scatter(mesh, Array.from(data.ids), n));
      yield;
    }
  }
  if (cachedChips.ids.length) {
    const mesh = new THREE.InstancedMesh(block(511, true), rock, cachedChips.ids.length);
    mesh.name = "Interior detail";
    if (useLod) {
      mesh.userData.lodGeometry = blockLod(511);
      mesh.userData.lodMaterial = rockLod;
      mesh.userData.lodPx = 12;
      mesh.userData.lodPxCinematic = 5;
    }
    (mesh.instanceMatrix.array as Float32Array).set(cachedChips.matrices);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(cachedChips.colors.slice(), 3);
    mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
    placed.push(scatter(mesh, Array.from(cachedChips.ids), n));
  }
  return placed;
}

function packInstanced(mesh: THREE.InstancedMesh, ids: number[]): InstancedBatchData {
  const count = ids.length;
  return {
    matrices: (mesh.instanceMatrix.array as Float32Array).slice(0, count * 16),
    colors: mesh.instanceColor ? (mesh.instanceColor.array as Float32Array).slice(0, count * 3) : new Float32Array(count * 3),
    ids: Int32Array.from(ids),
  };
}

function* populate(
  scene: THREE.Scene,
  n: number,
  cell: number,
  h: Float32Array,
  depth: Float32Array,
  g: THREE.BufferGeometry,
  site?: Habitat,
  sampleHeight?: (x: number, y: number) => number | undefined,
) {
  const compact = mode === "balanced";
  const random = seededRandom(key ^ 0x713d55),
    half = (n - 1) * 0.5;
  const { exposure, shoulder } = g.attributes;
  const pose = new THREE.Object3D(),
    corner = new THREE.Vector3(),
    color = new THREE.Color();
  const useLod = !!scene.userData.allocation;
  const rock = rockMaterial();
  const rockLod = useLod ? rockLodMaterial() : undefined;
  const batches: { mesh: THREE.InstancedMesh; ids: number[] }[] = [];
  function batch(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = "Interior detail";
    const b = { mesh, ids: [] as number[] };
    batches.push(b);
    return b;
  }
  const blocks: ReturnType<typeof batch>[] = [];
  if (!basin) {
    for (const k of [0, 1, 2]) {
      const b = batch(block(931 + k, false), rock, 1536);
      if (useLod) {
        b.mesh.userData.lodGeometry = block(931 + k, true);
        b.mesh.userData.lodMaterial = rockLod;
        b.mesh.userData.lodPx = 16;
        b.mesh.userData.lodPxCinematic = 7;
      }
      blocks.push(b);
      yield;
    }
  }
  const chips = batch(block(511, true), rock, 24000);
  if (useLod) {
    chips.mesh.userData.lodGeometry = blockLod(511);
    chips.mesh.userData.lodMaterial = rockLod;
    chips.mesh.userData.lodPx = 12;
    chips.mesh.userData.lodPxCinematic = 5;
  }
  yield;
  surfaces.set(rock,{kind:"stone"});
  const cellIndex = (u: number, v: number) => Math.round(v) * n + Math.round(u);
  function height(u: number, v: number) {
    const hit = sampleHeight?.(u, v);
    if (hit !== undefined) return hit;
    const x = Math.floor(u),
      z = Math.floor(v),
      i = x + z * n,
      a = u - x,
      b = v - z;
    return a + b <= 1
      ? h[i] * (1 - a - b) + h[i + 1] * a + h[i + n] * b
      : h[i + n + 1] * (a + b - 1) + h[i + n] * (1 - a) + h[i + 1] * (1 - b);
  }
  function put(
    b: typeof chips,
    u: number,
    y: number,
    v: number,
    xs: number,
    ys: number,
    zs: number,
    turn: number,
    pitch: number,
    roll: number,
    tone: number,
    tint: number,
  ) {
    const i = cellIndex(u, v),
      j = b.ids.length;
    // Thin the small stones only after drawing their seeded transforms,
    // so larger assets and their neighbours stay in exactly the same place.
    if (compact && b === chips && xs < 0.117) return;
    // Leave the mesa tops and thin ridges bare. Outcrops must have
    // support behind them even where the bed reaches a local summit.
    if (basin && y > 12 && Math.max(h[i - n], h[i + n], h[i + 1], h[i - 1]) < y + ys * 0.83) return;
    if (mode === "cover") return;
    if (j >= b.mesh.instanceMatrix.count || depth[i] > 0.018) return;
    // Debris high on a cut must sit on the displaced face. Anchor inside the
    // rendered triangle rather than the flat one simulated underneath. Snapped
    // to its corners, a dense fall of chips drew the grid.
    if (basin && b === chips && y > 3 && g.attributes.normal.getY(i) < 0.97) {
      if (xs < 0.21 || g.attributes.normal.getY(i) < 0.73) return;
      const a = u % 1, b = v % 1, q = Math.floor(v) * n + Math.floor(u), over = a + b > 1;
      const { position } = g.attributes;
      pose.position.fromBufferAttribute(position, over ? q + n + 1 : q).multiplyScalar(Math.abs(1 - a - b))
        .addScaledVector(corner.fromBufferAttribute(position, q + 1), over ? 1 - b : a)
        .addScaledVector(corner.fromBufferAttribute(position, q + n), over ? 1 - a : b);
      pose.position.y -= ys * 0.32;
    } else pose.position.set((u - half) * cell, y, (v - half) * cell);
    pose.rotation.set(pitch, turn, roll, "YXZ");
    pose.scale.set(xs, ys, zs);
    pose.updateMatrix();
    b.mesh.setMatrixAt(j, pose.matrix);
    b.mesh.setColorAt(j, color.setHex(tone).multiplyScalar(tint));
    b.ids.push(i);
  }
  const occupied = new Uint8Array(n * n);
  function rubble(u: number, v: number, r: number, count: number, turn: number) {
    const angle = random() * 6.28;
    for (let j = 0; j < count; j++) {
      const spread = r * (0.25 + Math.sqrt(j) * 0.93),
        t = angle + j * 2.4;
      const x = u + spread * Math.cos(t),
        z = v + spread * Math.sin(t);
      const i = cellIndex(x, z);
      if (Math.abs(h[i + 1] - h[i - 1]) + Math.abs(h[i + n] - h[i - n]) > 3.4) continue;
      const s = (r * (0.68 + random() * 0.57)) / (1 + j * 0.32);
      put(
        chips,
        x,
        height(x, z) - 0.09 * s,
        z,
        s,
        s * (0.33 + random() * 0.47),
        s * (0.54 + random() * 0.4),
        turn + random(),
        random() - 0.5,
        random() - 0.5,
        basin ? 0xc1805d : 0x928c80,
        0.44 + random() * 0.81,
      );
    }
  }
  // Intersect the dipping beds with the hillside, then move along the
  // fall line to seat the lip at the true crossing, independent of grid pitch.
  for (let z = 12; z < n - 12; z++) {
    if (z % 4 === 0) yield;
    for (let x = 12; x < n - 12; x++) {
      const i = z * n + x,
        y = h[i];
      if (depth[i] > 0.012 || y > 44 || y < 1.2) continue;
      const dx = (h[i - 1] - h[i + 1]) * 0.5,
        dz = (h[i - n] - h[i + n]) * 0.5;
      const grade = Math.hypot(dx, dz),
        turn = Math.atan2(dx, dz);
      const e = exposure.getX(i),
        bank = shoulder.getX(i);
      const vein = Math.sin(0.23 * x + 0.11 * z + bank * 2) + 0.61 * Math.sin(z * 0.47 - x * 0.16) + e;
      if (basin && grade > 1.15 && y > 9) {
        const bed = y + (x - half) * 0.051 - (z - half) * 0.024 - 1.25 * bank;
        const layer = bed < 21 ? 16.4 : bed < 31 ? 26 : 35.2;
        if (Math.abs(bed - layer) > 0.63 * grade || e < -0.33 || occupied[i]) continue;
        // Only breached low beds feed the loose fan. The shelves themselves
        // are part of the continuous terrain, never separate floating solids.
        if (layer === 16.4 && (vein < 0.06 || e < 0.16)) {
          for (let k = -1; k <= 1; k++)
            occupied[i + n*k-1] = occupied[i+n*k] = occupied[i+n*k+1] = 1;
          for (let k = 1; k < 11; k++) {
            const a = x + (k * dx) / grade,
              b = z + (k * dz) / grade;
            if (height(a, b) > y - 2 || height(a, b) - height(a + dx / grade, b + dz / grade) > 1) continue;
            rubble(a, b, 0.61 + random() * 0.71, 22, turn);
            break;
          }
        }
      }
      if (grade > 0.15 && grade < 1.3 && vein > 0.88 && random() < (basin ? 0.21 : 0.099)) {
        const scale = (0.36 + random() * 0.96) * Math.min(1, grade + 0.31);
        if (!basin)
          put(
            blocks[i % 3],
            x,
            y - 0.39 * scale,
            z,
            scale * 1.34,
            scale * (0.56 + random() * 0.57),
            scale * 0.94,
            -0.66 + random() * 0.53,
            0.29 + random() * 0.38,
            random() * 0.53 - 0.32,
            0x807c70,
            0.69 + random() * 0.48,
          );
        rubble(x, z, scale * 0.72, 8, turn);
      }
      if (grade > 0.89 || y > 25 || y < 2) continue;
      const canopy = site ? site.field[4 * i + 2] / 255 : 0,
        moisture = site ? site.moisture[i] / 255 : 0;
      const cover =
        moisture * 0.81 -
        canopy * 2.8 +
        Math.sin(0.117 * x + 0.13 * z + bank) +
        Math.cos(0.31 * z - 0.08 * x) +
        vein * 0.42 +
        random() * 0.79;
      if (cover < (basin ? 2.52 : -0.39)) continue;
      // Rocks shared the seed stream with the retired meadow tufts. Skip the
      // old size draw and five draws per tuft without building any grass.
      const skip = 1 + 5 * (basin ? 3 : 6);
      for (let j = 0; j < skip; j++) random();
    }
  }
  const placed: ReturnType<typeof scatter>[] = [];
  const blockSnaps: InstancedBatchData[] = blocks.map(({ mesh, ids }) => packInstanced(mesh, ids));
  const chipSnap = packInstanced(chips.mesh, chips.ids);
  for (const { mesh, ids } of batches) {
    if (!ids.length) {
      mesh.geometry.dispose();
      if (mesh.userData.lodGeometry instanceof THREE.BufferGeometry) mesh.userData.lodGeometry.dispose();
      continue;
    }
    yield;
    scene.add(mesh);
    placed.push(scatter(mesh, ids, n));
  }
  return { placed, snapshot: { blocks: blockSnaps, chips: chipSnap } };
}
