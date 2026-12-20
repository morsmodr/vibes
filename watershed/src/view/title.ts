import { Vector3, type PerspectiveCamera } from "three/webgpu";

// A camera-facing sign drawn with the original HTML glyphs. Unproject
// the centre through the real lens, including the planning toolbar inset.
export function passTitle(camera: PerspectiveCamera, landing: Vector3) {
  const word = document.querySelector<HTMLElement>("#dawn.lit span");
  if (!word) return;
  const depth = Math.max(1, camera.position.distanceTo(landing) * .94);
  const ray = new Vector3(0, 0, .5).unproject(camera).sub(camera.position);
  const anchor = camera.position.clone().addScaledVector(ray, depth / ray.dot(camera.getWorldDirection(new Vector3())));
  const point = new Vector3();
  const width = innerWidth, height = innerHeight;

  // A short shutter on the lettering only. Reuse two small compositor
  // layers to sample along the projected motion, including magnification.
  const samples = [-1, 1].map(side => {
    const layer = word.cloneNode(true) as HTMLElement;
    layer.style.opacity = "0";
    word.after(layer);
    return { layer, side };
  });
  let last = 0, x = 0, y = 0, scale = 1;
  return () => {
    point.copy(anchor).applyMatrix4(camera.matrixWorldInverse);
    const distance = -point.z;
    // Let the sign lift clear on shallow approaches. No second animation
    // clock: if the eye stops, so does the sign. Never steer the camera.
    point.y += Math.max(0, depth - distance) * .24;
    const size = depth / Math.max(distance, .01);
    point.applyMatrix4(camera.projectionMatrix);
    if (distance < .14 * depth || point.y > 1 + .25 * size ||
        width !== innerWidth || height !== innerHeight) {
      word.hidden = true;
      for (const { layer } of samples) layer.remove();
      return true;
    }

    const now = Number(document.timeline.currentTime ?? performance.now());
    const dx = point.x * width / 2 - x, dy = -point.y * height / 2 - y, ds = size - scale;
    const speed = Math.hypot(dx, dy);
    const dt = Math.max(1, now - last);
    // Limit the smear to two CSS pixels either side, even on a missed frame.
    const shutter = Math.min(1.6 / dt, 2 / Math.max(1, speed));
    const amount = Math.min(.26, Math.max(0, speed / dt - .65) * .14);
    x += dx;
    y += dy;
    scale = size;
    last = now;
    const pose = (f: number) => `translate3d(${x + dx * f}px,${y + dy * f}px,0) scale(${(size + ds * f) / 2})`;
    word.style.transform = pose(0);
    for (const { layer, side } of samples) {
      layer.style.opacity = String(amount);
      if (amount) layer.style.transform = pose(side * shutter);
    }
  };
}
