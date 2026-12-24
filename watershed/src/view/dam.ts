import {active as raking,look as R} from "./high-water/preview.ts";
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { centre, index, point, type Site } from "../reach/plan.ts";
import { at } from "../reach/domain.ts";
import { SEASON_STEPS } from "../tuning.ts";
import { basin } from "./place.ts";

const stone = basin ? 0xb07c55 : 0x837e71;
const timber = basin ? 0x874728 : 0x714735;
const still = matchMedia("(prefers-reduced-motion: reduce)");

// A tileable wood texture in board space. Board UVs stay attached as
// the stoplogs slide. A mip chain filters out unresolved grain at distance.
let cedarMap: THREE.DataTexture | undefined;
function cedar() {
  if (cedarMap) return cedarMap;
  const n = 256, data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i * 2 * Math.PI / n, v = j * 2 * Math.PI / n;
    const fibre = v * 8 + .67 * Math.sin(u + v * 2) + .36 * Math.sin(2 * u - v) + .14 * Math.cos(5 * u + 4 * v);
    const knot = Math.exp(4 * (Math.cos(u - v) - 1) + 9 * (Math.cos(v - .4) - 1));
    const grain = 221 + 12 * Math.cos(fibre) + 8 * Math.sin(fibre * 3 + u) + 6 * Math.cos(53 * v + 5 * u) - 26 * knot;
    const o = 4 * (j * n + i);
    data[o] = grain;
    data[o + 1] = grain - 5;
    data[o + 2] = grain - 13;
    data[o + 3] = 255;
  }
  const map = new THREE.DataTexture(data, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return (cedarMap = map);
}

// Share static joinery, timber, foam, and hint materials across all plinths, dams,
// and flags to eliminate redundant materials and speed up startup shader compilation.
let stoneJoineryMat: THREE.MeshStandardMaterial | undefined;
let woodJoineryMat: THREE.MeshStandardMaterial | undefined;
let foamMat: THREE.MeshBasicMaterial | undefined;
const hintMats = new Map<number, THREE.MeshBasicMaterial>();
function sharedStoneMaterial() {
  return (stoneJoineryMat ??= new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: raking ? 0.76 : 0.86,
  }));
}
function sharedWoodMaterial() {
  return (woodJoineryMat ??= new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: raking ? 0.56 : 0.86,
    map: raking ? cedar() : null,
  }));
}
function sharedFoamMaterial() {
  return (foamMat ??= new THREE.MeshBasicMaterial({ color: 0xe1eee4 }));
}
function sharedHintMaterial(color: number) {
  let mat = hintMats.get(color);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color });
    hintMats.set(color, mat);
  }
  return mat;
}

// Bake joinery and stone courses into one vertex-coloured draw per moving part.
function joinery(wood=false) {
  const parts: THREE.BufferGeometry[] = [];
  function block(x: number, y: number, z: number, w: number, h: number, d: number, paint: THREE.ColorRepresentation, lean = 0) {
    const part = new THREE.BoxGeometry(w, h, d).rotateX(lean).translate(x, y, z);
    const tint = new THREE.Color(paint).multiplyScalar(0.89 + 0.11 * Math.sin(parts.length * 73));
    const color = new THREE.BufferAttribute(new Float32Array(part.attributes.position.count * 3), 3);
    for (let i = 0; i < color.count; i++) color.setXYZ(i, tint.r, tint.g, tint.b);
    part.setAttribute("color", color);
    if(raking && wood){
      const uv=part.attributes.uv;
      for(let i=0;i<uv.count;i++){
        const x=uv.getX(i),y=uv.getY(i);
        uv.setXY(i,(h>w?y*h:x*w)*.44+.37*parts.length,(h>w?x*w:y*h)*.83+.618*parts.length);
      }
    }
    parts.push(part);
  }
  function bake() {
    const material = wood ? sharedWoodMaterial() : sharedStoneMaterial();
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    if(raking){
      const paint=mesh.geometry.attributes.color;
      for(let i=0;i<paint.count;i++){
        const k=1+R.joineryFill*(paint.getX(i)>.8?0:wood?1.65:1.42);
        paint.setXYZ(i,paint.getX(i)*k,paint.getY(i)*k,paint.getZ(i)*k);
      }
    }
    mesh.castShadow = mesh.receiveShadow = true;
    for (const part of parts) part.dispose();
    return mesh;
  }
  return { block, bake };
}

export function footing(
  foot: { width: number; depth: number },
  door: { x: number; z: number },
  mark: number,
  standing: number,
  ground: (x: number, z: number) => number,
) {
  const base = joinery(),
    gauge = joinery();
  for (let j = 0; j < 6; j++) {
    base.block(0, 0.06 + j * 0.18, 0, foot.width + 0.15 + (j % 2) * 0.03, 0.172, foot.depth + 0.16, stone);
  }
  for (let i = 0; i < 6; i++) {
    const z = door.z + 0.09 + i * 0.19;
    const bottom = ground(door.x, z) - 0.14,
      top = 1.29 - i * 0.195;
    base.block(door.x, (top + bottom) / 2, z, 0.74, Math.max(0.06, top - bottom), 0.2, stone);
  }
  // Fixed high-water stain and the contrasting brass edge on the moving step.
  const x = door.x + 0.5,
    z = door.z + 0.06;
  gauge.block(x, 0.45, z, 0.105, 1.85, 0.1, 0x583f30);
  if (mark) gauge.block(x, mark * 0.075, z, 0.155, 0.038 + 0.012 * standing, 0.14, 0xd8ebde);
  const lip = joinery();
  lip.block(door.x, 0.28, door.z, 0.7, 0.045, 0.2, 0xffcd79);
  const plinth = base.bake(),
    edge = lip.bake(),
    post = gauge.bake();
  post.userData.staff=true;
  function lift(amount: number) {
    plinth.visible = amount > 0.001;
    plinth.position.y = amount - 1;
    edge.position.y = amount;
  }
  return { plinth, edge, post, lift };
}

export function buildDam(
  scene: THREE.Scene,
  s: Site,
  terrain: Float32Array,
  water: Float32Array,
  current: Uint8Array,
) {
  const c = centre(s),
    span = s.length;
  const group = new THREE.Group();
  group.position.set(c.x - 127.5, s.crest, c.y - 127.5);
  group.rotation.y = -Math.atan2(s.dy, s.dx);
  const posts = joinery(),
    gate = joinery(true),
    flags = joinery();
  const cloth = getComputedStyle(document.documentElement).getPropertyValue("--flag-cloth").trim() || "#ff4f93";
  const downstream = s.direction * (s.dy ? -1 : 1);
  for (const side of [-1, 1]) {
    const bank = point(s, side < 0 ? -1 : span);
    const top = Math.max(0.35, terrain[index(bank)] - s.crest + 0.28);
    const x = side * (span / 2 + 0.43);
    for (let j = 0; j < 6; j++) {
      const height = (top + 2.2) / 6;
      posts.block(x, top - (j + 0.5) * height, 0, 1.02 + 0.06 * (j % 2), height - 0.012, 2.1 + 0.14 * j, stone);
    }
    flags.block(x, top + 0.85, 0, 0.22, 2, 0.23, timber);
    flags.block(x + side * 0.48, top + 1.43, 0, 0.98, 0.59, 0.095, cloth);
    flags.block(x, top + 0.91, 0, 0.29, 0.16, 0.29, 0xffe7bb);
  }
  const survey = posts.bake(),
    candidate = flags.bake();
  // Each stack reaches its own surveyed invert. Upstream facing boards
  // hide the raised lattice, with braces leaning onto the downstream bed.
  for (let j = 0; j < span; j++) {
    const p = point(s, j),
      x = j - (span - 1) / 2;
    const depth = s.crest - terrain[index(p)];
    const count = Math.ceil((depth + 0.15) / 0.28);
    const height = (depth + 0.15) / count;
    for (let r = 0; r < count; r++)
      gate.block(x, 0.04 - (r + 0.5) * height, 0, 1.01, height - 0.009, 1.22, timber);
    if (j % 2 === 0) {
      gate.block(x, -depth / 2 + 0.15, downstream * 0.62, 0.24, depth + 0.68, 0.26, 0x422f23);
      gate.block(x, 0.43, downstream * 0.62, 0.29, 0.12, 0.32, 0xc89c62);
      const foot = terrain[index(p) + s.direction * (s.dy ? 1 : 256)];
      const drop = Math.max(0.1, s.crest - foot + 0.36);
      gate.block(
        x,
        0.26 - drop / 2,
        downstream * 0.99,
        0.18,
        Math.hypot(drop, 0.75),
        0.18,
        0x836045,
        -downstream * Math.atan2(0.75, drop),
      );
    }
  }
  gate.block(0, 0.105, 0, span + 0.22, 0.18, 1.35, 0xb6844c);
  gate.block(0, 0.22, -downstream * 0.39, span, 0.065, 0.14, 0xffce80);
  const logs = gate.bake();
  survey.userData.abutments=true;
  survey.userData.site=s.id;
  group.add(survey, logs, candidate);
  scene.add(group);
  const foam = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 6, 4),
    sharedFoamMaterial(),
    span,
  );
  foam.frustumCulled = false;
  scene.add(foam);
  const particle = new THREE.Object3D();
  const hints = new THREE.Group();
  group.add(hints);
  for (const [indices, color] of [
    [s.pool, 0xfffae0],
    [s.exposed, 0xffc16d],
  ] as const) {
    if (!indices.length) continue;
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.25, 0.085, 0.24),
      sharedHintMaterial(color),
      indices.length,
    );
    indices.forEach((i, j) => {
      const u = (i % 256) - c.x,
        v = (i >> 8) - c.y;
      particle.position.set(s.dx * u + s.dy * v, terrain[i] + water[i] - s.crest + 0.16, s.dx * v - s.dy * u);
      particle.scale.setScalar(1);
      particle.updateMatrix();
      mesh.setMatrixAt(j, particle.matrix);
    });
    hints.add(mesh);
  }
  let amount = 0;
  let lastShadowAmount = -1;
  // Keep the timber rigid as the gate withdraws into a bank housing.
  // Clip translated boards at the abutment instead of stretching the mesh.
  const positions = logs.geometry.attributes.position;
  const built = positions.array.slice();
  logs.frustumCulled = false;
  function slide(fraction: number) {
    const offset = (1 - fraction) * (span + 0.24);
    for (let j = 0; j < positions.count; j++) positions.setX(j, Math.min(span / 2 + 0.12, built[3 * j] + offset));
    positions.needsUpdate = true;
  }
  function update(selected: boolean, planning: boolean, step: number, dt: number, resolvedFoam=false) {
    const before = amount;
    const opening = Math.max(0, step - 2 * SEASON_STEPS + 1);
    if (!planning) amount = selected ? 1 - Math.min(1, opening / (still.matches ? 1 : 108)) : 0;
    else
      amount = still.matches
        ? Number(selected)
        : THREE.MathUtils.clamp(amount + (selected ? 1 : -1) * dt * 5, 0, 1);
    group.visible = planning || selected;
    hints.visible = planning && selected;
    candidate.visible = planning || selected;
    survey.visible = selected || amount > 0;
    logs.visible = amount > 0;
    // Withdraw the stoplogs horizontally, clearing the entire wetted span.
    if (before !== amount) {
      slide(amount);
      // Throttle full 4096^2 directional shadow rebuilds during smooth gate animation
      // (~3 shadow updates across the 200 ms slide instead of 12 back-to-back rebuilds)
      // while always snapping cleanly at fully closed (1) and fully open (0).
      if (amount === 0 || amount === 1 || Math.abs(amount - lastShadowAmount) >= 0.34) {
        lastShadowAmount = amount;
        scene.userData.invalidateShadows?.();
      }
    }
    let bubbles = 0,
      wet = 0;
    if (selected && !planning)
      for (let j = 0; j < span; j++) {
        const p = point(s, j),
          i = index(p),
          k = i + s.direction * (s.dy ? 1 : 256);
        const reach = at(k % 256, k >> 8);
        const speed = Math.hypot(current[reach * 2] - 128, current[reach * 2 + 1] - 128);
        wet = Math.max(wet, water[i]);
        // An open, level channel has no stationary foam line. A falling
        // nappe or fast initial release throws flecks into the tailwater.
        const fall = terrain[i] + water[i] - terrain[k] - water[k];
        if (resolvedFoam || opening > 260 || water[i] < 0.08 || water[k] < 0.09 || speed < 32 || fall < 0.095) continue;
        const phase = ((still.matches ? 0 : step / 95) + j * 0.618) % 1;
        const size = Math.min(0.35, speed * 0.004) * Math.sin(Math.PI * phase);
        particle.scale.set(size, 0.045, size * 1.3);
        particle.position.set(
          (k % 256) - 127.5 + s.dy * (phase - 0.35) * s.direction * 0.82,
          terrain[k] + water[k] + 0.03,
          (k >> 8) - 127.5 + s.dx * (phase - 0.35) * s.direction * 0.82,
        );
        particle.updateMatrix();
        foam.setMatrixAt(bubbles++, particle.matrix);
      }
    foam.count = bubbles;
    foam.visible = bubbles > 0;
    if (bubbles) foam.instanceMatrix.needsUpdate = true;
    if (planning || selected) {
      logs.material.color.setScalar(planning ? 1.25 : 1 - Math.min(raking ? .33 : .48, wet));
    }
    return wet > 0.12 && step < 2 * SEASON_STEPS;
  }
  return { update };
}
