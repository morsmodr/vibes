export type MarkerBox = { left: number; right: number; y: number };

/** Place labels in priority order without moving their 14px ring off the body. */
export function placeMarker(
  placed: MarkerBox[], x: number, y: number, width: number, viewportWidth: number, canFlip: boolean,
): "left" | "right" | null {
  for (const side of ["right", "left"] as const) {
    if (side === "left" && !canFlip) break;
    const left = side === "right" ? x - 7 : x + 7 - width;
    const right = left + width;
    if (left < 0 || right > viewportWidth) continue;
    // The buttons are 40px tall. Keep a small horizontal gap between taps.
    if (placed.some((box) => Math.abs(y - box.y) < 40 && left < box.right + 4 && right > box.left - 4)) continue;
    placed.push({ left, right, y });
    return side;
  }
  return null;
}
