// Priority-flood drainage routing and valley focal-point selection.
// Extracted from terrain.ts so approach.worker.ts does not bundle erosion or river carving.

/**
 * Where water drains: for every cell, the neighbour it flows to on the way off the map, and the
 * level it flows at once hollows are filled (lakes). Priority-flood inward from the low front
 * edge only, so every river crosses the map instead of slipping off the back or sides.
 */
export function drainage(h: Float32Array, n: number) {
  const level = new Float32Array(n * n);
  const next = new Int32Array(n * n).fill(-1);
  const seen = new Uint8Array(n * n);
  // Binary min-heap of cells keyed by level.
  // A cell enters the heap at most once. Move one item at a time,
  // preserving the original left-first ordering at equal levels.
  const heap = new Int32Array(n * n);
  let size = 0;
  const push = (i: number) => {
    let c = size++;
    const li = level[i];
    while (c > 0) {
      const p = (c - 1) >> 1;
      const hp = heap[p];
      if (level[hp] <= li) break;
      heap[c] = hp;
      c = p;
    }
    heap[c] = i;
  };
  const pop = () => {
    const top = heap[0], last = heap[--size];
    const lLast = level[last];
    let c = 0;
    while (2 * c + 1 < size) {
      const l = 2 * c + 1, r = l + 1;
      const m = r < size && level[heap[r]] < level[heap[l]] ? r : l;
      const hm = heap[m];
      if (level[hm] >= lLast) break;
      heap[c] = hm;
      c = m;
    }
    heap[c] = last;
    return top;
  };
  for (let i = (n - 1) * n; i < n * n; i++) { level[i] = h[i]; seen[i] = 1; push(i); }
  const order = new Int32Array(n * n);
  let k = 0;
  const nMinus1 = n - 1;
  const visit = (i: number, c: number, lc: number) => {
    if (seen[i]) return;
    seen[i] = 1;
    const hi = h[i];
    level[i] = hi > lc ? hi : lc;
    next[i] = c;
    push(i);
  };
  while (size) {
    const c = pop();
    order[k++] = c;
    const cx = c % n, cy = (c / n) | 0;
    const lc = level[c] + 1e-3;
    if (cx > 0 && cx < nMinus1 && cy > 0 && cy < nMinus1) {
      // Exact visitation order matching dy=-1..1, dx=-1..1 (skipping 0,0 which is already seen).
      visit(c - n - 1, c, lc);
      visit(c - n, c, lc);
      visit(c - n + 1, c, lc);
      visit(c - 1, c, lc);
      visit(c + 1, c, lc);
      visit(c + n - 1, c, lc);
      visit(c + n, c, lc);
      visit(c + n + 1, c, lc);
    } else {
      for (let dy = -1; dy <= 1; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= n) continue;
        const row = y * n;
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= n) continue;
          visit(row + x, c, lc);
        }
      }
    }
  }
  return { level, next, order };
}

/** Find a major confluence or incised channel, favouring the playable middle reach. */
export function valleyFocus(h: Float32Array, n: number) {
  const { next, order } = drainage(h, n);
  const area = new Uint32Array(n * n).fill(1);
  const scale = n / 256;
  const r = Math.round(6 * scale);
  let best = 0, target = Math.floor(n / 2) * (n + 1);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k], x = (i % n) / scale, y = Math.floor(i / n) / scale;
    if (next[i] >= 0) area[next[i]] += area[i];
    if (x < 24 || x > 232 || y < 125 || y > 188) continue;
    const shoulder = Math.min(h[i - r], h[i + r]) - h[i];
    const weight = 1 + Math.max(0, Math.min(1.5, shoulder));
    const score = area[i] * weight / (1 + ((x - 128) / 84) ** 2 + ((y - 159) / 24) ** 2);
    if (score > best) { best = score; target = i; }
  }
  return { x: target % n, y: Math.floor(target / n) };
}
