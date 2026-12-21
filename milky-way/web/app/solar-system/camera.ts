import { Quaternion, Spherical, Vector3 } from "three";

import { eclipticToScene } from "../astronomy/display";

const WORLD_Y = new Vector3(0, 1, 0);

/** Camera elevation above the ecliptic in the opening and "Return to the Sun" view. */
export const HOME_ELEVATION = 20 * (Math.PI / 180);

/** Unit vector toward ecliptic north, in scene axes. Level means this points up on screen. */
export function eclipticNorth(): Vector3 {
  return new Vector3(...eclipticToScene([0, 0, 1])).normalize();
}

/** Opening view: the Sun centred, the planets' orbits running left to right. */
export function homePosition(distance: number): Vector3 {
  const [x, y, z] = eclipticToScene([0, -Math.cos(HOME_ELEVATION), Math.sin(HOME_ELEVATION)]);
  return new Vector3(x, y, z).setLength(distance);
}

/**
 * Rotate the camera's up vector about the sight line. Positive angles bank to
 * the right: the horizon turns counter-clockwise on screen.
 */
export function rollCamera(up: Vector3, position: Vector3, target: Vector3, angle: number) {
  const sight = target.clone().sub(position);
  if (sight.lengthSq() === 0) return;
  up.applyAxisAngle(sight.normalize(), angle).normalize();
}

/** Signed angle from the current horizon to ecliptic north, about the sight line. */
export function levelError(up: Vector3, position: Vector3, target: Vector3, north: Vector3): number {
  const sight = target.clone().sub(position).normalize();
  const wanted = north.clone().addScaledVector(sight, -north.dot(sight));
  if (wanted.lengthSq() < 1e-6) return 0;
  const current = up.clone().addScaledVector(sight, -up.dot(sight));
  wanted.normalize();
  current.normalize();
  return Math.atan2(sight.dot(current.clone().cross(wanted)), current.dot(wanted));
}

/**
 * Turn the horizon so ecliptic north points up on screen. Position, target and
 * zoom stay put. Looking straight along the pole there is no horizon to find,
 * so the current roll is kept.
 */
export function levelCamera(up: Vector3, position: Vector3, target: Vector3, north: Vector3) {
  const sight = target.clone().sub(position);
  if (sight.lengthSq() === 0) return;
  sight.normalize();
  const wanted = north.clone().addScaledVector(sight, -north.dot(sight));
  if (wanted.lengthSq() < 1e-6) return;
  up.copy(wanted.normalize());
}

/** Rotate the sight line about the camera, not the camera about its target. */
export function lookDrag(position: Vector3, target: Vector3, up: Vector3, viewportHeight: number) {
  // Yaw about the camera's own up axis so looking around follows a rolled horizon.
  const toWorld = new Quaternion().setFromUnitVectors(up.clone().normalize(), WORLD_Y);
  const fromWorld = toWorld.clone().invert();
  const start = new Spherical().setFromVector3(target.clone().sub(position).applyQuaternion(toWorld));
  const direction = start.clone();
  const offset = new Vector3();
  const radiansPerPixel = Math.PI / Math.max(800, viewportHeight);
  let axis: "yaw" | "pitch" | "both" | undefined;

  // Use total displacement so small vertical errors never accumulate into tilt.
  return (dx: number, dy: number) => {
    if (!axis) {
      const x = Math.abs(dx);
      const y = Math.abs(dy);
      if (Math.max(x, y) < 8) return;
      axis = x >= 1.5 * y ? "yaw" : y >= 1.5 * x ? "pitch" : "both";
    }
    direction.theta = start.theta - (axis === "pitch" ? 0 : dx * radiansPerPixel);
    direction.phi = start.phi + (axis === "yaw" ? 0 : dy * radiansPerPixel);
    direction.makeSafe();
    offset.setFromSpherical(direction).applyQuaternion(fromWorld);
    target.copy(position).add(offset);
  };
}

/** One camera command. Free Camera has no active command. */
export function cameraMove(
  position: Vector3,
  target: Vector3,
  distance: number,
  mode: "focus" | "follow",
) {
  const start = target.clone();
  const startDistance = position.distanceTo(target);
  const lastTarget = start.clone();
  const offset = new Vector3();
  let elapsed = 0;

  return (body: Vector3, delta: number): boolean => {
    // OrbitControls moves its target on pan, but not on orbit or zoom.
    // Yield before applying any more orbital motion, even during the flight.
    if (!target.equals(lastTarget)) return false;

    offset.subVectors(position, target);
    if (elapsed < 1) {
      elapsed = Math.min(1, elapsed + delta / 1.2);
      const t = 1 - (1 - elapsed) ** 3;
      target.lerpVectors(start, body, t);
      offset.setLength(startDistance + (distance - startDistance) * t);
    } else {
      target.copy(body);
    }
    position.copy(target).add(offset);
    lastTarget.copy(target);
    return elapsed < 1 || mode === "follow";
  };
}
