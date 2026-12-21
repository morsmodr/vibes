import * as THREE from "three/webgpu";
import { uniform, varying, vec2 } from "three/tsl";
import { wind } from "./light.ts";

// A seeded prevailing wind with a slowly veering crosswind. One second
// of the atmosphere clock has the same meaning on the CPU and GPU.
// The cloud texture samples *against* the direction the air travels.
const unitsPerTile = 360; // in valley world units
const east = -.0033 * wind * unitsPerTile;
const south = .00083 * unitsPerTile;
const prevailing = uniform(new THREE.Vector2(east, south));
const sway = .006 * unitsPerTile;
const rate = .117;
const stormGust = .86;
const swellRate = 1.42, swellStrength = .34;
const flutterRate = 3.13, flutterStrength = .18;

export function cloudOffset(time: THREE.Node<"float">) {
  return vec2(time.mul(prevailing.x), time.mul(south).sub(time.mul(rate).sin().mul(sway))).div(-unitsPerTile);
}

export function smokeDrift(birth: THREE.Node<"float">, now: THREE.Node<"float">, storm: THREE.Node<"float">) {
  return cloudOffset(birth).sub(cloudOffset(now)).mul(unitsPerTile).mul(storm.mul(stormGust).add(1));
}

// Derivative of the same displacement, in world units per second.
export function airVelocity(time: number, storm: number, out: THREE.Vector2) {
  const gust = 1 + stormGust * storm;
  return out.set(east * gust, (south - rate * sway * Math.cos(time * rate)) * gust);
}

// High clouds respond gently to stronger storm winds. Cover
// is the square root of rainfall, so light showers stay close to calm.
// Return texture travel per second, opposite to motion in the valley.
export function cloudVelocity(time: number, cover: number, out: THREE.Vector2) {
  return airVelocity(time, .4 * cover * cover, out).multiplyScalar(-1 / unitsPerTile);
}

// Airborne drops follow the prevailing wind. Use the same slow swell and
// faster flutter as the trees, sampled once at the valley centre. Small
// showers barely pulse, even when the trees below are moving.
export function rainVelocity(time: number, storm: number, out: THREE.Vector2) {
  const pulse = -swellStrength * Math.sin(time * swellRate) - flutterStrength * Math.sin(time * flutterRate);
  return airVelocity(time, storm, out).multiplyScalar(.82 + pulse * storm * .72);
}

// Stands, fields and water sample the same gust at a given point in the valley.
// Keep the wave bearings fixed: multiplying position by the changing storm
// strength would make distant crowns jump as the weather changes.
export function plantBreeze(point: THREE.Node<"vec2">, time: THREE.Node<"float"> & { value: number },
    storm: { value: number }, delay?: THREE.Node<"float">) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const air = new THREE.Vector2();
  const velocity = uniform(air).onFrameUpdate(() =>
    still.matches ? air.set(0, 0) : airVelocity(time.value, storm.value, air));
  const along = point.dot(prevailing);
  // Broad gusts travel across stands. Bow the front across the slope
  // and vary the distance between pulses without rotating the valley.
  const cross = point.y.mul(.105).add(point.x.mul(.042)).sin();
  const swell = along.mul(.32).add(cross).sub(time.mul(swellRate));
  const ripple = along.mul(.71).add(point.y.mul(.42)).sub(time.mul(flutterRate));
  const flutter = delay ? ripple.add(delay) : ripple;
  const front = along.mul(.135).sub(time.mul(.93)).add(cross.mul(.72)).sin().mul(.35).add(.78);
  return velocity.mul(swell.sin().mul(swellStrength).add(flutter.sin().mul(flutterStrength)).add(.49)).mul(front);
}

// Short crests travel downwind. Keep their bearing fixed as gusts veer
// so the pattern never pivots around the centre of the map. Interpolate
// the slower, local gust across each water cell.
export function windRipples(point: THREE.Node<"vec2">, time: THREE.Node<"float"> & { value: number },
    storm: THREE.Node<"float"> & { value: number }, distortion: THREE.Node<"float">) {
  const gust = varying(plantBreeze(point, time, storm));
  const frequency = uniform(7.5 / Math.hypot(east, south));
  const drift = cloudOffset(time).mul(unitsPerTile * 0.38);
  const phase = varying(point.add(drift).dot(prevailing).mul(frequency));
  return gust.mul(phase.add(distortion).sin()).mul(storm.mul(0.017).add(0.024));
}
