export type Valley = { key: number; basin: boolean; bearing: number; pitch: number; wind: number };
export type Frame = { width: number; height: number; inset: number };

// Both renderers follow the same arc through the dissolve. Keep losing
// altitude even if the full scene takes several seconds to arrive.
export function eyeAt(seconds: number) {
  const arc = 1 / (1 + seconds * 0.235);
  const angle = 0.32 * arc;
  const distance = 36 + 72 * arc;
  return { x: distance * Math.sin(angle), y: 198 + 158 * arc, z: distance * Math.cos(angle) };
}
