import { ECLIPTIC_TO_SCENE, multiply, type Vec3 } from "./frames";
import { positionAt, type OrbitalElements } from "./kepler";

/** Orbital distances are drawn to scale at this many scene units per AU. */
export const SCENE_UNITS_PER_AU = 10;

const EARTH_RADIUS_KM = 6_371;
const EARTH_DISPLAY_RADIUS = 0.12;
const SUN_DISPLAY_RADIUS = 1.2;

/**
 * Enlarged, compressed planet radius for the "bodies enlarged" view. Keeps
 * size order, so Jupiter stays larger than Earth, while small planets stay
 * visible.
 */
export function planetDisplayRadius(radiusKm: number): number {
  return EARTH_DISPLAY_RADIUS * (radiusKm / EARTH_RADIUS_KM) ** 0.45;
}

export function hostDisplayRadius(): number {
  return SUN_DISPLAY_RADIUS;
}

/** Converts a host-relative position in AU to scene units. Never rescaled per body. */
export function toSceneUnits(positionAu: Vec3): Vec3 {
  return [
    positionAu[0] * SCENE_UNITS_PER_AU,
    positionAu[1] * SCENE_UNITS_PER_AU,
    positionAu[2] * SCENE_UNITS_PER_AU,
  ];
}

/** Host-relative ecliptic AU to the scene's Galactic-aligned axes. */
export function eclipticToScene(positionAu: Vec3): Vec3 {
  return multiply(ECLIPTIC_TO_SCENE, toSceneUnits(positionAu));
}

export function planetScenePosition(orbit: OrbitalElements, jd: number): Vec3 {
  return eclipticToScene(positionAt(orbit, jd));
}

/** Factor by which a body is drawn larger than its true size. */
export function enlargement(radiusKm: number, displayRadius: number): number {
  const kmPerAu = 149_597_870.7;
  const trueRadius = (radiusKm / kmPerAu) * SCENE_UNITS_PER_AU;
  return displayRadius / trueRadius;
}
