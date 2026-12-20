export type Valley = { key: number; basin: boolean; bearing: number; pitch: number };
export type Frame = { width: number; height: number; inset: number };

// The preview zooms around the projection of (0, 12, 0). Put the live
// camera at the corresponding distance on that same ray for the dissolve.
export function eyeAt(scale: number) {
  return { x: 32 / scale, y: 12 + 344 / scale, z: 102 / scale };
}

export type Surface = { heights: Float32Array; depth: Float32Array };
