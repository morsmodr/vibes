import type * as THREE from "three/webgpu";
import { vec2 } from "three/tsl";
import { wind } from "./light.ts";

// A seeded prevailing wind with a slowly veering crosswind. One second
// of the atmosphere clock has the same meaning on the CPU and GPU.
// The cloud texture samples *against* the direction the air travels.
const unitsPerTile = 360; // in valley world units
const east = -.0033 * wind * unitsPerTile;
const south = .00083 * unitsPerTile;
const sway = .006 * unitsPerTile;
const rate = .117;
const stormGust = .86;

export function cloudOffset(time: THREE.Node<"float">) {
  return vec2(time.mul(east), time.mul(south).sub(time.mul(rate).sin().mul(sway))).div(-unitsPerTile);
}

export function smokeDrift(birth: THREE.Node<"float">, now: THREE.Node<"float">, storm: THREE.Node<"float">) {
  return cloudOffset(birth).sub(cloudOffset(now)).mul(unitsPerTile).mul(storm.mul(stormGust).add(1));
}

// Derivative of the same displacement, in world units per second.
export function airVelocity(time: number, storm: number, out: THREE.Vector2) {
  const gust = 1 + stormGust * storm;
  return out.set(east * gust, (south - rate * sway * Math.cos(time * rate)) * gust);
}
