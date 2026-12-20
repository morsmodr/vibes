import { MathUtils, Spherical, Vector3, type PerspectiveCamera } from "three/webgpu";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { landing } from "../view/landing.ts";

function shortest(angle: number) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function createHomeFocus(camera: PerspectiveCamera, controls: OrbitControls) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const orbit = new Spherical();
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

  function aim(id: number, roof: Vector3, source: "edge" | "roof") {
    const last = visits.at(-1);
    if (source === "roof" && last?.id === id) {
      glide(last.pivot, last.orbit, true);
      return;
    }
    const from = currentOrbit();
    if (last?.id !== id) visits.push({ id, pivot: controls.target.clone(), orbit: from });
    // Shift the orbit so even a home behind the camera needs only a short turn.
    const bearing = Math.atan2(camera.position.x - roof.x, camera.position.z - roof.z);
    const yaw = MathUtils.clamp(shortest(bearing - from.theta), -1.1, 1.1);
    // The foreground cottage can already be closer than the orbit centre.
    // Come in from its actual distance and keep the wider framing for warnings.
    const framing = source === "roof"
      ? MathUtils.clamp(camera.position.distanceTo(roof) * 0.62, 52, 74)
      : MathUtils.clamp(from.radius, 78, 96);
    let distance = Math.max(framing, 2.4 * roof.y);
    if (source === "roof") distance = Math.min(distance, from.radius);
    glide(roof, new Spherical(distance, Math.min(from.phi, 1.02), from.theta + yaw), false);
  }

  return {
    aim, cancel,
    reveal(roofs: Vector3[], height: number, ground: (x: number, z: number) => number) {
      // Keep the player's view when the roofs and their signs already fit.
      if (roofs.every(roof => {
        const p = roof.clone().project(camera);
        const y = (1 - p.y) * innerHeight / 2;
        return Math.abs(p.z) <= 1 && Math.abs(p.x) <= 1 - 48 / innerWidth && y > 48 && y < height - 22;
      })) return;
      const pivot = controls.target.clone();
      pivot.y = 29; // the stage's wide orbit
      const { eye, target } = landing(camera, pivot, roofs, ground);
      const to = new Spherical().setFromVector3(eye.sub(target));
      controls.maxDistance = Math.max(controls.maxDistance, to.radius);
      visits.length = 0;
      glide(target, to, false);
    },
    get current() { return visits.at(-1)?.id; },
    get moving() { return !!turn; },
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
