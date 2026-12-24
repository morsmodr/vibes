import * as THREE from "three/webgpu";
import type { Survey } from "../reach/survey.ts";
import type { Rect } from "../terrain.ts";

// Both rounds of edge splitting preserve the original triangle diagonal.
// Reuse those exact barycentric weights for the shadow, colour and bed.
export function surveyedLand(source: THREE.BufferGeometry, mesh: Survey, n: number) {
  const gen = surveyedLandAsync(source, mesh, n);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

export function* surveyedLandAsync(source: THREE.BufferGeometry, mesh: Survey, n: number) {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  const { position, normal, uv, exposure, shoulder } = mesh;
  const count = position.length / 3;
  const color = new Float32Array(count * 3),
    penumbra = new Uint8Array(count * 4),
    relief = new Float32Array(count);
  for (const [name, data, stride] of [
    ["position", position, 3],
    ["normal", normal, 3],
    ["uv", uv, 2],
    ["exposure", exposure, 1],
    ["shoulder", shoulder, 1],
    ["color", color, 3],
    ["penumbra", penumbra, 4],
    ["relief", relief, 1],
  ] as const)
    geometry.setAttribute(name, new THREE.BufferAttribute(data, stride, name === "penumbra"));
  if (mesh.boundingSphere) {
    const [cx, cy, cz, r] = mesh.boundingSphere;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), r);
  }

  const grid = source.attributes;
  const heights = grid.position.array,
    colors = grid.color.array,
    light = grid.penumbra.array;
  // Initialise through the same interpolation path as a stroke. Keep
  // displacement updates separate from the wider downstream shadow.
  function* refreshGen(rect?: Rect, preserve = false) {
    const ranges = (grid.penumbra as THREE.BufferAttribute).updateRanges;
    const first = rect ? Math.max(0, rect.y0 - 4) : 0;
    const last = rect ? Math.min(n, rect.y0 + rect.h + 4) : n;
    const shadowEnd = Math.min(n, Math.max(last, ...ranges.map((r) => (r.start + r.count) / (4 * n) + 1)));
    const { rows } = mesh;
    const left = rect ? rect.x0 - 4 : 0, right = rect ? rect.x0 + rect.w + 4 : n;
    // ridgeLight propagates by at most one column per downstream row.
    const spread = shadowEnd - first;
    let processed = 0;
    for (const [lo, hi, lit] of [
      [first * n, last * n, shadowEnd * n],
      [rows[first], rows[last], rows[shadowEnd]],
    ]) {
      for (let k = lo; k < lit; k++) {
        if (!rect && processed > 0 && processed % 4096 === 0) yield;
        processed++;
        const z = position[3 * k + 2] + (n - 1) / 2;
        const x = position[3 * k] + (n - 1) / 2;
        if (x < left - spread || x > right + spread) continue;
        const u = Math.min(n - 2, Math.floor(x)),
          v = Math.min(n - 2, Math.floor(z));
        const a = x - u,
          b = z - v,
          i = v * n + u;
        const j = a + b > 1 ? i + n + 1 : i,
          w = Math.abs(1 - a - b),
          r = a + b > 1 ? 1 - b : a,
          t = a + b > 1 ? 1 - a : b;

        for (let c = 0; c < 2; c++)
          penumbra[k * 4 + c] = Math.round(
            w * light[4 * j + c] + r * light[4 * (i + 1) + c] + t * light[4 * (i + n) + c],
          );
        if (z >= last || x < left || x > right) continue;

        for (let c = 0; c < 3; c++)
          color[k * 3 + c] =
            w * colors[3 * j + c] + r * colors[3 * (i + 1) + c] + t * colors[3 * (i + n) + c];
        const bed = w * heights[3 * j + 1] + r * heights[3 * (i + 1) + 1] + t * heights[3 * (i + n) + 1];
        if (!rect || preserve) {
          relief[k] = position[k * 3 + 1] - bed;
          continue;
        }
        if (x < rect.x0 - 1 || x > rect.x0 + rect.w || z < rect.y0 - 1 || z > rect.y0 + rect.h) continue;
        // Fresh earth replaces sub-cell engraving within the stroke.
        relief[k] = exposure[k] = 0;
        position[k * 3 + 1] = bed;
        if (geometry.boundingSphere) {
          const c = geometry.boundingSphere.center;
          const dist = Math.hypot(position[k * 3] - c.x, bed - c.y, position[k * 3 + 2] - c.z);
          if (dist > geometry.boundingSphere.radius) geometry.boundingSphere.radius = dist;
        }
        const normals = grid.normal.array;
        for (let c = 0; c < 3; c++)
          normal[k * 3 + c] =
            w * normals[3 * j + c] + r * normals[3 * (i + 1) + c] + t * normals[3 * (i + n) + c];
      }
      if (rect)
        for (const name of ["position", "normal", "relief", "color", "penumbra", "exposure"]) {
          const attr = geometry.attributes[name] as THREE.BufferAttribute;
          const end = name === "penumbra" ? lit : hi;
          if (end <= lo) continue;
          attr.addUpdateRange(lo * attr.itemSize, (end - lo) * attr.itemSize);
          attr.needsUpdate = true;
        }
    }
    for (const attr of Object.values(grid)) (attr as THREE.BufferAttribute).clearUpdateRanges();
  }
  function refresh(rect?: Rect, preserve = false) {
    const g = refreshGen(rect, preserve);
    while (!g.next().done) {}
  }
  yield* refreshGen();
  return { geometry, patch: refresh };
}

// Each refined triangle belongs to one parent cell. Static XZ means
// this compact spatial index survives edits. CPU picks mirror the wet
// displacement in land.ts including the bilinear moisture texture.
export function createSurveySampler(mesh: Survey, n: number, wet: Uint8Array) {
  const { position: p, indices } = mesh,
    half = (n - 1) / 2;
  const head = new Int32Array(n * n).fill(-1),
    next = new Int32Array(indices.length / 3);
  let builtIndex = 0;
  function buildChunk(end: number) {
    const limit = Math.min(end, indices.length);
    let k = builtIndex;
    for (; k < limit; k += 3) {
      const a = indices[k] * 3,
        b = indices[k + 1] * 3,
        c = indices[k + 2] * 3;
      const cell =
        Math.floor((p[a] + p[b] + p[c]) / 3 + half) +
        n * Math.floor((p[a + 2] + p[b + 2] + p[c + 2]) / 3 + half);
      next[k / 3] = head[cell];
      head[cell] = k;
    }
    builtIndex = k;
  }
  function* build() {
    while (builtIndex < indices.length) {
      buildChunk(builtIndex + 24576);
      if (builtIndex < indices.length) yield;
    }
  }
  function height(i: number) {
    if (i < n * n) return p[i * 3 + 1];
    const x = p[i * 3] + half,
      z = p[3 * i + 2] + half;
    const j = Math.floor(x) + Math.floor(z) * n,
      a = x % 1,
      b = z % 1;
    const top = wet[j * 2 + 1] * (1 - a) + wet[j * 2 + 3] * a;
    const bottom = wet[(j + n) * 2 + 1] * (1 - a) + wet[(j + n) * 2 + 3] * a;
    const damp = Math.min(1, ((top * (1 - b) + bottom * b) * 8) / 255);
    if (!damp) return p[i * 3 + 1];
    const bed =
      a + b <= 1
        ? p[j * 3 + 1] * (1 - a - b) + p[(j + 1) * 3 + 1] * a + p[(j + n) * 3 + 1] * b
        : p[(j + n + 1) * 3 + 1] * (a + b - 1) + p[(j + n) * 3 + 1] * (1 - a) + p[(j + 1) * 3 + 1] * (1 - b);
    return p[i * 3 + 1] * (1 - damp) + bed * damp;
  }
  function sample(x: number, z: number) {
    if (builtIndex < indices.length) buildChunk(indices.length);
    if (x < 0 || x > n - 1 || z < 0 || z > n - 1) return;
    const cell = Math.min(n - 2, Math.floor(x)) + n * Math.min(n - 2, Math.floor(z));
    for (let k = head[cell]; k !== -1; k = next[k / 3]) {
      const a = indices[k] * 3,
        b = indices[k + 1] * 3,
        c = indices[k + 2] * 3;
      const dx = x - half - p[a],
        dz = z - half - p[a + 2];
      const u = p[b] - p[a],
        v = p[b + 2] - p[a + 2],
        s = p[c] - p[a],
        t = p[c + 2] - p[a + 2];
      const det = u * t - v * s,
        w = (dx * t - dz * s) / det,
        r = (dz * u - dx * v) / det;
      if (w >= -1e-6 && r >= -1e-6 && w + r <= 1.000001)
        return (1 - w - r) * height(a / 3) + w * height(b / 3) + r * height(c / 3);
    }
  }
  return { build, sample };
}

export function sampleSurvey(mesh: Survey, n: number, wet: Uint8Array) {
  const s = createSurveySampler(mesh, n, wet);
  for (const _ of s.build()) {}
  return s.sample;
}
