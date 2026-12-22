// With X and Z fixed the area-weighted normal is affine in the three
// heights. Project the proposed displacements onto the safe half-space.
// One complete sweep with no violations is required, including neighbours.
export function* secureRim(p: Float32Array, q: Float32Array, idx: Uint32Array | Uint16Array) {
  const allowed = new Uint8Array(p.length / 3);
  for (let i = 0; i < p.length; i += 3) allowed[i / 3] = +(q[i + 1] !== p[i + 1]);
  // A changed vertex can only invalidate its incident triangles.
  const heads = new Int32Array(allowed.length).fill(-1),
    next = new Int32Array(idx.length);
  const queued = new Uint8Array(idx.length / 3);
  let active: number[] = [];
  for (let i = 0; i < idx.length; i += 3) {
    if (!allowed[idx[i]] && !allowed[idx[i + 1]] && !allowed[idx[i + 2]]) continue;
    active.push(i);
    for (let j = i; j < i + 3; j++) {
      next[j] = heads[idx[j]];
      heads[idx[j]] = j;
    }
  }
  function schedule(v: number) {
    if (!allowed[v]) return;
    for (let j = heads[v]; j !== -1; j = next[j]) {
      const k = (j / 3) | 0;
      if (!queued[k]) {
        queued[k] = 1;
        active.push(3 * k);
      }
    }
  }
  function* scan(project: boolean) {
    let bad = 0,
      bound = 1;
    const batch = project ? active : null;
    if (batch) {
      active = [];
      for (const i of batch) queued[i / 3] = 0;
    }
    for (let t = 0; t < (batch ? batch.length : idx.length / 3); t++) {
      if (t && t % 24576 === 0) yield;
      const i = batch ? batch[t] : t * 3;
      const a = idx[i],
        b = idx[i + 1],
        c = idx[i + 2];
      if (!allowed[a] && !allowed[b] && !allowed[c]) continue;
      const x = p[3 * b] - p[3 * a],
        z = p[3 * b + 2] - p[3 * a + 2],
        l = p[3 * c] - p[3 * a],
        r = p[3 * c + 2] - p[3 * a + 2];
      const y = p[3 * a + 1],
        v = p[3 * b + 1] - y,
        w = p[3 * c + 1] - y;
      const nx = v * r - z * w,
        ny = z * l - x * r,
        nz = x * w - v * l;
      const denom = nx * nx + ny * ny + nz * nz;
      if (!(denom > 0)) throw Error("degenerate source");
      const gb = (nx * r - nz * l) / denom,
        gc = (nz * x - nx * z) / denom,
        ga = -gb - gc;
      const qa = q[3 * a + 1],
        qb = q[3 * b + 1],
        qc = q[3 * c + 1];
      const ratio = 1 + gb * (qb - qa - v) + gc * (qc - qa - w);
      if (!Number.isFinite(ratio)) throw Error("invalid deformation");
      if (ratio > 0.18) continue;
      bad++;
      bound = Math.min(bound, 0.75 / (1 - ratio));
      if (!project) continue;
      const mag = ga * ga * allowed[a] + gb * gb * allowed[b] + gc * gc * allowed[c];
      if (mag <= 0) continue;
      const step = (0.3 - ratio) / mag;
      if (allowed[a]) q[3 * a + 1] = qa + step * ga;
      if (allowed[b]) q[3 * b + 1] = qb + step * gb;
      if (allowed[c]) q[3 * c + 1] = qc + step * gc;
      schedule(a);
      schedule(b);
      schedule(c);
    }
    return { bad, bound };
  }
  if (!(yield* scan(false)).bad) return;
  for (let pass = 1; pass <= 2048; pass++) {
    if (pass % 16 === 0) yield;
    if (!(yield* scan(true)).bad) break;
  }
  // The queue is an optimization. Always verify the whole result. If a
  // cluster cannot converge, attenuate against the tightest remaining
  // constraint and verify again after Float32 rounding.
  const final = yield* scan(false);
  if (!final.bad) return;
  for (let i = 1; i < p.length; i += 3) q[i] = p[i] + final.bound * (q[i] - p[i]);
  if ((yield* scan(false)).bad) q.set(p);
}
