import { tileSpan as span } from "../reach/frame.ts";
import type { BufferGeometry } from "three";

// The static prefix holds downstream faces sharing the live boundary.
// A corner at or below 0.06 gets a negative offset (water.ts), so a triangle
// with three such corners can never pass the interpolated-depth discard.
// Keep a conservative superset in the original row/triangle order, including
// both neighbours of every tile edge. Never cull based on yesterday's flood.
export function wetTiles(geometry: BufferGeometry, n: number) {
  const index = geometry.getIndex()!;
  const dst = index.array;
  const last = n - 1, columns = Math.ceil(last / span);
  const active = new Uint8Array(columns * columns);

  let retained = -1;

  return (next: Uint8Array) => {
    let count = 0, added = false;
    for (let i = 0; i < next.length; i++) {
      count += next[i];
      if (next[i] && !active[i]) added = true;
    }
    // Recession can leave old dry tiles in the list until it is worth
    // uploading a smaller buffer. A newly wet corner is always immediate.
    if (!added && retained >= 0 && count >= retained * .75) return;
    // When rain wets most of the grid, return to a single stable full
    // buffer. Avoid repeatedly uploading nearly every index at flood peak.
    if (count > next.length * .6) {
      if (retained === next.length) return;
      active.fill(1);
      retained = active.length;
    } else {
      active.set(next);
      retained = count;
    }
    let end = dst.length - last * last * 6;
    for (let y = 0; y < last; y++) {
      const row = Math.floor(y / span) * columns;
      for (let x = 0; x < last; x += span) {
        if (!active[row + x / span]) continue;
        const stop = y * n + Math.min(x + span, last);
        for (let i = y * n + x; i < stop; i++) {
          dst[end++] = i;
          dst[end++] = i + n;
          dst[end++] = i + 1;
          dst[end++] = i + n;
          dst[end++] = i + n + 1;
          dst[end++] = i + 1;
        }
      }
    }
    geometry.setDrawRange(0, end);
    index.clearUpdateRanges();
    if (end) {
      index.addUpdateRange(0, end);
      index.needsUpdate = true;
    }
  };
}
