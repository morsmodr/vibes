import { contacts } from "./contact.ts";
import { relief } from "./relief.ts";
import { bearing, pitch } from "./light.ts";
import { basin, study } from "./place.ts";
// The ground: a mesh of the heightfield, its colours, and the texture the water shader reads.

import { nearestWater } from "../houses.ts";
import { groves } from "./groves.ts";
import { talus } from "./stone.ts";
import { ground } from "./ground.ts";
import { createRanges } from "./ranges.ts";
import { attribute, float, texture as sample, uv, vec2 } from "three/tsl";
import * as THREE from "three/webgpu";
import { valleyFocus, type Rect } from "../terrain.ts";

/** An n×n vertex grid in the XZ plane, centred, cell world units apart; vertex i = row * n + col. */
export function gridGeometry(n: number, cell: number) {
  // Both water and land used to grow four JS arrays, copy them to the
  // GPU layout and rotate every vertex. Write straight into the final grid.
  const last = n - 1, half = last * cell / 2;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(positions.length);
  const uv = new Float32Array(n * n * 2);
  const Index = n * n > 65535 ? Uint32Array : Uint16Array;
  const indices = new Index(last * last * 6);
  let k = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      positions[3 * i] = x * cell - half;
      positions[3 * i + 2] = y * cell - half;
      normals[3 * i + 1] = 1;
      uv[2 * i] = x / last;
      uv[2 * i + 1] = 1 - y / last;
      if (x === last || y === last) continue;
      indices[k++] = i;
      indices[k++] = i + n;
      indices[k++] = i + 1;
      indices[k++] = i + n;
      indices[k++] = i + n + 1;
      indices[k++] = i + 1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

function gridTexture(n: number, data: Float32Array) {
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

const meadow = new THREE.Color(basin ? "#b0a18a" : "#9ab16f");
const reeds = new THREE.Color(basin ? "#a88b76" : "#63975f");
const forest = new THREE.Color(basin ? "#85514a" : "#245846");
const stone = new THREE.Color(basin ? "#865352" : "#677777");
const scree = new THREE.Color(basin ? "#bb7c63" : "#918d82");
const snow = new THREE.Color(basin ? "#d9a471" : "#e1e7e1");
const { smoothstep } = THREE.MathUtils;

/** A continuous mix from valley grasses to steep, exposed rock. */
function soil(c: THREE.Color, height: number, slope: number, hollow: number) {
  c.copy(meadow).lerp(reeds, smoothstep(height, 2, 13));
  c.lerp(forest, smoothstep(height + slope * 4, 9, 23));
  c.lerp(stone, smoothstep(slope, 0.59, 1.4));
  c.lerp(scree, smoothstep(height, 25, 47) * 0.7);
  c.lerp(snow, smoothstep(height - slope * (basin ? 2.6 : 5.2), 29, 48));
  // Sheltered gullies hold more moisture. High shoulders dry first.
  return c.multiplyScalar(1 - 0.26 * THREE.MathUtils.clamp(hollow, -0.6, 1));
}

// The worker streams a single grid for the lifetime of the stage. Keep its
// CPU view for camera placement and drying soil, without GPU readback.
export let waterDepth: Float32Array | undefined;
let depthTexture: THREE.DataTexture | undefined;
export function floatTexture(n: number, data: Float32Array) {
  waterDepth = data;
  depthTexture = gridTexture(n, data);
  return depthTexture;
}

// Sweep two sun elevations down the grid. The separation grows behind
// a distant ridge and collapses at contact. Leave the regular shadow
// map in charge of small casters and the ground immediately under them.
function ridgeLight(n: number, cell: number, heights: Float32Array, geometry: THREE.BufferGeometry) {
  // WebGPU requires a four-byte stride. Padding here lets a field edit
  // upload just its changed rows without Three repacking every vertex.
  const stride = 4;
  const light = new Uint8Array(n * n * stride);
  const ramp = new THREE.BufferAttribute(light, stride, true);
  geometry.setAttribute("penumbra", ramp);
  const lo = new Float32Array(n * n), hi = new Float32Array(n * n);
  const reach = Math.abs(bearing);
  const step = bearing < 0 ? -1 : 1;
  const fall = pitch * cell, spread = 0.06 * cell;
  return ({ x0, y0, w, h }: Rect) => {
    let y = y0;
    if (y === 0) {
      lo.set(heights.subarray(0, n));
      hi.set(heights.subarray(0, n));
      y++;
    }
    // A stroke can affect cells downstream of its rectangle. Stop at
    // the first unchanged horizon beyond it and upload just those rows.
    for (; y < n; y++) {
      let changed = false;
      // Each row can carry a change one column farther from the sun.
      const first = step > 0 ? Math.max(0, x0 - (y - y0)) : x0;
      const end = step < 0 ? Math.min(n, x0 + w + y - y0) : x0 + w;
      for (let x = first; x < end; x++) {
        const i = y * n + x, prev = i - n;
        const side = x + step < 0 || x + step >= n ? prev : prev + step;
        const bottom = lo[prev] + reach * (lo[side] - lo[prev]) - fall - spread;
        const top = hi[prev] + reach * (hi[side] - hi[prev]) - fall + spread;
        const oldLo = lo[i], oldHi = hi[i];
        lo[i] = Math.max(heights[i], bottom);
        hi[i] = Math.max(heights[i], top);
        if (lo[i] !== oldLo || hi[i] !== oldHi) changed = true;
        const width = top - bottom;
        const weight = Math.min(1, Math.max(0, (width / cell - 0.36) * 0.96));
        const sun = Math.min(1, Math.max(0, (heights[i] - bottom) / width));
        // Premultiply so the interpolated edge mixes cleanly with contact shadows.
        light[i * stride] = weight * 255;
        light[i * stride + 1] = weight * sun * 255;
      }
      if (!changed && y >= y0 + h) break;
    }
    ramp.addUpdateRange(stride * n * y0, stride * n * (Math.min(n, y + 1) - y0));
    ramp.needsUpdate = true;
  };
}

/** Adds the ground to the scene. heights is shared, not copied: edit it, then call patch. */
export function createLand(scene: THREE.Scene, n: number, cell: number, heights: Float32Array) {
  const focus = valleyFocus(heights, n);
  const half = (n - 1) / 2;
  const index = (p: number) => THREE.MathUtils.clamp(Math.round(p / cell + half), 0, n - 1);
  // Snap the catchment focus to flowing water on the first depth upload.
  const aim = (x: number, y: number) => scene.userData.frameValley?.((x - half) * cell, (y - half) * cell,
    (wx: number, wz: number) => heights[index(wz) * n + index(wx)]);
  aim(focus.x, focus.y);
  let slopeMesh: { patch(rect: Rect): void } | undefined;
  let stones: ReturnType<typeof talus> | undefined;
  let floodplain: ReturnType<typeof nearestWater> | undefined;
  let trees: ReturnType<typeof groves> | undefined;
  // The ground and its perimeter don't depend on water. Start them on
  // receipt of the carved grid, even if the 600 warm-up steps are pending.
  const all = { x0: 0, y0: 0, w: n, h: n };
  let prepared = false, preparing = false, changed = false;
  function* dry() {
    for (let y = 0; y < n; y += 48) {
      update({ x0: 0, y0: y, w: n, h: Math.min(48, n - y) });
      yield;
    }
    refreshLight(all);
    yield* ranges.build();
    prepared = true;
    if (changed) refreshGround();
    performance.mark("watershed-mesh");
    if (!waterDepth) scene.userData.primeGround?.(() => !waterDepth);
  }
  function refreshGround() {
    changed = true;
    if (!prepared) return;
    update(all);
    refreshLight(all);
    ranges.patch();
    texture.needsUpdate = true;
  }
  function* finish(waterDepth: Float32Array) {
    stones = talus(n, cell, heights, waterDepth);
    yield;
    // The mature vegetation follows the initial river, even after a diversion.
    floodplain = nearestWater(n, heights, waterDepth, basin ? 18 : 21);
    const { distance, surface } = floodplain;
    yield;
    const stand = groves(n, cell, heights, waterDepth, distance, surface);
    trees = stand;
    yield;
    for (let i = 0; i < heights.length; i++) {
      c.fromBufferAttribute(col, i);
      riparian(i, c);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    ranges.patch();
    yield;
    const rock = yield* relief(geometry, n, waterDepth, cell);
    slopeMesh = rock;
    mesh.geometry = rock.geometry;
    scene.add(stones.mesh, trees.mesh, trees.brush);
    const debris = stones.mesh;
    footprints.update(stand.mesh, stand.brush, debris);
    // Homes and fields enter as groups after the first depth upload.
    // Clear their immediate surroundings once, after placement.
    let seen = 0;
    scene.userData.clearSites = () => {
      if (seen === scene.children.length) return;
      while (seen < scene.children.length) {
        const site = scene.children[seen++];
        if (!(site instanceof THREE.Group)) continue;
        stand.patch({ x0: index(site.position.x) - 5, y0: index(site.position.z) - 5, w: 10, h: 10 });
        scene.userData.invalidateShadows?.();
      }
      footprints.update(stand.mesh, stand.brush, debris);
    };
    let best = Infinity, target = -1;
    for (let i = 0; i < waterDepth.length; i++) {
      const x = i % n, y = Math.floor(i / n);
      if (waterDepth[i] < 0.35 || y < n * 0.48 || y > n * 0.74) continue;
      const cost = (x - half) ** 2 + 8 * (y - 0.61 * n) ** 2 + 0.42 * (x - focus.x) ** 2;
      if (cost < best) { best = cost; target = i; }
    }
    if (target >= 0) aim(target % n, Math.floor(target / n));
    delete scene.userData.firstWater;
  }
  function run(work: Generator) {
    function advance() {
      const until = performance.now() + 7;
      while (!work.next().done) {
        if (!study && performance.now() >= until) {
          const tasks = (globalThis as { scheduler?: { yield?(): Promise<void> } }).scheduler;
          if (tasks?.yield) void tasks.yield().then(advance);
          else setTimeout(advance, 0);
          return;
        }
      }
      preparing = false;
    }
    preparing = true;
    advance();
  }
  const prepareGround = () => run(dry());
  scene.userData.firstWater = () => {
    if (preparing || !waterDepth) return;
    if (!prepared) prepareGround();
    if (!prepared) return;
    run(finish(waterDepth));
  };
  const geometry = gridGeometry(n, cell);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(n * n * 3);
  const col = new THREE.BufferAttribute(colors, 3);
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  geometry.setAttribute("color", col);
  const grass = new THREE.Color(basin ? "#c5a17f" : "#c6ae61"), moss = new THREE.Color(basin ? "#826128" : "#11644a");
  const c = new THREE.Color(), v = new THREE.Vector3();
  const sedge = new THREE.Color(basin ? "#465f44" : "#29704b");
  function riparian(i: number, color: THREE.Color) {
    if (!floodplain) return;
    const { distance, surface } = floodplain;
    const reach = 1 - smoothstep(distance[i], 1, 11);
    const damp = 1 - smoothstep(heights[i] - surface[i], 0.5, 3.2);
    color.lerp(sedge, reach * damp * (basin ? 0.82 : 0.69));
  }
  let soakedVersion = -1;
  function update(rect: Rect) {
    const x0 = Math.max(0, rect.x0 - 3), x1 = Math.min(n, rect.x0 + rect.w + 3);
    const y0 = Math.max(0, rect.y0 - 3), y1 = Math.min(n, rect.y0 + rect.h + 3);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * n + x, h = heights[i];
        if (waterDepth && waterDepth[i] >= 0.075) soakedVersion = -1;
        // Keep bank details at low elevations. Blend the high ridges
        // toward their broader grade to soften isolated bright facets.
        const w = Math.max(0, x - 3), e = Math.min(n - 1, x + 3);
        const a = Math.max(0, y - 3) * n, b = Math.min(n - 1, y + 3) * n;
        const nw = heights[a + w], ne = heights[a + e], sw = heights[b + w], se = heights[b + e];
        const west = heights[y * n + w], east = heights[y * n + e];
        const north = heights[a + x], south = heights[b + x];
        const broadX = (nw + 3 * west + sw - ne - 3 * east - se) / (30 * cell);
        const broadZ = (nw + 3 * north + ne - sw - 3 * south - se) / (30 * cell);
        const fineX = (heights[i - (x > 0 ? 1 : 0)] - heights[i + (x < n - 1 ? 1 : 0)]) / (2 * cell);
        const fineZ = (heights[i - (y > 0 ? n : 0)] - heights[i + (y < n - 1 ? n : 0)]) / (2 * cell);
        const crest = smoothstep(h, 13, 34);
        const fine = 0.38 + (0.62 - 0.21 * crest) * smoothstep(fineX * fineX + fineZ * fineZ, 0.12, 0.83);
        const dx = THREE.MathUtils.lerp(broadX, fineX, fine);
        const dz = THREE.MathUtils.lerp(broadZ, fineZ, fine);
        const hollow = (nw + ne + sw + se + 2 * (west + east + north + south) - 12 * h) / (19 * cell);
        soil(c, h, Math.sqrt(dx * dx + dz * dz), hollow);
        const exposure = THREE.MathUtils.clamp(-hollow + dx * 0.33, -1, 1);
        c.lerp(exposure > 0 ? grass : moss, Math.abs(exposure) * (1 - smoothstep(h, 13, 25)) * 0.6);
        riparian(i, c);
        v.set(dx, 1, dz).normalize();
        col.setXYZ(i, c.r, c.g, c.b);
        pos.setY(i, h);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
    }
    for (const attribute of [pos, normal, col]) {
      attribute.addUpdateRange(y0 * n * 3, (y1 - y0) * n * 3);
      attribute.needsUpdate = true;
    }
  }
  // sample the same CPU depth as the surface, but interpolate the soil response
  const moisture = new Uint8Array(2 * n * n);
  const wet = new THREE.DataTexture(moisture, n, n, THREE.RGFormat);
  wet.minFilter = wet.magFilter = THREE.LinearFilter;
  wet.needsUpdate = true;
  const soilUV = vec2(uv().x, float(1).sub(uv().y)).mul((n - 1) / n).add(0.5 / n);
  const wetness = sample(wet, soilUV);
  const footprints = contacts(n, cell);
  const contact = sample(footprints.map, soilUV).r;
  const material = ground(wetness.r, wetness.g, undefined, contact);
  const refreshLight = ridgeLight(n, cell, heights, geometry);
  const penumbra = attribute("penumbra", "vec4");
  // Three passes the filtered shadow here even though its type declares a zero-argument callback.
  Object.assign(material, {
    receivedShadowNode: (shadow: THREE.Node<"float">) => shadow.mul(penumbra.x.oneMinus()).add(penumbra.y),
  });
  const mesh = new THREE.Mesh(geometry, material);
  const neighbors = [-n, n, -1, 1, -n - 1, -n + 1, n - 1, n + 1];
  // Soil dries over seconds. Let the river animate at full rate and
  // refresh its damp fringe at most 24 times per second.
  let elapsed = 0;
  let drying = false;
  const saturation = new Float32Array(n * n);
  scene.userData.soak = (dt: number) => {
    // The worker pauses during planning. A stroke away from the river
    // needs neither a full-grid soil pass nor another texture upload.
    if (!waterDepth || !depthTexture || (!drying && depthTexture.version === soakedVersion)) return;
    elapsed += dt;
    if (elapsed < 1 / 24 && soakedVersion !== -1) return;
    soakedVersion = depthTexture.version;
    drying = false;
    // Keep the decay in floats. Rounding a byte every frame makes the
    // drying time depend on frame rate and can leave a permanent stain.
    const retention = Math.exp(-elapsed / 4);
    elapsed = 0;
    for (let i = 0; i < saturation.length; i++) {
      const target = Math.min(1, waterDepth[i] * 4);
      saturation[i] = Math.max(saturation[i] * retention, target);
      if (saturation[i] - target > 1 / 255) drying = true;
      moisture[2 * i] = saturation[i] * 255;
      moisture[2 * i + 1] = Math.min(255, waterDepth[i] * 1900);
    }
    // Spread a narrow sediment line up the gently sloping bank. A cliff
    // touching the same river stays rock, not an apron of sand.
    for (let i = n; i < saturation.length - n; i++) {
      if (waterDepth[i] < 0.075 || i % n === 0 || i % n === n - 1) continue;
      const top = heights[i] + waterDepth[i] + 0.48;
      for (const offset of neighbors) {
        const j = i + offset;
        const index = 2 * j + 1;
        moisture[index] = Math.max(moisture[index], Math.min(255, (top - heights[j]) * 430));
      }
    }
    wet.needsUpdate = true;
  };
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  const ranges = createRanges(n, cell, heights, colors, normal, wet);
  const texture = gridTexture(n, heights); // shares the array, so edits reach the water shader
  scene.add(mesh, ranges.mesh);

  return {
    prepareGround, refreshGround,
    /** Ground heights as a texture, for shaders. */
    texture,
    /** Shows the cells of rect after their heights changed. */
    patch(rect: Rect) {
      update(rect);
      refreshLight(rect);
      slopeMesh?.patch(rect);
      stones?.patch(rect);
      trees?.patch(rect);
      if (trees && stones) footprints.update(trees.mesh, trees.brush, stones.mesh);
      scene.userData.invalidateShadows?.();
      texture.needsUpdate = true;
      if (rect.x0 <= 3 || rect.y0 <= 3 || rect.x0 + rect.w >= n - 3 || rect.y0 + rect.h >= n - 3) {
        ranges.patch();
      }
    },
  };
}

export type Land = ReturnType<typeof createLand>;
