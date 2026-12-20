import { MathUtils, Spherical, Vector3, type PerspectiveCamera } from "three/webgpu";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// Shift the orbit towards a roof while turning, so even a home behind a
// close camera can be reached without swinging all the way round the valley.
export function createHomeFocus(camera: PerspectiveCamera, controls: OrbitControls) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const orbit = new Spherical();
  let turn: ((dt: number) => boolean) | undefined;
  let valley: Vector3 | undefined;
  let zoomStart = 0;
  const cancel = () => {
    if (!turn) return;
    turn = undefined;
    zoomStart = controls.getDistance();
  };
  controls.addEventListener("start", cancel);

  function aim(roof: Vector3) {
    const origin = controls.target.clone();
    valley ??= origin;
    const from = new Spherical().setFromVector3(camera.position.clone().sub(origin));
    const bearing = Math.atan2(camera.position.x - roof.x, camera.position.z - roof.z);
    const delta = bearing - from.theta;
    const yaw = MathUtils.clamp(Math.atan2(Math.sin(delta), Math.cos(delta)), -1.1, 1.1);
    const distance = Math.max(MathUtils.clamp(from.radius, 78, 96), 2.4 * roof.y);
    const polar = Math.min(from.phi, 1.02);
    const duration = 0.36 + 0.18 * Math.abs(yaw);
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
      controls.target.x = MathUtils.lerp(origin.x, roof.x, t);
      controls.target.z = MathUtils.lerp(origin.z, roof.z, t);
      orbit.set(MathUtils.lerp(from.radius, distance, t), MathUtils.lerp(from.phi, polar, t), from.theta + yaw * t);
      camera.position.setFromSpherical(orbit).add(controls.target);
      return t === 1;
    };
  }

  return {
    aim, cancel,
    update(dt: number) {
      if (turn?.(dt)) cancel();
      // There is no pan tool. Pulling back from a cottage gradually restores
      // the original orbit centre so the whole catchment stays reachable.
      const distance = controls.getDistance();
      if (valley && !turn && distance > zoomStart) {
        const wide = 210;
        const amount = distance >= wide ? 1 : (distance - zoomStart) / (wide - zoomStart);
        camera.position.sub(controls.target);
        controls.target.x = MathUtils.lerp(controls.target.x, valley.x, amount);
        controls.target.z = MathUtils.lerp(controls.target.z, valley.z, amount);
        camera.position.add(controls.target);
        zoomStart = distance;
        if (amount === 1) valley = undefined;
      }
      controls.update();
    },
  };
}
