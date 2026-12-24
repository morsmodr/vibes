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
import { icon } from "../hud/icons.ts";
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

// A broken reflection around the foot of the cottage. Paint lazily when a flood
// warning or post-landing idle fires, using the final 256×256 backing canvas size
// upfront so WebGPU never hits a dimension mismatch on texture upload.
function createLazyLamplight() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  let painted = false;
  function ensure() {
    if (painted) return;
    painted = true;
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
    map.needsUpdate = true;
  }
  return { map, ensure };
}

// Live markers use the same vectors as planning. Keep them at display
// resolution even when the renderer reduces the valley's pixel budget.
const glyphs = {
  home: "cottage", homeWarning: "home", lostHome: "flood", bags: "sandbags", bagsWarning: "sandbags",
  saved: "saved", crop: "plant", dry: "sun", flood: "waves", lost: "waves", withered: "withered",
} as const;
type Sign = keyof typeof glyphs;

function locator() {
  const el = document.createElement("span");
  el.className = "live-sign";
  el.setAttribute("aria-hidden", "true");
  return { el, anchor: new THREE.Vector3(), visible: false, kind: null as Sign | null };
}

/** heightAt gives the ground height at a fractional cell. */
export function createMarkers(scene: THREE.Scene, camera: THREE.Camera, n: number, cell: number, heightAt: (x: number, y: number) => number, depthAt?: DepthAt) {
  // Smoke and birds share the player camera’s detail layer.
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
  const cottage = village(key, basin), finishes = houseTexture();
  // Defer building the 32-sphere merged sandbag ring until post-landing idle or first sandbag.
  const emptyBagsGeo = new THREE.BufferGeometry();
  let bagsGeo: THREE.BufferGeometry | undefined;
  const ensureBags = () => (bagsGeo ??= bagRing());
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
    group.add(bed.mesh);
    function seat() {
      group.position.set((x - half) * cell, heightAt(x, y), (y - half) * cell);
      bed.seat();
    }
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

  const { map: lightMap, ensure: ensureLightMap } = createLazyLamplight();
  const warmIdleMarkers = () => {
    setTimeout(() => {
      ensureLightMap();
      ensureBags();
    }, 1800);
  };
  if (typeof document !== "undefined" && document.documentElement?.dataset?.landed === "true") warmIdleMarkers();
  else if (typeof window !== "undefined") window.addEventListener("watershed-landed", warmIdleMarkers, { once: true });
  let smoke: ReturnType<typeof chimneySmoke>;
  const reach = 6;
  // Share one compiled MeshStandardNodeMaterial across all 5 homes (matching crops.ts)
  // via per-object Vector4 state [highWater, damage, light, lamp] to eliminate 4 redundant compiles.
  const homeMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.86 });
  const homeStateNode = uniform(new THREE.Vector4(-1, 0, 0, 0)).onObjectUpdate(({ object }) => object!.userData.homeState);
  const homeDry = smoothstep(homeStateNode.x.sub(0.11), homeStateNode.x.add(0.07), positionLocal.y);
  const homeGrain = texture(finishes, uv()).sub(.5).dot(attribute("finish", "vec4"));
  const homeTint = attribute("color", "vec3").mul(homeGrain.add(1));
  homeMaterial.colorNode = homeTint.mul(homeDry.mul(0.62).add(0.38)).mul(homeStateNode.y.mul(-0.53).add(1));
  const homePane = attribute("pane", "vec2");
  const homeWarning = vec3(2.5, 1.25, 0.25).mul(homePane.x).mul(homeStateNode.z);
  homeMaterial.emissiveNode = homeWarning.add(vec3(.68, .285, .105).mul(homePane.y).mul(homeStateNode.w));

  function addHome(h: State["homes"][number]) {
    const group = new THREE.Group(), sign = locator();
    const state = new THREE.Vector4(-1, 0, 0, 0);
    const highWater = { get value() { return state.x; }, set value(v: number) { state.x = v; } };
    const damage = { get value() { return state.y; }, set value(v: number) { state.y = v; } };
    const light = { get value() { return state.z; }, set value(v: number) { state.z = v; } };
    const lamp = { get value() { return state.w; }, set value(v: number) { state.w = v; } };
    const material = homeMaterial;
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
      ensureLightMap();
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
    yard.userData.homeState = state;
    yard.rotation.y = yaw;
    yard.receiveShadow = true;
    const mark = valleyMatch!.level.homes[h.id];
    const base = footing(site.foot, site.walk[0], mark.mark, mark.standing,
      (x,z)=>surface(h.x+cos*x+sin*z,h.y+cos*z-sin*x)-heightAt(h.x,h.y));
    const supports=new THREE.Group();
    base.plinth.userData.footIndex=h.id;
    supports.add(base.plinth,base.edge,base.post);
    supports.rotation.y=yaw;
    group.add(yard,supports);
    const house = new THREE.Mesh(site.shape, material);
    house.userData.homeState = state;
    house.userData.panes = { light, lamp };
    const wall = new THREE.Mesh(emptyBagsGeo, material);
    wall.userData.homeState = state;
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
    group.add(house, reflection, wall);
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
        const badge = screenDistance(sign.anchor, x, y);
        if (badge <= radius && badge < best) {
          best = badge;
          id = i;
        }
      }
    }
    return id;
  }

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  type Site = { group: THREE.Group; sign: ReturnType<typeof locator> };
  function locate({ group, sign }: Site, kind: Sign, top: number, size: number, order = "") {
    const pixel = 2 * camera.position.distanceTo(group.position) / (innerHeight * camera.projectionMatrix.elements[5]);
    const opacity = kind === "home" ? THREE.MathUtils.smoothstep(pixel, 0.14, 0.23) : 1;
    sign.visible = opacity > 0;
    sign.anchor.copy(group.position);
    sign.anchor.y += top + pixel * Math.max(15, size / 2 + 5);
    const el = sign.el;
    if (sign.kind !== kind) {
      el.dataset.sign = kind;
      el.innerHTML = icon(glyphs[kind]);
      sign.kind = kind;
    }
    if (el.dataset.order !== order) el.dataset.order = order;
    el.style.opacity = String(opacity);
    el.style.width = Math.round(size) + "px";
  }
  function project({ sign }: Site, layer: HTMLElement) {
    const p = projected.copy(sign.anchor).project(camera);
    const hidden = !sign.visible || Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1;
    const el = sign.el;
    if (el.hidden !== hidden) el.hidden = hidden;
    if (hidden) return;
    if (!el.parentElement) layer.append(el);
    const x = Math.round((1 + p.x) * innerWidth / 2);
    const y = Math.round((1 - p.y) * innerHeight / 2);
    el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
  }
  return {
    homeAt,
    /** Build at most one home or crop field per call so startup never stalls a frame. */
    prepareOne({ farms, homes: houses }: State): boolean {
      for (const h of houses) {
        if (!homes[h.id]) {
          homes[h.id] = addHome(h);
          return true;
        }
      }
      for (let i = 0; i < farms.length; i++) {
        if (!fields[i]) {
          fields[i] = addField(farms[i]);
          return true;
        }
      }
      return false;
    },
    // Use the final camera transform for this frame, as in planning.
    projectSigns(layer: HTMLElement) {
      for (const site of fields) project(site, layer);
      for (const site of homes) project(site, layer);
    },
    prepareField(f: Proposal) {
      if (fields.some(site => site.x === f.x && site.y === f.y) || matches(f)) return;
      candidate?.geometry.dispose();
      candidate = buildField(f);
    },
    update({ farms, homes: houses, mode, losses }: State, dt: number, rescued?: ReadonlyMap<number, Loss>, raised:number[]=[]) {
      const ease = still.matches ? 1 : 1 - Math.exp(-dt * 5);
      smoke ??= chimneySmoke(scene, houses.length);
      // At the end each lost place carries its number in the list of losses.
      const order = ({ x, y }: { x: number; y: number }) =>
        mode === "over" ? String(losses.findIndex((l) => l.x === x && l.y === y) + 1 || "") : "";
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
          if (site.wall.geometry === emptyBagsGeo) site.wall.geometry = ensureBags();
          site.wall.visible = true;
          site.placed = still.matches ? 0 : 1;
        }
        site.placed = Math.max(0, site.placed - dt / .85);
        const saved = mode === "over" && rescued?.has(h.id);
        const warning = mode === "playing" && h.light >= 0.9;
        const bags = h.sandbag && mode !== "over";
        const kind = h.loss ? "lostHome" : saved ? "saved"
          : bags ? (warning ? "bagsWarning" : "bags")
          : warning ? "homeWarning" : "home";
        const size = saved ? 32 : h.loss ? 24 : bags ? 22 + site.placed * 10 : warning ? 22 : 18;
        if (mode !== "planning") locate(site, kind, Math.max(ROOF + lift + 0.34, depth), size, order(h));
      }
      farms.forEach((f, i) => {
        const site = fields[i] ??= addField(f);
        const depth = waterDepth?.[f.y * n + f.x] ?? 0;
        site.update(f, ease);
        const lost = f.cause === "withered" ? "withered" : "lost";
        // Planning uses the projected, collision-aware field buttons.
        if (mode !== "planning") {
          const sign = f.state === "dead" ? lost : mode === "over" ? "crop" : f.state === "flooded" ? "flood" : f.state === "dry" ? "dry" : "crop";
          locate(site, sign, depth + 0.68, 26, order(f));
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
