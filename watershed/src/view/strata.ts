import * as THREE from "three/webgpu";
import { dFdx, dFdy, dot, mix, normalWorldGeometry, positionWorld, texture, vec2, vec3 } from "three/tsl";
import { basin, key } from "./place.ts";

// The two tangent slopes and the occluded rock tone share a mip chain.
// Use relative URLs so a valley only requests the two tiles it needs.
async function tile(url: URL) {
  const map = await new THREE.TextureLoader().loadAsync(url.href).catch(() => {
    // Keep the procedural surface playable if an optional map is offline.
    const flat = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    flat.needsUpdate = true;
    return flat;
  });
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 2;
  return map;
}
const [rock, soil] = await Promise.all([
  tile(basin ? new URL("./surfaces/cliff_side.jpg", import.meta.url) : new URL("./surfaces/marble_cliff_04.jpg", import.meta.url)),
  tile(basin ? new URL("./surfaces/aerial_ground_rock.jpg", import.meta.url) : new URL("./surfaces/aerial_grass_rock.jpg", import.meta.url)),
]);

// Align the hard beds across faces and outcrops. Resolve splits along the
// two horizontal axes, cutting over sharply to avoid soft double images.
export function rockSurface(drift: THREE.Node<"vec2">) {
  const p = positionWorld;
  const n = normalWorldGeometry;
  // Deform across the rock face more than vertically so beds stay level.
  const u = p.x.add(p.z.mul(0.17)).add(drift.x.mul(12));
  const v = p.z.sub(p.x.mul(0.17)).add(drift.y.mul(12));
  const height = p.y.add(drift.y.mul(3)).add(p.x.mul(basin ? 0.046 : -0.24)).sub(p.z.mul(0.054));
  const scale = basin ? 0.044 : 0.032;
  const x = texture(rock, vec2(u.add(height.mul(basin ? 0.025 : 0.28)), height).mul(scale));
  const z = texture(rock, vec2(v, height).mul(scale).add(0.32));
  const w = n.z.pow2().div(n.z.pow2().add(n.x.pow2()).add(0.001)).smoothstep(0.18, 0.82);
  const wall = mix(z, x, w).sub(0.5);
  const plane = texture(rock, vec2(u, v).mul(0.065)).sub(0.5);
  const top = n.y.abs().smoothstep(0.58, 0.92);
  const face = vec3(x.r.sub(0.5).mul(w), wall.g, z.r.sub(0.5).mul(w.oneMinus()));
  return {
    slope: mix(face, vec3(plane.r, 0, plane.g), top).mul(basin ? 2.65 : 1.46),
    tone: mix(wall.b, plane.b, top),
  };
}

// Paint smaller patches than a source tile. Neighbouring triangles use
// the same random offsets along their shared edge. Derivatives come from
// the continuous projection so the mip choice ignores the offset jumps.
export function debris(drift: THREE.Node<"vec2">) {
  const p = positionWorld.xz;
  const rate = basin ? 0.066 : 0.052;
  const uv = p.add(drift.mul(5)).mul(rate);
  const dx = dFdx(uv), dy = dFdy(uv);
  // Skew into an equilateral lattice. The two corners on the diagonal
  // belong to both triangles. The sign picks the third corner.
  const skew = uv.y.mul(1 / Math.sqrt(3));
  const grid = vec2(uv.x.sub(skew), skew.mul(2)).mul(2.68);
  const cell = grid.floor(), f = grid.fract();
  const edge = f.x.add(f.y).sub(1);
  const corner = edge.greaterThan(0).select(1, 0);
  function patch(id: THREE.Node<"vec2">) {
    const hash = vec2(dot(id, vec2(0.06711, 0.83569)), dot(id, vec2(0.6134, 0.2377))).add((key % 997) / 997).fract();
    const shift = hash.mul(hash.add(2.4)).mul(9.14).fract();
    return texture(soil, uv.add(shift)).grad(dx, dy).rgb.sub(0.5);
  }
  // Normalize the barycentric weights by length to preserve contrast.
  const w = vec3(f.x.min(f.y.oneMinus()), f.y.min(f.x.oneMinus()), edge.abs()).normalize();
  const dirt = patch(cell.add(vec2(1, 0))).mul(w.x)
    .add(patch(cell.add(vec2(0, 1))).mul(w.y))
    .add(patch(cell.add(corner)).mul(w.z));
  const q = p.sub(drift.yx.mul(8));
  const rotated = vec2(q.x.mul(0.8).add(q.y.mul(0.6)), q.y.mul(0.8).sub(q.x.mul(0.6)));
  const t = texture(soil, rotated.mul(rate * 3.21)).sub(0.5);
  const fineGrain = vec3(t.x.mul(0.8).sub(t.y.mul(0.6)), t.y.mul(0.8).add(t.x.mul(0.6)), t.b);
  return { dirt, fineGrain };
}
