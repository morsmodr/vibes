import { Box3, type PerspectiveCamera, Vector3 } from "three/webgpu";

type Ground = (x: number, z: number) => number;

// Keep the river composition where it fits. In portrait, look along the
// settlements so the narrow side of the screen needn't span the whole map.
export function landing(camera: PerspectiveCamera, river: Vector3, roofs: Vector3[], ground: Ground) {
  const eye = river.clone().add(new Vector3(10, 39, 156));
  const target = river.clone();
  if (!roofs.length) return { eye, target };

  const mid = new Box3().setFromPoints(roofs).getCenter(new Vector3());
  mid.y = river.y;
  const w = innerWidth, h = innerHeight;
  const projection = camera.projectionMatrix.elements;
  const scale = h * projection[5] / 2;
  const centre = h * (1 + projection[9]) / 2;
  const half = Math.max(1, w / 2 - 29);
  const above = Math.max(40, centre - 114), below = Math.max(40, centre - 42);
  let best = Infinity;

  // For each bearing compute the nearest eye satisfying all four frustum
  // planes. Penalise occluded roofs and badges that would merge.
  function consider(pivot: Vector3, yaw: number, tilt: number) {
    const back = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - tilt, yaw);
    const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const up = new Vector3().crossVectors(back, right);
    let distance = 161.1;
    const points = roofs.map(roof => {
      const p = roof.clone().sub(pivot);
      const x = p.dot(right), y = p.dot(up), z = p.dot(back);
      distance = Math.max(distance, z + scale * Math.max(Math.abs(x) / half, y / above, -y / below));
      return new Vector3(x, y, z);
    });
    let score = distance + 33 * Math.abs(yaw - .064) + 85 * (tilt - .245) + .28 * river.distanceTo(pivot);
    if (score >= best) return;
    const from = pivot.clone().addScaledVector(back, distance);
    for (const [i, point] of points.entries()) {
      const roof = roofs[i];
      point.multiplyScalar(scale / (distance - point.z)).setZ(0);
      for (let j = 0; j < i; j++) score += Math.max(0, 36 - point.distanceTo(points[j])) * 9;
      // No ridge can hide a roof once the sightline clears the highest summit.
      const ray = from.clone().sub(roof).normalize();
      for (let d = 1; d < distance + 256 && roof.y + ray.y * d < 62; d++) {
        if (ground(roof.x + d * ray.x, roof.z + d * ray.z) > roof.y + d * ray.y - .5) {
          score += 300;
          break;
        }
      }
    }
    if (score < best) {
      best = score;
      eye.copy(from);
      target.copy(pivot);
    }
  }
  consider(river, .064, .245);
  for (const tilt of [.245, .36, .5, .67]) {
    for (let i = -10; i <= 10; i++) consider(mid, .064 + i * .16, tilt);
  }
  return { eye, target };
}
