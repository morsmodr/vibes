import { MathUtils, Spherical, Vector3, type PerspectiveCamera } from "three/webgpu";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Markers } from "../view/markers.ts";

function shortest(angle: number) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function createHomeFocus(camera: PerspectiveCamera, controls: OrbitControls) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const orbit = new Spherical(), point = new Vector3();
  const visits: { id: number; pivot: Vector3; orbit: Spherical }[] = [];
  let turn: ((dt: number) => boolean) | undefined;
  let zoomStart = 0;
  const cancel = () => {
    if (!turn) return;
    turn = undefined;
    zoomStart = controls.getDistance();
  };
  controls.addEventListener("start", cancel);

  function currentOrbit() {
    return new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  }

  function glide(pivot: Vector3, to: Spherical, returning: boolean) {
    const origin = controls.target.clone();
    const from = currentOrbit();
    const yaw = shortest(to.theta - from.theta);
    const duration = Math.min(0.7, 0.36 + 0.18 * Math.abs(yaw));
    let elapsed = 0;

    // Flush inertial rotation from the last gesture before taking the first step.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    turn = dt => {
      elapsed += dt;
      const t = still.matches ? 1 : MathUtils.smoothstep(elapsed, 0, duration);
      // The stage sets the pivot height and keeps the eye above the ground.
      controls.target.x = MathUtils.lerp(origin.x, pivot.x, t);
      controls.target.z = MathUtils.lerp(origin.z, pivot.z, t);
      orbit.set(MathUtils.lerp(from.radius, to.radius, t), MathUtils.lerp(from.phi, to.phi, t), from.theta + yaw * t);
      camera.position.setFromSpherical(orbit).add(controls.target);
      // Keep the way back if the player interrupts the return gesture.
      if (t === 1 && returning) visits.pop();
      return t === 1;
    };
  }

  function aim(id: number, roof: Vector3) {
    const from = currentOrbit();
    if (visits.at(-1)?.id !== id) visits.push({ id, pivot: controls.target.clone(), orbit: from });
    // Shift the orbit so even a home behind the camera needs only a short turn.
    const bearing = Math.atan2(camera.position.x - roof.x, camera.position.z - roof.z);
    const yaw = MathUtils.clamp(shortest(bearing - from.theta), -1.1, 1.1);
    const distance = Math.max(MathUtils.clamp(from.radius, 78, 96), 2.4 * roof.y);
    glide(roof, new Spherical(distance, Math.min(from.phi, 1.02), from.theta + yaw), false);
  }

  return {
    aim, cancel,
    // Follow the actual roof through orbit, resize, earthworks and loss of the light.
    hit(markers: Markers, x: number, y: number) {
      const visit = visits.at(-1);
      if (!visit) return false;
      markers.roof(visit.id, point).project(camera);
      if (Math.abs(point.z) > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return false;
      const dx = x - (1 + point.x) * innerWidth / 2;
      const dy = y - (1 - point.y) * innerHeight / 2;
      return Math.hypot(dx, dy) <= 28;
    },
    back() {
      const visit = visits.at(-1);
      if (visit) glide(visit.pivot, visit.orbit, true);
    },
    update(dt: number) {
      if (turn?.(dt)) cancel();
      // Pulling back restores the original orbit centre, even after multiple visits.
      const valley = visits[0]?.pivot;
      const distance = controls.getDistance();
      if (valley && !turn && distance > zoomStart + 0.001) {
        const wide = 210;
        const amount = distance >= wide ? 1 : (distance - zoomStart) / (wide - zoomStart);
        camera.position.sub(controls.target);
        controls.target.x = MathUtils.lerp(controls.target.x, valley.x, amount);
        controls.target.z = MathUtils.lerp(controls.target.z, valley.z, amount);
        camera.position.add(controls.target);
        zoomStart = distance;
        if (amount === 1) visits.length = 0;
      }
      controls.update();
    },
  };
}
