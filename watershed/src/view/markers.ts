// What the player puts on the land: fields with their flags, and the ring under the pointer.
// Pink marks the player's hand, so homes (which the player does not place) never carry it.

import type { YearState } from "../contract.ts";
import * as THREE from "three/webgpu";
import { FARM_RADIUS, type Farm } from "../farms.ts";

const FLAG = "#ff4f93";
const FIELD = { healthy: new THREE.Color("#6f9a3a"), dry: new THREE.Color("#d2b24c"), dead: new THREE.Color("#6e5f4f") };
const POLE_HEIGHT = 6.5;
const RING_POINTS = 48;

const fieldGeo = new THREE.CylinderGeometry(FARM_RADIUS, FARM_RADIUS + 0.6, 1, 24).translate(0, -0.3, 0);
const poleGeo = new THREE.CylinderGeometry(0.14, 0.14, POLE_HEIGHT, 6).translate(0, POLE_HEIGHT / 2, 0);
const poleMat = new THREE.MeshBasicMaterial({ color: "#1d2a27" });
const pennantGeo = new THREE.BufferGeometry();
pennantGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, POLE_HEIGHT, 0, 0, POLE_HEIGHT - 2.4, 0, 3.8, POLE_HEIGHT - 1.2, 0]), 3));
const pennantMat = new THREE.MeshBasicMaterial({ color: FLAG, side: THREE.DoubleSide }); // unlit: the flag reads the same in sun and storm

const LOWERED = -(POLE_HEIGHT - 2.9); // how far the pennant slides down the pole when its field dies

interface FieldView { x: number; y: number; group: THREE.Group; flag: THREE.Group; pennant: THREE.Mesh; soil: THREE.MeshStandardMaterial }

/** heightAt gives the ground height at a fractional cell. */
export function createMarkers(scene: THREE.Scene, camera: THREE.Camera, n: number, cell: number, heightAt: (x: number, y: number) => number) {
  const half = (n - 1) / 2;
  const fields: FieldView[] = [];

  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((RING_POINTS + 1) * 3), 3)); // closed: the last point repeats the first
  const ring = new THREE.Line(ringGeo, new THREE.LineBasicMaterial({ color: FLAG, depthTest: false }));
  ring.renderOrder = 10;
  ring.frustumCulled = false; // its points move every frame
  ring.visible = false;
  scene.add(ring);

  function addField(f: Farm) {
    const soil = new THREE.MeshStandardMaterial({ color: FIELD.dry.clone(), roughness: 1 });
    const disc = new THREE.Mesh(fieldGeo, soil);
    disc.receiveShadow = true;
    const flag = new THREE.Group();
    const pennant = new THREE.Mesh(pennantGeo, pennantMat);
    flag.add(new THREE.Mesh(poleGeo, poleMat), pennant);
    const group = new THREE.Group();
    group.add(disc, flag);
    group.position.set((f.x - half) * cell, heightAt(f.x, f.y), (f.y - half) * cell);
    flag.scale.setScalar(0.01);
    scene.add(group);
    fields.push({ x: f.x, y: f.y, group, flag, pennant, soil });
  }

  const homes: THREE.Group[] = [];
  const wall = new THREE.BoxGeometry(3.2, 2.3, 2.8).translate(0, 0.75, 0);
  const roofHeight = 1.9, roofCentre = 2.84;
  const roof = new THREE.ConeGeometry(3, roofHeight, 4).rotateY(Math.PI / 4).translate(0, roofCentre, 0);
  const slate = new THREE.MeshStandardMaterial({ color: "#37444c" });
  const lime = new THREE.MeshStandardMaterial({ color: "#fff5dc" });
  const soaked = new THREE.MeshStandardMaterial({ color: "#696760" });
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const target = new THREE.Color();
  return {
    /** Shows the fields: adds new ones, raises their flags and eases their colour toward their health. */
    update(farms: Farm[], houses: YearState["homes"], dt: number) {
      for (const h of houses) {
        let house = homes[h.id];
        if (!house) {
          house = homes[h.id] = new THREE.Group();
          house.add(new THREE.Mesh(wall, lime), new THREE.Mesh(roof, slate));
          house.children.forEach(part => { part.castShadow = true; });
          house.position.set((h.x - half) * cell, heightAt(h.x, h.y), (h.y - half) * cell);
          scene.add(house);
        }
        (house.children[0] as THREE.Mesh).material = h.loss ? soaked : lime;
        house.scale.y = h.loss ? 0.6 : 1;
      }
      while (fields.length < farms.length) addField(farms[fields.length]);
      const ease = still.matches ? 1 : 1 - Math.exp(-dt * 4);
      farms.forEach((f, i) => {
        const v = fields[i];
        if (f.state === "dead") target.copy(FIELD.dead);
        else target.copy(FIELD.dry).lerp(FIELD.healthy, f.health);
        v.soil.color.lerp(target, ease);
        v.pennant.position.y += ((f.state === "dead" ? LOWERED : 0) - v.pennant.position.y) * ease;
        const s = v.flag.scale.x;
        v.flag.scale.setScalar(still.matches ? 1 : s + (1 - s) * (1 - Math.exp(-dt * 8))); // the flag goes up when the field is planted
        v.flag.rotation.y = Math.atan2(camera.position.x - v.group.position.x, camera.position.z - v.group.position.z); // face the camera
      });
    },
    roof(id: number) {
      const house = homes[id];
      return house.localToWorld(new THREE.Vector3(0, roofCentre + roofHeight / 2, 0));
    },
    /** Puts the fields back on the ground after it changed under them. */
    reseat() {
      for (const v of fields) v.group.position.y = heightAt(v.x, v.y);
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
