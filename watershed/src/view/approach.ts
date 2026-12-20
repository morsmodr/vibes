export type Valley = { key: number; basin: boolean; bearing: number; pitch: number };
export type Frame = { width: number; height: number; inset: number };

// One lens from first paint to the orbit. Approach a holding altitude
// asymptotically so a delayed renderer can't take us past the homes.
const pitch = 1.22, distance = 400;
export const overscan = 1.09;
function path(ms: number) {
  const fall = 1 - Math.exp(-ms / 1470);
  return { tilt: pitch - .36 * fall, radius: distance - 153 * fall };
}

export function eyeAt(ms: number) {
  const { tilt, radius } = path(ms);
  const back = Math.cos(tilt) * radius;
  return { x: Math.sin(.064) * back, y: 12 + Math.sin(tilt) * radius, z: Math.cos(.064) * back };
}

// Reproject the y=12 plane of the shaded grid through the moving lens.
// This lets the compositor carry the pitch through compilation without
// submitting another WebGL draw every frame. The live mesh adds parallax.
export function projection(ms: number, height: number) {
  const { tilt, radius } = path(ms);
  const zoom = distance / radius;
  const x = overscan * zoom, y = x * Math.sin(tilt) / Math.sin(pitch);
  const w = overscan * (Math.cos(pitch) - zoom * Math.cos(tilt)) / (.9813 * height * Math.sin(pitch));
  return `matrix3d(${x},0,0,0,0,${y},0,${w},0,0,1,0,0,0,0,1)`;
}

export type Surface = { heights: Float32Array; depth?: Float32Array };
