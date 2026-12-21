import type { Loss } from "../contract.ts";
import type { State } from "../reach/season.ts";
import { valleyMatch } from "./place.ts";
import { footing } from "./dam.ts";
import * as THREE from "three/webgpu";
import { attribute, positionLocal, smoothstep, texture, uniform, uv, vec3 } from "three/tsl";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { DepthAt } from "./water.ts";
import type { Proposal } from "../planting.ts";
import { cropMesh, primeCrops } from "./crops.ts";
import { FARM_RADIUS, type Farm } from "../farms.ts";
import type { Rect } from "../terrain.ts";
import { HOME } from "../tuning.ts";
import { sandbags, savedHome, sprout, sun } from "../hud/icons.ts";
import { gridGeometry, waterDepth } from "./land.ts";
import { storm } from "./atmosphere.ts";
import { basin, key } from "./place.ts";
import { chimneySmoke } from "./smoke.ts";
import { markYards } from "./yard.ts";
import { houseTexture, village } from "./architecture.ts";

const RING_POINTS = 48;
const ROOF = 1.8;

// Two staggered courses in a single draw, sharing the cottage's wet shading.
function bagRing() {
  const sack = new THREE.SphereGeometry(1, 10, 6);
  const p = sack.attributes.position;
  const round = (v: number) => Math.sign(v) * Math.abs(v) ** .6;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, round(p.getX(i)) * .49, round(p.getY(i)) * .2, round(p.getZ(i)) * .34);
  sack.computeVertexNormals();
  sack.setAttribute("finish", new THREE.BufferAttribute(new Float32Array(p.count * 4), 4));
  sack.setAttribute("pane", new THREE.BufferAttribute(new Float32Array(p.count * 2), 2));
  const parts = [];
  for (let i = 0; i < 32; i++) {
    const upper = i >= 16;
    const angle = (i + (upper ? .5 : 0)) * Math.PI / 8;
    const part = sack.clone().translate(0, upper ? .44 : .13, upper ? 2.14 : 2.24).rotateY(angle);
    const tint = new THREE.Color(upper ? "#ffe4aa" : "#d7b67d").multiplyScalar(.90 + .1 * Math.sin(i * 13));
    const colors = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
    for (let j = 0; j < p.count; j++) colors.setXYZ(j, tint.r, tint.g, tint.b);
    part.setAttribute("color", colors);
    parts.push(part);
  }
  return mergeGeometries(parts);
}

// A broken reflection around the foot of the cottage. Share the light pattern,
// but drape each one over the actual bank and water surface every frame.
function lamplight() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  c.translate(128, 128);
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, 128);
  glow.addColorStop(0, "#fffad4");
  glow.addColorStop(0.31, "#ffdc77ce");
  glow.addColorStop(0.56, "#ffad3e78");
  glow.addColorStop(1, "#ffa63600");
  c.fillStyle = glow;
  c.fillRect(-128, -128, 256, 256);
  c.lineCap = "round";
  c.strokeStyle = "#fff3b0";
  for (let k = 0; k < 12; k++) {
    const angle = k * 2.4;
    c.globalAlpha = 1 - k / 15;
    c.lineWidth = 7 - k * 0.37;
    c.beginPath();
    c.ellipse(0, 0, 44 + k * 5, 41 + k * 5, 0, angle, angle + 0.95 + 0.5 * Math.sin(k));
    c.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

type Sign = "home" | "homeWarning" | "bags" | "bagsWarning" | "saved" | "crop" | "dry" | "flood" | "lost" | "withered";
const signs = new Map<Sign, THREE.CanvasTexture>();
function symbol(kind: Sign) {
  const cached = signs.get(kind);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const c = canvas.getContext("2d")!;
  const crop = kind === "crop";
  const dry = kind === "dry";
  const saved = kind === "saved";
  const warning = kind === "homeWarning" || kind === "bagsWarning" || kind === "flood";
  if (warning || dry) c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(dry ? "--drought" : "--flood").trim();
  else c.fillStyle = crop ? "#d6f699" : saved ? "#a8ffea" : kind === "lost" || kind === "withered" ? "#8e4127" : "#142d28";
  c.strokeStyle = crop ? "#10231f" : saved ? "#103a34" : "#fff7d9";
  c.lineWidth = saved ? 4 : 3;
  c.beginPath();
  c.arc(32, 31, 26, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.fillStyle = "#fff7d9";
  if (kind === "home" || kind === "homeWarning") c.fill(new Path2D("M13 31 L32 14 L51 31 H46 V46 H35 V34 H29 V46 H18 V31 Z"));
  if (crop || dry) {
    c.strokeStyle = "#10231f";
    c.translate(10, 9);
    c.scale(1.83, 1.83);
    c.lineWidth = 2.5;
    c.lineJoin = c.lineCap = "round";
    c.stroke(new Path2D(dry ? sun : sprout));
  }
  if (kind === "bags" || kind === "bagsWarning") {
    c.translate(9, 8);
    c.scale(1.92, 1.92);
    c.fillStyle = "#ffe4aa";
    c.fill(new Path2D(sandbags));
  }
  c.lineWidth = 4;
  c.lineCap = "round";
  if (saved) {
    // A mint disc with a checked roof stays legible on sunlit water and dark slopes.
    c.translate(10, 9);
    c.scale(1.83, 1.83);
    c.lineJoin = "round";
    c.lineWidth = 2.3;
    c.stroke(new Path2D(savedHome));
  }
  if (kind === "withered") c.stroke(new Path2D("M22 21 L42 41 M42 21 L22 41"));
  if (kind === "flood" || kind === "lost") {
    c.stroke(new Path2D("M16 31 Q20 26 25 31 T35 31 T45 31 L49 30 M16 41 Q20 36 25 41 T35 41 T45 41 L49 40"));
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  // The crop disc is close to one half of the 64px texture on a 1× display.
  // Sample one mip level to keep the two leaf outlines distinct.
  if (crop || dry) map.minFilter = THREE.LinearMipmapNearestFilter;
  signs.set(kind, map);
  return map;
}

function locator() {
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({
    map: symbol("home"), transparent: true, depthTest: false, depthWrite: false, fog: false, sizeAttenuation: false,
  }));
  sign.renderOrder = 5;
  sign.layers.set(1);
  return sign;
}

/** heightAt gives the ground height at a fractional cell. */
export function createMarkers(scene: THREE.Scene, camera: THREE.Camera, n: number, cell: number, heightAt: (x: number, y: number) => number, depthAt?: DepthAt) {
  // Only the player camera needs symbols. The homes overview has its own pins.
  camera.layers.enable(1);
  const half = (n - 1) / 2;

  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((RING_POINTS + 1) * 3), 3)); // closed: the last point repeats the first
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--flag").trim();
  const ring = new THREE.Line(ringGeo, new THREE.LineBasicMaterial({ color: accent, depthTest: false }));
  ring.renderOrder = 10;
  ring.frustumCulled = false; // its points move every frame
  ring.visible = false;
  scene.add(ring);
  const cropMaterial = primeCrops(scene, n, cell, depthAt);

  const markYard = markYards(n, cell, basin);
  const cottage = village(key, basin), finishes = houseTexture(), bags = bagRing();
  // Match gridGeometry's diagonal even on a freshly moved bank.
  function surface(u: number, v: number) {
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const right = heightAt(i + 1, j), back = heightAt(i, j + 1);
    if (a + b <= 1) return heightAt(i, j) * (1 - a - b) + right * a + back * b;
    return heightAt(i + 1, j + 1) * (a + b - 1) + right * (1 - b) + back * (1 - a);
  }
  function buildField({ x, y, plot }: Proposal | Farm) {
    const group = new THREE.Group(), sign = locator();
    plot ??= { crop: basin ? "chile" : "rye", seed: key, angle: 0 };
    const bed = cropMesh(plot, cropMaterial, (u, v) => surface(x + u/cell, y + v/cell) - group.position.y);
    group.add(bed.mesh, sign);
    function seat() {
      group.position.set((x - half) * cell, heightAt(x, y), (y - half) * cell);
      bed.seat();
    }
    sign.material.map = symbol("crop");
    return { x, y, plot, group, sign, seat, update: bed.update, geometry: bed.mesh.geometry };
  }

  // Keep at most one detached candidate. Its rows can be built while the
  // player reviews the price, but the graded heights arrive with the commit.
  let candidate: ReturnType<typeof buildField> | undefined;
  function matches(f: Proposal | Farm) {
    return candidate && candidate.x === f.x && candidate.y === f.y &&
      candidate.plot.seed === f.plot?.seed && candidate.plot.crop === f.plot.crop && candidate.plot.angle === f.plot.angle;
  }
  function addField(f: Farm) {
    const site = matches(f) ? candidate! : buildField(f);
    if (site === candidate) candidate = undefined;
    site.seat();
    scene.add(site.group);
    return site;
  }

  // Prefer a dry approach with a small step down to the path. Preserve
  // some variation when several directions offer a gentle walk.
  function approach(x: number, y: number) {
    const preferred = .87 * Math.sin(x + .3*y);
    let best = Infinity, yaw = preferred;
    for (let i = 0; i < 16; i++) {
      const angle = preferred + i * Math.PI / 8;
      let score = .11 * (1 - Math.cos(angle - preferred));
      for (const side of [-.48, 0, .48]) {
        let previous = heightAt(x, y);
        for (let d = 1; d <= 3; d += .5) {
          const u = x + (Math.sin(angle)*d + Math.cos(angle)*side)/cell;
          const v = y + (Math.cos(angle)*d - Math.sin(angle)*side)/cell;
          const h = surface(u, v);
          score += Math.abs(h - previous) + Math.max(0, h - previous) * .6;
          if ((waterDepth?.[Math.round(v)*n + Math.round(u)] ?? 0) > .05) score += 5;
          previous = h;
        }
      }
      if (score < best) { yaw = angle; best = score; }
    }
    return yaw;
  }

  const lightMap = lamplight();
  let smoke: ReturnType<typeof chimneySmoke>;
  const reach = 6;
  function addHome(h: State["homes"][number]) {
    const group = new THREE.Group(), sign = locator();
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.86 });
    const highWater = uniform(-1), damage = uniform(0);
    const dry = smoothstep(highWater.sub(0.11), highWater.add(0.07), positionLocal.y);
    const grain = texture(finishes, uv()).sub(.5).dot(attribute("finish", "vec4"));
    const tint = attribute("color", "vec3").mul(grain.add(1));
    material.colorNode = tint.mul(dry.mul(0.62).add(0.38)).mul(damage.mul(-0.53).add(1));
    const light = uniform(0), lamp = uniform(0);
    const pane = attribute("pane", "vec2");
    const warning = vec3(2.5, 1.25, 0.25).mul(pane.x).mul(light);
    material.emissiveNode = warning.add(vec3(.68, .285, .105).mul(pane.y).mul(lamp));
    const reflection = new THREE.Mesh(gridGeometry(reach * 2 + 1, cell), new THREE.MeshBasicMaterial({
      map: lightMap, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    }));
    const pos = reflection.geometry.attributes.position;
    const spill = new THREE.BufferAttribute(new Float32Array(pos.count * 4).fill(1), 4);
    reflection.geometry.setAttribute("color", spill);
    reflection.material.vertexColors = true;
    reflection.renderOrder = 2;
    reflection.frustumCulled = false;
    reflection.visible = false;

    function warn(active: boolean, depth: number, threshold: number, dt: number) {
      // Light the windows as the same nine cells used by the loss rule fill.
      // Smooth brief surges without pulsing. End the cue immediately on loss or pause.
      const risk = Math.sqrt(THREE.MathUtils.smoothstep(depth / threshold, 0.25, 1));
      const rate = risk > light.value ? 18 : 5;
      light.value = active ? THREE.MathUtils.damp(light.value, risk, rate, dt) : 0;
      if (light.value < 0.01) light.value = 0;
      reflection.visible = light.value > 0;
      if (!reflection.visible || !waterDepth) return;
      reflection.material.opacity = light.value;
      let i = 0;
      for (let y = h.y - reach; y <= h.y + reach; y++) {
        for (let x = h.x - reach; x <= h.x + reach; x++, i++) {
          const water = waterDepth[y * n + x];
          pos.setY(i, heightAt(x, y) - group.position.y + (water > 0.06 ? water : 0) + 0.04);
          spill.setW(i, 0.27 + 0.73 * THREE.MathUtils.smoothstep(water, 0, 0.15));
        }
      }
      pos.needsUpdate = spill.needsUpdate = true;
    }
    const yaw = approach(h.x, h.y);
    const cos = Math.cos(yaw) / cell, sin = Math.sin(yaw) / cell;
    const site = cottage(h.id, (x, z) =>
      surface(h.x + cos * x + sin * z, h.y + cos * z - sin * x) - heightAt(h.x, h.y));
    markYard(h.x, h.y, yaw, site);
    // The indexed yard follows the house in the original regional mesh.
    // Draw it at grade while translating the complete building rigidly.
    const yardGeometry = site.shape.clone();
    yardGeometry.setIndex(site.shape.index!);
    yardGeometry.setDrawRange(site.yardStart, Infinity);
    site.shape.setDrawRange(0, site.yardStart);
    const yard = new THREE.Mesh(yardGeometry, material);
    yard.rotation.y = yaw;
    yard.receiveShadow = true;
    const mark = valleyMatch!.level.homes[h.id];
    const base = footing(site.foot, site.walk[0], mark.mark, mark.standing,
      (x,z)=>surface(h.x+cos*x+sin*z,h.y+cos*z-sin*x)-heightAt(h.x,h.y));
    const supports=new THREE.Group();
    supports.add(base.plinth,base.edge,base.post);
    supports.rotation.y=yaw;
    group.add(yard,supports);
    const house = new THREE.Mesh(site.shape, material);
    const wall = new THREE.Mesh(bags, material);
    wall.visible = false;
    wall.receiveShadow = true;
    house.rotation.y = yaw;
    const outlet = site.flue.applyQuaternion(house.quaternion);
    const chimney = new THREE.Vector3();
    house.castShadow = house.receiveShadow = true;
    function seat() {
      site.reseat();
      group.position.set((h.x - half) * cell, heightAt(h.x, h.y), (h.y - half) * cell);
      chimney.addVectors(group.position, outlet);
    }
    seat();
    group.add(house, sign, reflection, wall);
    scene.add(group);
    function lift(raised:boolean,dt:number){
      const prev=house.position.y;
      const y=still.matches?Number(raised):THREE.MathUtils.clamp(prev+(raised?1:-1)*dt*3.6,0,1);
      house.position.y=y;
      base.lift(y);
      chimney.y=group.position.y+outlet.y+y;
      if(prev!==y)scene.userData.invalidateShadows?.();
      return y;
    }
    return { x: h.x, y: h.y, group, house, lift, chimney, sign, highWater, damage, light, lamp, dusk: site.dusk, warn, seat, wall, placed: 0 };
  }

  // Use the same 3×3 footprint as the rules. The UI contract only
  // exposes the doorstep increase but leaves the wet timer in the worker.
  function standingWater(x: number, y: number) {
    if (!waterDepth) return 0;
    let sum = 0;
    for (let j = y - 1; j <= y + 1; j++) {
      const p = j * n + x;
      sum += waterDepth[p - 1] + waterDepth[p] + waterDepth[p + 1];
    }
    return sum / 9;
  }

  const fields: ReturnType<typeof addField>[] = [];
  const homes: ReturnType<typeof addHome>[] = [];
  const point = new THREE.Vector3(), projected = new THREE.Vector3();
  function screenDistance(at: THREE.Vector3, x: number, y: number) {
    projected.copy(at).project(camera);
    if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || Math.abs(projected.z) > 1) return Infinity;
    return Math.hypot(x - (1 + projected.x) * innerWidth / 2, y - (1 - projected.y) * innerHeight / 2);
  }

  // Test only roofs near the pointer. A ridge in front of a cottage should
  // still take a brush stroke. Its map symbol, when drawn, is above the land.
  function behindRidge(roof: THREE.Vector3) {
    const eye = camera.position;
    const steps = Math.ceil(Math.hypot(eye.x - roof.x, eye.z - roof.z) / cell);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = THREE.MathUtils.lerp(roof.x, eye.x, t) / cell + half;
      const y = THREE.MathUtils.lerp(roof.z, eye.z, t) / cell + half;
      if (x < 0 || y < 0 || x > n - 1 || y > n - 1) break;
      if (heightAt(x, y) > THREE.MathUtils.lerp(roof.y, eye.y, t)) return true;
    }
    return false;
  }

  function homeAt(x: number, y: number, touch: boolean, current?: number, only?: ReadonlyMap<number, Loss>) {
    let best = Infinity, id: number | undefined;
    for (const [i, { group, sign }] of homes.entries()) {
      if (only && !only.has(i)) continue;
      const radius = i === current ? 28 : touch ? 24 : only ? 17 : 15;
      point.copy(group.position);
      point.y += ROOF + homes[i].house.position.y;
      const roof = screenDistance(point, x, y);
      if (roof <= radius && roof < best && !behindRidge(point)) {
        best = roof;
        id = i;
      }
      if (sign.visible) {
        const badge = screenDistance(sign.getWorldPosition(point), x, y);
        if (badge <= radius && badge < best) {
          best = badge;
          id = i;
        }
      }
    }
    return id;
  }

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  function locate(site: { group: THREE.Group; sign: THREE.Sprite }, kind: Sign, top: number, size: number) {
    const { sign, group } = site;
    const unit = 2 / (innerHeight * camera.projectionMatrix.elements[5]);
    const pixel = unit * camera.position.distanceTo(group.position);
    const opacity = kind === "home" ? THREE.MathUtils.smoothstep(pixel, 0.14, 0.23) : 1;
    sign.visible = opacity > 0;
    sign.material.opacity = opacity;
    sign.renderOrder = kind === "saved" ? 6 : 5;
    sign.scale.setScalar(unit * size);
    sign.position.y = top + pixel * Math.max(15, size / 2 + 5);
    sign.material.map = symbol(kind);
  }
  return {
    homeAt,
    prepareField(f: Proposal) {
      if (fields.some(site => site.x === f.x && site.y === f.y) || matches(f)) return;
      candidate?.geometry.dispose();
      candidate?.sign.material.dispose();
      candidate = buildField(f);
    },
    update({ farms, homes: houses, mode }: State, dt: number, rescued?: ReadonlyMap<number, Loss>, raised:number[]=[]) {
      const ease = still.matches ? 1 : 1 - Math.exp(-dt * 5);
      smoke ??= chimneySmoke(scene, houses.length);
      for (const h of houses) {
        const site = homes[h.id] ??= addHome(h);
        const lift=site.lift(mode==="planning"?raised.includes(h.id):h.raised,dt);
        smoke(h.id, site.chimney, !!h.loss, still.matches);
        const depth = standingWater(h.x, h.y);
        // A damp high-water mark recedes slowly, but the actual water mesh
        // determines what disappears below the surface.
        site.highWater.value = Math.max(depth-lift, site.highWater.value - dt * 0.075);
        site.damage.value += ((h.loss ? 1 : 0) - site.damage.value) * ease;
        site.warn(mode === "playing" && !h.loss, depth, HOME.floodDepth + lift + (h.sandbag ?? 0), dt);
        // Follow the already eased cloud cover. Only flood danger lights
        // every pane, spills onto the bank or triggers an edge warning.
        const dim = THREE.MathUtils.smoothstep(storm.value, site.dusk, site.dusk + .23);
        site.lamp.value = h.loss ? 0 : dim * Math.max(0, 1 - 3.5 * site.light.value);
        // Show a placement only after the worker accepts it. Keep the bags
        // on the ground even when a later flood overtops the doorstep.
        if (h.sandbag && !site.wall.visible) {
          site.wall.visible = true;
          site.placed = still.matches ? 0 : 1;
        }
        site.placed = Math.max(0, site.placed - dt / .85);
        const saved = mode === "over" && rescued?.has(h.id);
        const warning = mode === "playing" && h.light >= 0.9;
        const bags = h.sandbag && mode !== "over";
        const kind = h.loss ? "lost" : saved ? "saved"
          : bags ? (warning ? "bagsWarning" : "bags")
          : warning ? "homeWarning" : "home";
        const size = saved ? 34 : h.loss ? 18 : bags ? 22 + site.placed * 12 : warning ? 22 : 15;
        locate(site, kind, Math.max(ROOF + lift + 0.34, depth), size);
        if(mode==="planning")site.sign.visible=false;
      }
      farms.forEach((f, i) => {
        const site = fields[i] ??= addField(f);
        const depth = waterDepth?.[f.y * n + f.x] ?? 0;
        site.update(f, ease);
        const lost = f.cause === "withered" ? "withered" : "lost";
        // Planning uses the projected, collision-aware field buttons.
        if (mode === "planning") site.sign.visible = false;
        else {
          const sign = f.state === "dead" ? lost : f.state === "flooded" ? "flood" : f.state === "dry" ? "dry" : "crop";
          locate(site, sign, depth + 0.68, 28);
        }
      });
    },
    warning(id: number) {
      return homes[id].light.value;
    },
    roof(id: number, out = new THREE.Vector3()) {
      return homes[id].group.localToWorld(out.set(0, ROOF + homes[id].house.position.y, 0));
    },
    reseat(rect: Rect) {
      // The nearest ground triangle can extend a cell beyond a root.
      const reach = Math.ceil(FARM_RADIUS / cell) + 1;
      for (const field of fields) {
        if (field.x + reach < rect.x0 || field.x - reach >= rect.x0 + rect.w ||
            field.y + reach < rect.y0 || field.y - reach >= rect.y0 + rect.h) continue;
        field.seat();
      }
      // Include the approach path, yard props and their interpolation cells.
      const yard = Math.ceil(7 / cell) + 1;
      for (const house of homes) {
        if (house.x + yard < rect.x0 || house.x - yard >= rect.x0 + rect.w ||
            house.y + yard < rect.y0 || house.y - yard >= rect.y0 + rect.h) continue;
        house.seat();
      }
    },
    /** Draws the ring on the ground around a cell, with its radius in cells. Pass null to hide it. */
    ring(at: { x: number; y: number } | null, radius = 0) {
      ring.visible = !!at;
      if (!at) return;
      const pos = ringGeo.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k <= RING_POINTS; k++) {
        const a = (k / RING_POINTS) * Math.PI * 2;
        const x = at.x + Math.cos(a) * radius, y = at.y + Math.sin(a) * radius;
        pos.setXYZ(k, (x - half) * cell, heightAt(x, y) + 0.4, (y - half) * cell);
      }
      pos.needsUpdate = true;
    },
  };
}

export type Markers = ReturnType<typeof createMarkers>;
