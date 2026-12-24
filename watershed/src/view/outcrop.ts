import { plantBreeze } from "./wind.ts";
import { habitat, rockMaps } from "./topsoil.ts";
import * as THREE from "three/webgpu";
import {
  attribute,
  dot, float,
  mix,
  normalize,
  normalWorldGeometry,
  positionGeometry,
  positionLocal,
  smoothstep,
  varying,
  positionWorld,
  texture,
  transformNormalToView,
  vec2,
  vec3,
} from "three/tsl";
import { seededRandom } from "../random.ts";
import { clock, daylight, groundLight, storm, sunshine } from "./atmosphere.ts";
import { basin } from "./place.ts";
import { fractures } from "./stone.ts";
import { rockSurface } from "./strata.ts";

const webgpuCapable =
  typeof navigator !== "undefined" &&
  !!navigator.gpu &&
  !(typeof location !== "undefined" && new URLSearchParams(location.search).has("cpu"));

// Follow a fractured perimeter up through recessed courses. Adjacent
// courses share a joint but split apart where the shale has worn away.
export function block(seed: number, loose: boolean) {
  const random = seededRandom(seed);
  const verts: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const rings = loose
    ? [
        [-1, 0.51],
        [-0.56, 0.91],
        [0.29, 1],
        [0.83, 0.79],
        [1, 0.38],
      ]
    : [
        [-1, 0.51],
        [-0.83, 0.84],
        [-0.46, 0.89],
        [-0.31, 0.76],
        [-0.2, 0.95],
        [0.36, 0.99],
        [0.46, 0.94],
        [0.53, 1],
        [0.82, 0.99],
        [0.95, 0.84],
        [1, 0.57],
      ];
  const sides = loose ? (webgpuCapable ? 10 : 6) : (webgpuCapable ? 16 : 12);
  const p = Array.from({ length: sides }, (_, i) => {
    const a = ((i + 0.22 + random() * 0.39) * 2 * Math.PI) / sides;
    const x = Math.cos(a),
      z = Math.sin(a),
      power = loose ? 2.9 : 5.2;
    const r = (0.79 + random() * 0.23) / Math.pow(Math.abs(x) ** power + Math.abs(z) ** power, 1 / power);
    return [x * r, z * r, random() - 0.5, random() - 0.5];
  });
  const tilt = (random() - 0.5) * (loose ? 0.6 : 0.39);
  for (const [j, [y, w]] of rings.entries()) {
    const tone = 0.58 + y * 0.23 + random() * 0.21 + w * 0.14;
    for (let i = 0; i < sides; i++) {
      const [x, z, u, v] = p[i],
        r = w * (0.91 + random() * 0.14);
      verts.push(x * r + y * u * 0.18, y + x * tilt + v * 0.16 + (random() - 0.5) * 0.067, z * r + y * 0.079);
      const c = tone * (0.84 + random() * 0.21);
      colors.push(c, c, c);
      const a = j * sides + i,
        b = j * sides + ((i + 1) % sides);
      if (j) indices.push(a - sides, a, b, a - sides, b, b - sides);
      if (i > 0 && i < sides - 1) {
        if (j === 0) indices.push(0, a, b);
        if (j === rings.length - 1) indices.push(j * sides, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Compact 20-triangle faceted pebble LOD1 geometry matching block(seed, true). */
export function blockLod(seed: number) {
  const random = seededRandom(seed);
  const verts: number[] = [], colors: number[] = [], indices: number[] = [];
  const rings = [[-1, 0.48], [0.05, 0.98], [1, 0.42]];
  const sides = 4;
  const p = Array.from({ length: sides }, (_, i) => {
    const a = ((i + 0.25 + random() * 0.35) * 2 * Math.PI) / sides;
    const x = Math.cos(a), z = Math.sin(a);
    const r = 0.85 + random() * 0.2;
    return [x * r, z * r];
  });
  for (const [j, [y, w]] of rings.entries()) {
    const tone = 0.62 + y * 0.21 + w * 0.14;
    for (let i = 0; i < sides; i++) {
      const [x, z] = p[i];
      verts.push(x * w, y, z * w);
      colors.push(tone, tone, tone);
      const a = j * sides + i, b = j * sides + ((i + 1) % sides);
      if (j) indices.push(a - sides, a, b, a - sides, b, b - sides);
      if (i > 0 && i < sides - 1) {
        if (j === 0) indices.push(0, a, b);
        if (j === rings.length - 1) indices.push(j * sides, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** What ties a boulder to the slope: turf creeping up its foot, or sand in the
 *  Basin, and the light the ground around it throws back into the shade. */
function seated(mat: THREE.MeshLambertNodeMaterial | THREE.MeshStandardNodeMaterial, color: THREE.Node<"vec3">, rough: THREE.Node<"float">) {
  const foot = smoothstep(-0.22, 0.72, positionGeometry.y.add(rough.sub(0.5).mul(1.5))).oneMinus();
  const soil = basin ? vec3(0.72, 0.46, 0.3) : vec3(0.27, 0.33, 0.12);
  const body = mix(color, soil.mul(rough.mul(0.7).add(0.45)), foot.mul(basin ? 0.5 : 0.72));
  mat.emissiveNode = body.mul(basin ? vec3(0.06, 0.036, 0.025) : vec3(0.043, 0.045, 0.032))
    .mul(normalWorldGeometry.y.mul(0.3).add(0.7)).mul(daylight.mul(sunshine).mul(0.5).add(0.6)).mul(storm.mul(-0.4).add(1));
  return body.mul(groundLight).mul(storm.mul(-0.35).add(1));
}

/** Lightweight 2-tap Lambert material for distant rock chips/blocks (replaces 20-tap triplanar PBR). */
export function rockLodMaterial() {
  const mat = new THREE.MeshLambertNodeMaterial();
  mat.userData.fastShadow = true;
  const p = positionWorld;
  const h = p.y.add(p.x.mul(0.051)).sub(p.z.mul(0.024));
  const grit = texture(fractures, vec2(p.x.add(p.z.mul(0.74)), h.add(p.z.mul(0.23))).mul(vec2(0.17, 0.39)));
  mat.colorNode = seated(mat, attribute("color", "vec3")
    .mul(grit.b.mul(0.82).add(0.55))
    .mul(basin ? vec3(0.83, 0.91, 1.04) : vec3(1)), grit.a);
  return mat;
}

export function rockMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.84 });
  const p = positionWorld,
    n = normalWorldGeometry;
  const h = p.y.add(p.x.mul(0.051)).sub(p.z.mul(0.024));
  const stone = rockSurface(vec2(0));
  const grit = texture(fractures, vec2(p.x.add(p.z.mul(0.74)), h.add(p.z.mul(0.23))).mul(vec2(0.17, 0.39)));
  const tint = attribute("color", "vec3").mul(grit.b.mul(0.88).add(0.51)).mul(stone.tone.mul(2.1).add(1).max(0.25));
  const slope = stone.slope.mul(0.84).add(vec3(grit.r.sub(0.5), grit.g.sub(0.5), grit.b.sub(0.5)).mul(0.76));
  mat.normalNode = transformNormalToView(normalize(n.add(slope.sub(n.mul(dot(slope, n))))));
  const mapped = rockMaps(stone);
  mat.colorNode = seated(mat, tint
    .mul(mapped ? mix(vec3(1), mapped.cliff, 0.57) : vec3(1))
    .mul(basin ? vec3(0.83, 0.91, 1.04) : vec3(1)), grit.a);

  mat.roughnessNode = mix(mapped ? mapped.wall.r : grit.a.mul(0.27).add(0.63), 0.48, storm);
  return mat;
}

export function grassTuft() {
  const p: number[] = [],
    colors: number[] = [],
    ix: number[] = [];
  const random = seededRandom(193);
  const blades = webgpuCapable ? 17 : 10;
  for (let i = 0; i < blades; i++) {
    const a = i * 2.399,
      x = Math.cos(a),
      z = Math.sin(a),
      r = random() * 0.53;
    const h = 0.4 + random() * 0.68,
      w = 0.033 + random() * 0.04;
    const s = p.length / 3;
    for (const [dx, t] of [
      [-w, 0],
      [w, 0],
      [-w * 0.61, 0.57],
      [w * 0.61, 0.57],
      [0, 1],
    ]) {
      const b = r + 0.41 * t * t;
      p.push(x * b + z * dx + t * t * 0.27, h * t - 0.19, z * b - x * dx);
      colors.push(0.29 + t * 0.93, 0.36 + t * 0.67, 0.26 + t * 0.46);
    }
    ix.push(s, s + 1, s + 2, s + 2, s + 1, s + 3, s + 2, s + 3, s + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

export function grassMaterial() {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const blade = attribute("color", "vec3");
  const tip = blade.r.sub(.29).max(0);
  const exposure = texture(habitat, positionLocal.xz.div(256).add(.5)).level(float(0)).a;
  const bend = plantBreeze(positionLocal.xz, clock, storm).mul(exposure.mul(.074).add(.018)).mul(tip.mul(tip));
  mat.positionNode = positionLocal.add(vec3(bend.x, 0, bend.y));
  const sheen = varying(bend.length()).mul(daylight).mul(sunshine);
  const tint = blade.mul(groundLight).mul(storm.mul(-0.33).add(1)).mul(sheen.mul(3.6).add(1));
  mat.colorNode = tint;
  mat.emissiveNode = tint.mul(vec3(0.038, 0.044, 0.011));
  return mat;
}
