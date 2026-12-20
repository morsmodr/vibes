// Split each original edge at most once per pass, reusing its new
// vertex from the opposite face. All patterns preserve winding.
export function* subdivide(indices: Uint16Array | Uint32Array, at: number, split: (a: number, b: number) => number) {
  function triangle(i: number, j: number, k: number) {
    indices[at++] = i; indices[at++] = j; indices[at++] = k;
  }
  function divide(t: number, i: number, j: number, k: number, ij: number, jk: number) {
    indices[t] = i; indices[t + 1] = ij; indices[t + 2] = k;
    if (jk < 0) triangle(ij, j, k);
    else {
      triangle(ij, j, jk);
      triangle(ij, jk, k);
    }
  }

  const end = at;
  for (let t = 0; t < end; t += 3) {
    if (t % (8192 * 3) === 0) yield;
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const ab = split(a, b), bc = split(b, c), ca = split(c, a);
    if (ab < 0 && bc < 0 && ca < 0) continue;
    // Cut off each corner with two split edges. For one or two
    // splits, rotate the triangle to start at the first divided edge.
    if (ab >= 0 && bc >= 0 && ca >= 0) {
      indices[t] = ab; indices[t + 1] = bc; indices[t + 2] = ca;
      triangle(a, ab, ca);
      triangle(b, bc, ab);
      triangle(c, ca, bc);
    } else if (ab >= 0 && ca < 0) divide(t, a, b, c, ab, bc);
    else if (bc >= 0 && ab < 0) divide(t, b, c, a, bc, ca);
    else divide(t, c, a, b, ca, ab);
  }
  return at;
}
