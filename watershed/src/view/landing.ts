import type { PerspectiveCamera, Vector3 } from "three/webgpu";

type Ground = (x: number, z: number) => number;
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

// Keep the river composition where it fits. In portrait, look along the
// settlements so the narrow side of the screen needn't span the whole map.
export function landing(camera: PerspectiveCamera, river: Vector3, roofs: Vector3[], ground: Ground) {
  const projection = camera.projectionMatrix.elements;
  const fitted = fitHomes(river, roofs, ground, innerWidth, innerHeight, projection[5], projection[9]);
  return {
    eye: river.clone().set(fitted.eye.x, fitted.eye.y, fitted.eye.z),
    target: river.clone().set(fitted.target.x, fitted.target.y, fitted.target.z),
  };
}

// No renderer dependency. The preview worker has the same roofs,
// projection and ground sampler before the main 3D download completes.
export function fitHomes(river: Vec3, roofs: readonly Vec3[], ground: Ground,
    w: number, h: number, focal: number, inset: number): { eye: Vec3; target: Vec3 } {
  const eye: Vec3 = { x: river.x + 10, y: river.y + 39, z: river.z + 156 };
  const target: Vec3 = { x: river.x, y: river.y, z: river.z };
  if (!roofs.length) return { eye, target };

  let loX = roofs[0].x, loY = roofs[0].y, loZ = roofs[0].z;
  let hiX = loX, hiY = loY, hiZ = loZ;
  for (const roof of roofs) {
    if (roof.x < loX) loX = roof.x;
    if (roof.y < loY) loY = roof.y;
    if (roof.z < loZ) loZ = roof.z;
    if (roof.x > hiX) hiX = roof.x;
    if (roof.y > hiY) hiY = roof.y;
    if (roof.z > hiZ) hiZ = roof.z;
  }
  const mid: Vec3 = { x: loX + (hiX - loX) * .5, y: river.y, z: loZ + (hiZ - loZ) * .5 };
  const scale = h * focal / 2;
  const centre = h * (1 + inset) / 2;
  const half = Math.max(1, w / 2 - 29);
  const above = Math.max(40, centre - 114), below = Math.max(40, centre - 42);
  let best = Infinity;

  // For each bearing compute the nearest eye satisfying all four frustum
  // planes. Penalise occluded roofs and badges that would merge.
  function consider(pivot: Vec3, yaw: number, tilt: number) {
    const phi = Math.PI / 2 - tilt;
    const sinPhi = Math.sin(phi);
    const backX = sinPhi * Math.sin(yaw), backY = Math.cos(phi), backZ = sinPhi * Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    // cross(back, right) with rightY = 0
    const upX = backY * rightZ;
    const upY = backZ * rightX - backX * rightZ;
    const upZ = -backY * rightX;
    let distance = 161.1;
    const points = roofs.map(roof => {
      const dx = roof.x - pivot.x, dy = roof.y - pivot.y, dz = roof.z - pivot.z;
      const x = dx * rightX + dz * rightZ;
      const y = dx * upX + dy * upY + dz * upZ;
      const z = dx * backX + dy * backY + dz * backZ;
      distance = Math.max(distance, z + scale * Math.max(Math.abs(x) / half, y / above, -y / below));
      return { x, y, z };
    });
    const riverDist = Math.hypot(river.x - pivot.x, river.y - pivot.y, river.z - pivot.z);
    let score = distance + 33 * Math.abs(yaw - .064) + 85 * (tilt - .245) + .28 * riverDist;
    if (score >= best) return;
    const fromX = pivot.x + backX * distance;
    const fromY = pivot.y + backY * distance;
    const fromZ = pivot.z + backZ * distance;
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      const roof = roofs[i];
      const inv = scale / (distance - point.z);
      point.x *= inv;
      point.y *= inv;
      point.z = 0;
      for (let j = 0; j < i; j++) {
        const prev = points[j];
        score += Math.max(0, 36 - Math.hypot(point.x - prev.x, point.y - prev.y)) * 9;
      }
      // No ridge can hide a roof once the sightline clears the highest summit.
      const rx = fromX - roof.x, ry = fromY - roof.y, rz = fromZ - roof.z;
      const len = Math.hypot(rx, ry, rz) || 1;
      const rayX = rx / len, rayY = ry / len, rayZ = rz / len;
      for (let d = 1; d < distance + 256 && roof.y + rayY * d < 62; d++) {
        if (ground(roof.x + d * rayX, roof.z + d * rayZ) > roof.y + d * rayY - .5) {
          score += 300;
          break;
        }
      }
    }
    if (score < best) {
      best = score;
      eye.x = fromX; eye.y = fromY; eye.z = fromZ;
      target.x = pivot.x; target.y = pivot.y; target.z = pivot.z;
    }
  }
  consider(river, .064, .245);
  for (const tilt of [.245, .36, .5, .67]) {
    for (let i = -10; i <= 10; i++) consider(mid, .064 + i * .16, tilt);
  }
  // Enforce the same +7 wu terrain clearance used by live orbit clamping so
  // the landing frame never snaps vertically upward at t = 1.
  eye.y = Math.max(eye.y, ground(eye.x, eye.z) + 7);
  return { eye, target };
}
