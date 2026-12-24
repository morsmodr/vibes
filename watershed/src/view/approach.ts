import type { Rim } from "./basinRim.ts";
import type { Outlet } from "../reach/outfalls.ts";
import type { Rivers } from "./threads.ts";

export type Valley = { key: number; basin: boolean; bearing: number; pitch: number; balance: number; warmth: number; elevation?: number };
export type Frame = { width: number; height: number; inset: number; cssWidth: number; cssHeight: number; start: number };

// The first drop and the slower approach share one continuous path.
// Keep covering ground on a slow connection as the cloud deck clears.
const pitch = 1.01, distance = 422;
// The wet survey and the live camera fly over the same point at the
// same instant, even if the renderer arrives many seconds after the river.
export type Course = { yaw: number; tilt: number; x: number; z: number; distance: number };
export function course(eye: { x: number; y: number; z: number }, target: typeof eye): Course {
  const dx = eye.x - target.x, dz = eye.z - target.z;
  const height = eye.y - target.y;
  return {
    yaw: Math.atan2(dx, dz), tilt: Math.atan2(height, Math.hypot(dx, dz)),
    x: target.x, z: target.z, distance: Math.hypot(dx, height, dz),
  };
}

export function eyeAt(ms: number, route: Course) {
  const { yaw } = route;
  const seconds = ms / 1000;
  // Uncover the far pass first. Spend the remaining altitude on the
  // approach to the houses, with no minimum-distance plateau.
  const slope = .24 * Math.exp(-seconds / 1.65) + .76 * Math.exp(-seconds / 5.65);
  const tilt = route.tilt + (pitch - route.tilt) * slope;
  const remaining = .21 * Math.exp(-seconds / .94) + .79 * Math.exp(-seconds / 10.8);
  const range = route.distance + (Math.max(distance, route.distance * 1.12) - route.distance) * remaining;
  // Look upstream first. Drift past the near bank, then follow the
  // channel down to the home pivot. The heading stays fixed throughout.
  const bend = seconds / 10;
  const side = 36 * bend * Math.exp(1 - 1.49 * bend) * Math.sin(3.18 * bend);
  const focus = 1 - .52 * remaining;
  const cx = route.x * focus + Math.cos(yaw) * side;
  const cy = 29 - 17 * slope;
  const cz = route.z * focus - Math.sin(yaw) * side - 42 * slope;
  const back = Math.cos(tilt) * range;
  return { x: Math.sin(yaw) * back, y: cy + Math.sin(tilt) * range, z: Math.cos(yaw) * back, cx, cy, cz };
}
// The preview and the renderer receive the same settled grid. Key its
// survey by identity so closing a valley also releases the profiles.
export const rimByBed = new WeakMap<Float32Array, Rim>();
export const riversByBed = new WeakMap<Float32Array, { outlets: Outlet[]; outer: Float32Array; rivers: Rivers }>();
export type Surface = {
  rim?: Rim;
  outlets?: Outlet[];
  outer?: Float32Array;
  rivers?: Rivers;
  landmarks?: { x: number; y: number; z: number }[];
  heights: Float32Array;
  depth?: Float32Array;
  homes?: { x: number; y: number }[];
};
