import { rimByBed } from "./approach.ts";
import { basinRim } from "./basinRim.ts";
import { secureRim } from "./rimSafety.ts";
import { filmSheet, surfaces } from "./scene.ts";
import type { Outlet } from "../reach/outfalls.ts";
import { at, pad } from "../reach/domain.ts";
import { riverbedMask, valleyFloor } from "./downstream.ts";
import { subdivide } from "./subdivide.ts";
import { balance, bearing, pitch, warmth } from "./light.ts";
import { horizon } from "./horizon.ts";
import { basin, key } from "./place.ts";
import { attribute, float, positionWorld, smoothstep, texture } from "three/tsl";
import { ground, groundRvtBake, sampleSubmerged } from "./ground.ts";
import type { Allocation } from "./allocate.ts";
import { CompactedMeshIndex, FastFrustum } from "../engine/cull.ts";
import { createRangesRvtMaterial, createTerrainRvtCache, makeRvtBakeMaterial, type TerrainRvtCache } from "../engine/rvt.ts";
import * as THREE from "three/webgpu";

// Square rings share the exact vertex spacing of the outermost playable row.
// Each successive ring takes a longer step. Only the inner seam needs updates.
export function createRanges(
  n: number,
  cell: number,
  heights: Float32Array,
  inner: Float32Array,
  normals: THREE.BufferAttribute,
  soil: THREE.DataTexture,
  outerBed?: Float32Array,
  original?: Float32Array,
  outlets?: Outlet[],
  sheet?: THREE.DataTexture,
  allocation?: Allocation,
  landFiller?: { mesh: THREE.Mesh; bakeMat: THREE.NodeMaterial },
) {
  const half = (n - 1) * cell / 2;
  const edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let i = 0; i < n - 1; i++) edge.push(i * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let i = n - 1; i > 0; i--) edge.push(i * n);
  const width = edge.length;
  // As a ring widens, keep its perimeter spacing close to its radial
  // step. This avoids long spokes at high zoom and saves distant vertices.
  const rings: { d: number; side: number; start: number }[] = [];
  let count = 0;
  const step = (d: number) => outerBed && d <= pad ? cell : cell + 0.052 * d;
  for (let d = 0; ; d += step(d)) {
    const side = Math.round(2 * (half + d) / step(d));
    rings.push({ d, side, start: count });
    count += 4 * side;
    if (d >= 1250) break;
  }
  // Keep a fixed ceiling on extra detail. Each interior edge split adds
  // one vertex and two faces. Never discard the seam on larger grids.
  const { noise, ridgeHeight } = horizon({ key, basin, bearing, balance, warmth }, original ?? heights, n);
  const rim = basin && outerBed ? rimByBed.get(heights) : undefined;
  const model = rim ? basinRim(half, noise, bearing, rim) : undefined;
  // Leave the reference triangulation untouched. Only the second pass
  // can spend the extra vertices on steep resistant beds.
  const budget = Math.max(count, 96000);
  const capacity = model ? budget + 32000 : budget;
  const proposal = model ? new Float32Array(capacity) : undefined;
  const banks = new Uint8Array(capacity);
  // Reuse the waterline buffer for the channel mask after smoothing.
  const riverbed = new Float32Array(capacity).fill(-Infinity);
  const pos = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
  const IndexArray = capacity <= 65535 ? Uint16Array : Uint32Array;
  const indices = new IndexArray(3 * (2 * capacity - width - 4 * rings.at(-1)!.side));
  const geometry = new THREE.BufferGeometry();
  geometry.userData.horizon = true;
  const color = new THREE.Color();
  const grass = new THREE.Color(basin ? "#b6703e" : "#738d61"), rock = new THREE.Color(basin ? "#a95f45" : "#586e6c");

  const ice = new THREE.Color(basin ? "#fdba64" : "#fff8ed"), slate = new THREE.Color(basin ? "#b96332" : "#465d67");

  // Subcell sampling avoids steps where the widening rings no longer
  // coincide with the simulation grid.
  function read(data: Float32Array, stride: number, channel: number, x: number, z: number) {
    const u = Math.min(n - 2, Math.floor(x)), v = Math.min(n - 2, Math.floor(z));
    const a = (v * n + u) * stride + channel, b = a + n * stride;
    const { lerp } = THREE.MathUtils;
    return lerp(lerp(data[a], data[a + stride], x - u), lerp(data[b], data[b + stride], x - u), z - v);
  }
  // Outside both rows of outlet controls, the solver uses a pyramidal
  // divide. Ease its dry flanks into the two actual bank profiles.
  // Never move either control row or the playable bed.
  function cornerHeight(i: number, j: number) {
    const bed = outerBed![at(i, j)];
    const x = THREE.MathUtils.clamp(i, 0, n - 1);
    const z = THREE.MathUtils.clamp(j, 0, n - 1);
    const a = Math.abs(i - x), b = Math.abs(j - z);
    if (!a || !b) return bed;
    const distance = Math.min(a, b);
    const bank = THREE.MathUtils.lerp(outerBed![at(x, j)], outerBed![at(i, z)], a * a / (a * a + b * b));
    const flank = bank + 0.18 * distance;
    return THREE.MathUtils.lerp(Math.min(flank, bed), bed, THREE.MathUtils.smoothstep(distance, 0, pad));
  }
  function sample(index: number, x: number, z: number, d: number) {
    const warp = noise(x * 0.029, z * 0.029);
    const scale = Math.max(0, half - d * (0.73 + 0.34 * warp)) / (half + d);
    const px = THREE.MathUtils.clamp((x * scale + half) / cell, 0, n - 1);
    const pz = THREE.MathUtils.clamp((z * scale + half) / cell, 0, n - 1);
    const blend = THREE.MathUtils.smoothstep(d, 0, 38 + 18 * warp);
    const far = ridgeHeight(x, z, d);
    let h = blend === 1 ? far : THREE.MathUtils.lerp(read(heights, 1, 0, px, pz), far, blend);
    if (outerBed && d <= pad + 68) {
      const i = Math.round(THREE.MathUtils.clamp(x + half, -pad, n - 1 + pad));
      const j = Math.round(THREE.MathUtils.clamp(z + half, -pad, n - 1 + pad));
      // Let floodwater reach unequal distances into low swales. Blending
      // every bank over the same interval traced a ruler-straight shore.
      const bed = cornerHeight(i, j);
      if (d <= pad) {
        h = bed;
      } else {
        const u = d - pad;
        const fold = noise(x * 0.013 + 17, z * 0.011 - 26);
        const swale = THREE.MathUtils.smoothstep(0.63 * warp + 0.61 * fold + 0.25 * noise(x * 0.067, z * 0.067), -0.69, 0.74);
        // Continue the valley floor into staggered spurs. Replace the
        // uniform ramp to distant relief with overlapping foothills.
        const t = THREE.MathUtils.smoothstep(u, 1 + 12 * swale, 26 + 42 * swale);
        const spur = (0.5 + 0.5 * noise(x * 0.043 + 3 * fold, z * 0.037 + warp)) ** 2;
        const rise = (1 - t) * THREE.MathUtils.smoothstep(u, 0, 15);
        // Filter the boundary profile at the widening ring footprint.
        // Nearest-cell extrusion stretched single high cells into fins.
        const side = Math.abs(x) > Math.abs(z);
        const cross = side ? z : x;
        const sampleBank = (v: number) => {
          const q = THREE.MathUtils.clamp(v + half, -pad, n - 1 + pad);
          const a = Math.min(n - 2 + pad, Math.floor(q));
          const left = side ? cornerHeight(i, a) : cornerHeight(a, j);
          const right = side ? cornerHeight(i, a + 1) : cornerHeight(a + 1, j);
          return THREE.MathUtils.lerp(left, right, q - a);
        };
        const spread = Math.min(7, u * 0.32);
        const bank = 0.4 * sampleBank(cross) + 0.3 * (sampleBank(cross - spread) + sampleBank(cross + spread));
        h = THREE.MathUtils.lerp(bank, h, t) + rise * (1.4 + 9 * spur) * (1 - swale);
      }
    }
    if (outlets && d > pad) h = valleyFloor(outlets, x, z, h, banks, index, riverbed);
    pos.setXYZ(index, x, h, z);
    if (model && proposal) proposal[index] = model(x, z, pos.getY(index), banks[index]) - pos.getY(index);
    color.copy(grass).lerp(rock, THREE.MathUtils.smoothstep(d, 0, 220));
    const high = THREE.MathUtils.smoothstep(h, 48, 92);
    color.lerp(slate, high);
    const snowLine = 88 + 11 * warp + 5 * noise(x * 0.081, z * 0.072);
    color.lerp(ice, THREE.MathUtils.smoothstep(h, snowLine - 10, snowLine + 12));
    if (blend === 1) {
      colors.setXYZ(index, color.r, color.g, color.b);
      return;
    }
    colors.setXYZ(index,
      THREE.MathUtils.lerp(read(inner, 3, 0, px, pz), color.r, blend),
      THREE.MathUtils.lerp(read(inner, 3, 1, px, pz), color.g, blend),
      THREE.MathUtils.lerp(read(inner, 3, 2, px, pz), color.b, blend));
  }
  function* build() {
    let at = 0;
    for (const [k, { d, side, start }] of rings.entries()) {
      if (k % 4 === 0) yield;
      const extent = half + d;
      for (let j = 0; j < 4 * side; j++) {
        const index = start + j;
        const along = extent * (2 * (j % side) / side - 1);
        const x = j < side ? along : j < 2 * side ? extent : j < 3 * side ? -along : -extent;
        const z = j < side ? -extent : j < 2 * side ? along : j < 3 * side ? extent : -along;
        sample(index, x, z, d);
      }
      if (!k) continue;
      // Advance the nearer edge midpoint to avoid long diagonals.
      // Adjacent rings always share their corner vertices.
      const previous = rings[k - 1];
      const a = 4 * previous.side, b = 4 * side;
      for (let i = 0, j = 0; i < a || j < b;) {
        indices[at++] = start + j % b;
        indices[at++] = previous.start + i % a;
        if ((j + 0.5) * a <= (i + 0.5) * b) indices[at++] = start + ++j % b;
        else indices[at++] = previous.start + ++i % a;
      }
    }
    yield;
    at = yield* refine(at);
    if (!model) geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, at), 1));
    yield;
    yield* smooth(at);
    if (model && proposal) {
      yield;
      const source = pos.array.slice() as Float32Array;
      const parents = count;
      for (let i = 0; i < count; i++) {
        const x = pos.getX(i),
          z = pos.getZ(i),
          h = pos.getY(i);
        const d = Math.max(Math.abs(x), Math.abs(z)) - half;
        if (d <= 64 || d >= 735 || h <= 5 || banks[i]) continue;
        const planned = h + proposal[i];
        if (planned === h) continue;
        // Retain the original smoothing in the blend zone.
        pos.setY(i, planned);
      }
      yield;
      // Refine on the proposed shape. Interpolate the reference surface
      // on every new edge, preserving its piecewise linear triangles.
      const cache = new Map<number, number>();
      for (let pass = 0; pass < 2 && count < capacity; pass++) {
        cache.clear();
        function request(a: number, b: number) {
          const x = (pos.getX(a) + pos.getX(b)) * 0.5,
            z = (pos.getZ(a) + pos.getZ(b)) * 0.5;
          const d = Math.max(Math.abs(x), Math.abs(z)) - half;
          if (d < 195 || d > 425 || banks[a] || banks[b]) return;
          const id = Math.min(a, b) * capacity + Math.max(a, b);
          if (cache.has(id)) return;
          const dx = pos.getX(a) - pos.getX(b),
            dz = pos.getZ(a) - pos.getZ(b);
          const dy = pos.getY(a) - pos.getY(b);
          const span = 3.4 + 0.006 * d;
          const delta = proposal![a] - proposal![b];
          const error = (0.16 * (dx * dx + dz * dz) + 0.48 * dy * dy + 0.32 * delta * delta) / (span * span);
          if (error > 1) cache.set(id, Math.floor(error * 1024));
        }
        for (let i = 0; i < at; i += 3) {
          if (i && i % 24576 === 0) yield;
          request(indices[i], indices[i + 1]);
          request(indices[i + 1], indices[i + 2]);
          request(indices[i + 2], indices[i]);
        }
        const available = Math.min(capacity, parents + 32000) - count;
        if (!cache.size || available <= 0) break;
        yield;
        const entries = Array.from(cache.entries());
        yield;
        entries.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
        const edges = entries.slice(0, available).map((e) => e[0]);
        yield;
        cache.clear();
        for (const id of edges) cache.set(id, -1);
        at = yield* subdivide(indices, at, (a, b) => {
          const id = Math.min(a, b) * capacity + Math.max(a, b);
          const prior = cache.get(id);
          if (prior === undefined) return -1;
          if (prior >= 0) return prior;
          const x = (pos.getX(a) + pos.getX(b)) * 0.5,
            z = (pos.getZ(a) + pos.getZ(b)) * 0.5;
          const i = count++,
            h = 0.5 * (source[3 * a + 1] + source[3 * b + 1]);
          cache.set(id, i);
          pos.setXYZ(i, x, model(x, z, h, 0), z);
          proposal[i] = pos.getY(i) - h;
          source[3 * i] = pos.getX(i);
          source[3 * i + 1] = h;
          source[3 * i + 2] = pos.getZ(i);
          for (const attr of [colors, geometry.getAttribute("exposure")]) {
            for (let c = 0; c < attr.itemSize; c++)
              attr.array[i * attr.itemSize + c] =
                (attr.array[a * attr.itemSize + c] + attr.array[b * attr.itemSize + c]) * 0.5;
          }
          return i;
        });
      }
      const triangles = indices.subarray(0, at);
      geometry.setIndex(new THREE.BufferAttribute(triangles, 1));
      yield* secureRim(source, pos.array as Float32Array, triangles);
    }
    yield;
    geometry.computeVertexNormals();
    yield;
    patch();
    yield;
    initCullingAndRvt();
  }

  function* refine(at: number) {
    // Spend the remaining vertices on tall relief and steep edges. Adjacent
    // triangles share a midpoint, even when the budget runs out mid-pass.
    const midpoints = new Map<number, number>();
    function split(a: number, b: number) {
      const x = (pos.getX(a) + pos.getX(b)) * 0.5;
      const z = (pos.getZ(a) + pos.getZ(b)) * 0.5;
      const d = Math.max(Math.abs(x), Math.abs(z)) - half;
      const river = banks[a] || banks[b];
      if ((!river && d < 45) || d > 495) return -1;
      const h = Math.max(pos.getY(a), pos.getY(b));
      const dy = pos.getY(a) - pos.getY(b);
      const dx = pos.getX(a) - pos.getX(b), dz = pos.getZ(a) - pos.getZ(b);
      // Allow longer edges away from the valley and its main skyline.
      // Steep drops still merit extra samples even at lower elevations.
      const flank = THREE.MathUtils.smoothstep(z, -375, -130);
      const span = 1.58 + d * 0.0075 + (basin ? 1.72 : 3.5) * flank;
      const importance = THREE.MathUtils.smoothstep(h, 47, 93);
      if (river ? dx * dx + dz * dz < 7 : (dx * dx + dz * dz) * importance + dy * dy * 0.43 < span * span) return -1;
      const id = Math.min(a, b) * budget + Math.max(a, b);
      const existing = midpoints.get(id);
      if (existing !== undefined) return existing;
      if (count >= budget) return -1;
      midpoints.set(id, count);
      sample(count, x, z, d);
      return count++;
    }

    for (let pass = 0; pass < 4 && count < budget; pass++) {
      midpoints.clear();
      at = yield* subdivide(indices, at, split);
    }
    return at;
  }

  function* smooth(at: number) {
    // Filter the sampled surface once at generation. Growing ring
    // spacing makes this a wider filter farther from the playable rim.
    // Weigh neighbours by horizontal distance so the long diagonals
    // across rings don't pull a bluff out into a point.
    const sums = new Float32Array(count), weights = new Float32Array(count);
    for (let t = 0; t < at; t += 3) {
      if (t && t % 24576 === 0) yield;
      for (let e = 0; e < 3; e++) {
        const i = indices[t + e], j = indices[t + (e + 1) % 3];
        const dx = pos.getX(i) - pos.getX(j), dz = pos.getZ(i) - pos.getZ(j);
        const w = 1 / (dx * dx + dz * dz);
        sums[i] += w * (pos.getY(j) - pos.getY(i));
        weights[i] += w;
      }
    }
    yield;
    // Signed relief in the local neighbourhood. Normalise by edge
    // length so the widening rings do not exaggerate distant creases.
    const relief = new Float32Array(capacity);
    for (let i = width; i < count; i++) {
      if (i % 16384 === 0) yield;
      const d = Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getZ(i))) - half;
      const amount = THREE.MathUtils.smoothstep(d, outerBed ? pad : 1, 42)
        * (0.1 + 0.58 * THREE.MathUtils.smoothstep(d, 265, 540));
      const offset = sums[i] / weights[i];
      relief[i] = THREE.MathUtils.clamp(-offset / (0.42 + d * 0.0028), -1, 1)
        * THREE.MathUtils.smoothstep(d, 0, 20);
      pos.setY(i, pos.getY(i) + amount * sums[i] / weights[i]);
    }
    yield;
    // Classify the finished bed, including vertices added during refinement.
    for (let i = 0; i < count; i++) riverbed[i] = riverbedMask(riverbed[i], pos.getY(i));
    riverbed.fill(0, count);
    geometry.setAttribute("riverbed", new THREE.BufferAttribute(riverbed, 1));
    geometry.setAttribute("exposure", new THREE.BufferAttribute(relief, 1));
  }
  geometry.setAttribute("position", pos);
  geometry.setAttribute("color", colors);
  // Only the shared row follows editing. Copy its normals too so grazing
  // light cannot trace a square, and leave the rest of the range untouched.
  function patch() {
    const outer = geometry.attributes.normal as THREE.BufferAttribute;
    for (let j = 0; j < width; j++) {
      const i = edge[j];
      pos.setY(j, heights[i]);
      colors.setXYZ(j, inner[3 * i], inner[3 * i + 1], inner[3 * i + 2]);
      outer.copyAt(j, normals, i);
    }
    for (const attr of [pos, colors, outer]) {
      attr.addUpdateRange(0, width * 3);
      attr.needsUpdate = true;
    }
    rangesCulleBoundsDirty = true;
    rangesRvt?.invalidate();
  }
  // Carry the same wet soil a short distance past the simulated edge.
  // The clamped sampler repeats the final row under the outlet.
  const p = positionWorld.xz;
  const beyond = p.x.abs().max(p.y.abs()).sub(half);
  const damp = texture(soil, p.div(n * cell).add(0.5)).rg.mul(smoothstep(0, 9, beyond).oneMinus());
  const mesh = new THREE.Mesh(geometry, ground(damp.r, damp.g, beyond, undefined, sheet));
  const surface = surfaces.get(mesh.material);
  if (surface?.kind === "ranges") surface.moisture = soil.image.data as Uint8Array;
  mesh.receiveShadow = !!outerBed;

  let rangesRvt: TerrainRvtCache | undefined;
  let rangeBakeMat: THREE.NodeMaterial | undefined;
  let rangesRvtMat: THREE.MeshStandardNodeMaterial | undefined;
  let rangesCulleBoundsDirty = false;
  if (allocation) {
    const outerHalf = half + rings.at(-1)!.d;
    rangesRvt = createTerrainRvtCache([
      { halfExtent: 512, resolution: 2048 },
      { halfExtent: outerHalf, resolution: 1024 },
    ]);
    // The cache holds gravel pigment. Apply the same live darkening on
    // both sides of the culling split without rebaking during play.
    const submerged = sampleSubmerged(sheet ?? filmSheet, attribute("riverbed", "float"));
    const liveWet = damp.r.max(submerged.mul(0.82));
    rangesRvtMat = createRangesRvtMaterial(rangesRvt, liveWet);
    rangeBakeMat = makeRvtBakeMaterial(() => groundRvtBake(float(0), damp.g, beyond, undefined, sheet));
    allocation.onDispose(() => {
      rangesRvt?.dispose();
      rangeBakeMat?.dispose();
    });
  }

  function initCullingAndRvt() {
    if (!allocation || !rangesRvt || !rangeBakeMat || !rangesRvtMat) return;
    const RADIAL = 32;
    const SECTORS = 12;
    const culler = new CompactedMeshIndex(
      geometry,
      RADIAL * SECTORS,
      (a, b, c, posAttr) => {
        const cx = (posAttr.getX(a) + posAttr.getX(b) + posAttr.getX(c)) / 3;
        const cz = (posAttr.getZ(a) + posAttr.getZ(b) + posAttr.getZ(c)) / 3;
        const d = Math.max(Math.abs(cx), Math.abs(cz)) - half;
        const rb = Math.min(RADIAL - 1, Math.max(0, Math.floor((Math.sqrt(Math.max(0, d)) / Math.sqrt(1260)) * RADIAL)));
        const angle = Math.atan2(cz, cx) + Math.PI;
        const sb = Math.min(SECTORS - 1, Math.floor((angle / (Math.PI * 2)) * SECTORS));
        return rb * SECTORS + sb;
      },
      true,
    );
    const rvtLive = new Uint32Array(culler.totalIndices);
    const rvtIndexAttr = new THREE.BufferAttribute(rvtLive, 1);
    const rvtGeo = new THREE.BufferGeometry();
    rvtGeo.userData.horizon = true;
    for (const [name, attr] of Object.entries(geometry.attributes)) rvtGeo.setAttribute(name, attr);
    rvtGeo.setIndex(rvtIndexAttr);
    rvtGeo.setDrawRange(0, 0);
    const rvtMesh = new THREE.Mesh(rvtGeo, rangesRvtMat);
    rvtMesh.name = "Ranges RVT";
    rvtMesh.receiveShadow = !!outerBed;
    rvtMesh.frustumCulled = false;

    // Buckets completely outside the ±153.6 wu directional shadow frustum render
    // through a shadow-free variant so distant mountains skip all 5 Vogel PCF taps.
    const rvtFarLive = new Uint32Array(culler.totalIndices);
    const rvtFarIndexAttr = new THREE.BufferAttribute(rvtFarLive, 1);
    const rvtFarGeo = new THREE.BufferGeometry();
    rvtFarGeo.userData.horizon = true;
    for (const [name, attr] of Object.entries(geometry.attributes)) rvtFarGeo.setAttribute(name, attr);
    rvtFarGeo.setIndex(rvtFarIndexAttr);
    rvtFarGeo.setDrawRange(0, 0);
    const rvtFarMesh = new THREE.Mesh(rvtFarGeo, rangesRvtMat);
    rvtFarMesh.name = "Ranges RVT Far";
    rvtFarMesh.receiveShadow = false;
    rvtFarMesh.frustumCulled = false;

    mesh.frustumCulled = false;
    mesh.add(rvtMesh, rvtFarMesh);

    const frustum = new FastFrustum();
    const camPos = new THREE.Vector3();
    // Account for the oblique directional sun shadow frustum footprint on y = 0:
    // ortho half-width 153.6 stretches along Z by 1/sin(atan(pitch)) (~276-310 wu) and shifts in X by bearing.
    const shadowExtentX = Math.ceil(154 + 160 * Math.abs(bearing) / Math.max(0.25, pitch)) + 8;
    const shadowExtentZ = Math.ceil(154 / Math.sin(Math.atan(pitch))) + 16;
    const unshadowedFar = {
      geo: rvtFarGeo,
      live: rvtFarLive,
      indexAttr: rvtFarIndexAttr,
      isShadowed: (bk: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
        bk.maxX >= -shadowExtentX && bk.minX <= shadowExtentX &&
        bk.maxZ >= -shadowExtentZ && bk.minZ <= shadowExtentZ,
    };
    allocation.onBake((renderer, _camera, _full, stepOnly) => {
      if (rangesCulleBoundsDirty) {
        culler.refreshBounds(geometry);
        rangesCulleBoundsDirty = false;
      }
      return rangesRvt!.bakePending(
        renderer,
        mesh,
        rangeBakeMat!,
        () => culler.showAll(geometry),
        landFiller,
        stepOnly ? 1 : Infinity,
      ) > 0;
    });
    allocation.onCull((camera, full, lossless) => {
      if (full) {
        culler.showAll(geometry);
        rvtGeo.setDrawRange(0, 0);
        rvtFarGeo.setDrawRange(0, 0);
        return;
      }
      frustum.update(camera);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      const nearSq = lossless ? 220 * 220 : 195 * 195;
      const cliffMaxSq = lossless ? 340 * 340 : 250 * 250;
      const cliffCut = lossless ? 0.52 : 0.42;
      culler.cullAndSplit(
        geometry,
        rvtGeo,
        rvtLive,
        rvtIndexAttr,
        frustum,
        camPos.x,
        camPos.y,
        camPos.z,
        (bk, d2) => d2 < nearSq || (d2 < cliffMaxSq && bk.minNormalY < cliffCut),
        6,
        unshadowedFar,
      );
    });
  }

  return {
    mesh,
    patch,
    build,
    invalidateRvt: () => rangesRvt?.invalidate(),
    compileBake: async (renderer: THREE.WebGPURenderer) => {
      if (rangesRvt && rangeBakeMat) await rangesRvt.compileBake(renderer, mesh, rangeBakeMat, landFiller);
    },
  };
}
