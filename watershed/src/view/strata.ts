import * as THREE from "three/webgpu";
import { mix, normalWorldGeometry, positionWorld, texture, vec2, vec3 } from "three/tsl";
import { basin } from "./place.ts";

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
export function rockSurface() {
  const p = positionWorld;
  const n = normalWorldGeometry;
  const u = p.x.add(p.z.mul(0.17)), v = p.z.sub(p.x.mul(0.17));
  const height = p.y.add(p.x.mul(basin ? 0.046 : -0.24)).sub(p.z.mul(0.054));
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

export function debris(scale = 1) {
  const p = positionWorld;
  return texture(soil, p.xz.mul((basin ? 0.066 : 0.052) * scale)).sub(0.5);
}
