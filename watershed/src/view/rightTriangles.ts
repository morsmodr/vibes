// Right triangles over a height grid, as few as an error allows. Each point is
// the middle of one pair of triangles; a pair splits when its point, or any
// below it, is off by more than one. Neighbours always meet without cracks.

/** `side` samples a side, one less than a power of two apart: the last row counts twice.
 *  `miss` gives a point's error for a height difference. Returns three samples per triangle. */
export function rightTriangles(h: Float32Array, side: number, miss: (i: number, off: number) => number, keep: (x: number, z: number) => boolean): Uint32Array {
  const last = side, wide = side + 1, worst = new Float32Array(wide * wide);
  const index = (x: number, z: number) => Math.min(z, side - 1) * side + Math.min(x, side - 1);
  const off = (x: number, z: number, u: number, v: number) => {
    const i = index(x, z);
    return miss(i, Math.abs(h[i] - 0.5 * (h[index(x - u, z - v)] + h[index(x + u, z + v)])));
  };
  for (let s = 1; s < last; s *= 2) {
    const half = s / 2;
    // Middles of straight edges.
    for (let z = 0; z <= last; z += s) for (let x = (z / s) % 2 ? 0 : s; x <= last; x += 2 * s) {
      let e = (z / s) % 2 ? off(x, z, 0, s) : off(x, z, s, 0);
      if (s > 1) for (let v = -half; v <= half; v += s) for (let u = -half; u <= half; u += s) {
        const a = x + u, b = z + v;
        if (a >= 0 && b >= 0 && a <= last && b <= last) e = Math.max(e, worst[b * wide + a]);
      }
      worst[z * wide + x] = e;
    }
    // Middles of squares. The diagonal runs out from the middle of the square around.
    for (let z = s; z < last; z += 2 * s) for (let x = s; x < last; x += 2 * s) {
      const lean = (((x - s) / (2 * s)) + ((z - s) / (2 * s))) % 2 ? -s : s;
      const i = z * wide + x;
      worst[i] = Math.max(off(x, z, s, lean), worst[i - s], worst[i + s], worst[i - s * wide], worst[i + s * wide]);
    }
  }
  let out = new Uint32Array(1 << 21), used = 0;
  const lay = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (Math.abs(ax - cx) + Math.abs(az - cz) > 1 && worst[mz * wide + mx] > 1) {
      lay(cx, cz, ax, az, mx, mz);
      lay(bx, bz, cx, cz, mx, mz);
      return;
    }
    // Past the last row lies only its copy.
    if (Math.min(ax, bx, cx) >= side - 1 || Math.min(az, bz, cz) >= side - 1) return;
    const a = index(ax, az), b = index(bx, bz), c = index(cx, cz);
    if (a === b || b === c || a === c || !keep((ax + bx + cx) / 3, (az + bz + cz) / 3)) return;
    if (used + 3 > out.length) { const more = new Uint32Array(2 * out.length); more.set(out); out = more; }
    out[used++] = a; out[used++] = b; out[used++] = c;
  };
  lay(0, 0, last, last, last, 0);
  lay(last, last, 0, 0, 0, last);
  return out.subarray(0, used);
}
