// Shallow-water "virtual pipes" model: each cell exchanges water with its four
// neighbours through pipes whose flow accelerates with the difference in water
// surface height. Map edges are open, so rivers can drain off the map.
//
// The map is always 256 world units across, so a cell is 256/n units wide. Fluxes are volumes
// per sim second and a cell's depth changes by its net flux over its area, which keeps waves at
// the same world speed at any grid size (they cross 1/cellSize more cells per second).
//
// Surface heights and fluxes live on an (n+2)² grid with a ghost ring around the map,
// so the inner loops need no edge checks (about 30% faster at 512² than with them).

const GRAVITY = 9.81;
const DAMPING = 0.995; // bleeds energy so the surface settles instead of sloshing forever

export interface Spring {
  index: number;
  rate: number; // depth units per sim second
}

// Only the initial open-boundary survey inside createYear uses this
// one-shot accelerator. Restore the caller's scope even on failed setup.
type Kernel = import("./reach/kernel.ts").Kernel;
let survey: Kernel | undefined;
export function withSurveyKernel<T>(kernel: Kernel | undefined, build: () => T): T {
  const previous = survey;
  survey = kernel;
  try { return build(); }
  finally { survey = previous; }
}

export class WaterSim {
  readonly n: number;
  readonly cellArea: number; // in world units², (256/n)²
  readonly terrain: Float32Array; // n×n
  readonly depth: Float32Array; // n×n
  private readonly surface: Float32Array; // padded
  private readonly fluxL: Float32Array; // padded
  private readonly fluxR: Float32Array;
  private readonly fluxT: Float32Array; // toward row - 1
  private readonly fluxB: Float32Array; // toward row + 1
  springs: Spring[] = [];
  rain = 0; // depth units per sim second, on every cell
  evaporation = 0.0004; // depth units per sim second

  // Optional physical extent and sealed perimeter for coupled-domain studies.
  // The normal game retains its 256-unit span and open ghost ring.
  private readonly kernel?: import("./reach/kernel.ts").Kernel;
  private readonly sealed: boolean;
  evaporationLoss = 0;
  constructor(n: number, terrain: Float32Array, depth: Float32Array = new Float32Array(n * n),
    domain?: { span: number; sealed: boolean; kernel?: import("./reach/kernel.ts").Kernel }) {
    this.sealed = domain?.sealed ?? false;
    this.n = n;
    this.cellArea = ((domain?.span ?? 256) / n) ** 2;
    const open = !domain && this.cellArea === 1 && survey?.depth.length === n * n ? survey : undefined;
    const k = domain?.kernel ?? open;
    if (k) {
      if (open) survey = undefined;
      if (this.sealed !== k.sealed || this.cellArea !== 1 || n*n !== k.depth.length) throw new Error("Incompatible reach grid");
      this.kernel = k;
      this.terrain = k.terrain;
      this.depth = k.depth;
      this.terrain.set(terrain);
      this.depth.set(depth);
      this.surface = k.surface;
      this.fluxL = k.fluxL;
      this.fluxR = k.fluxR;
      this.fluxT = k.fluxT;
      this.fluxB = k.fluxB;
      return;
    }
    this.terrain = terrain;
    this.depth = depth;
    const padded = (n + 2) * (n + 2);
    this.surface = new Float32Array(padded);
    this.fluxL = new Float32Array(padded);
    this.fluxR = new Float32Array(padded);
    this.fluxT = new Float32Array(padded);
    this.fluxB = new Float32Array(padded);
  }

  step(dt: number, count = 1): void {
    if (!this.kernel) {
      for (let c = 0; c < count; c++) this.stepOnce(dt);
      return;
    }
    for (let c = 0; c < count; c++) {
      const shortfall = this.kernel.step(dt, (this.rain - this.evaporation) * dt);
      this.evaporationLoss += Math.max(0, this.n * this.n * this.evaporation * dt - shortfall);
      for (const sp of this.springs) this.depth[sp.index] += sp.rate * dt;
    }
  }

  /** Net volume per simulation second entering a cell on the last step.
   * Sides are left, right, above and below. Negative means outflow. */
  inflow(x: number, y: number, side: 0 | 1 | 2 | 3): number {
    const w = this.n + 2;
    const p = (y + 1) * w + x + 1;
    switch (side) {
      case 0: return this.fluxR[p - 1] - this.fluxL[p];
      case 1: return this.fluxL[p + 1] - this.fluxR[p];
      case 2: return this.fluxB[p - w] - this.fluxT[p];
      case 3: return this.fluxT[p + w] - this.fluxB[p];
    }
  }

  private stepOnce(dt: number): void {
    const { n, terrain: b, depth: d, surface: s, fluxL: fl, fluxR: fr, fluxT: ft, fluxB: fb } = this;
    const w = n + 2;
    const k = dt * GRAVITY;

    // 1. Water surface heights. Ghost cells hold the neighbouring ground with no water,
    //    so edge cells always see a drop and drain off the map.
    for (let y = 0; y < n; y++) {
      const row = y * n, prow = (y + 1) * w + 1;
      for (let x = 0; x < n; x++) s[prow + x] = b[row + x] + d[row + x];
      s[prow - 1] = b[row];
      s[prow + n] = b[row + n - 1];
    }
    for (let x = 0; x < n; x++) {
      s[1 + x] = b[x];
      s[(n + 1) * w + 1 + x] = b[(n - 1) * n + x];
    }

    if (this.sealed) {
      for (let j = 1; j <= n; j++) {
        s[j] = s[(n + 1) * w + j] = s[j * w] = s[j * w + n + 1] = Infinity;
      }
    }

    // 2. Outflow through each pipe, scaled so a cell never sends more than it holds.
    //    Ghost cells keep zero flux, so nothing flows back in from beyond the edge.
    for (let y = 0; y < n; y++) {
      const row = y * n, prow = (y + 1) * w + 1;
      for (let x = 0; x < n; x++) {
        const p = prow + x;
        const di = d[row + x];
        if (di <= 0) {
          fl[p] = fr[p] = ft[p] = fb[p] = 0;
          continue;
        }
        const h = s[p];
        const l = Math.max(0, fl[p] * DAMPING + k * (h - s[p - 1]));
        const r = Math.max(0, fr[p] * DAMPING + k * (h - s[p + 1]));
        const t = Math.max(0, ft[p] * DAMPING + k * (h - s[p - w]));
        const bo = Math.max(0, fb[p] * DAMPING + k * (h - s[p + w]));
        const out = ((l + r + t + bo) * dt) / this.cellArea;
        const scale = out > di ? di / out : 1;
        fl[p] = l * scale;
        fr[p] = r * scale;
        ft[p] = t * scale;
        fb[p] = bo * scale;
      }
    }

    // 3. Move water: inflow from neighbours' pipes minus own outflow, plus rain, minus evaporation.
    const gain = (this.rain - this.evaporation) * dt;
    const area = this.cellArea;
    let shortfall = 0;
    for (let y = 0; y < n; y++) {
      const row = y * n, prow = (y + 1) * w + 1;
      for (let x = 0; x < n; x++) {
        const p = prow + x;
        const inflow = fr[p - 1] + fl[p + 1] + fb[p - w] + ft[p + w];
        const v = d[row + x] + (dt * (inflow - fl[p] - fr[p] - ft[p] - fb[p])) / area + gain;
        d[row + x] = v > 0 ? v : 0;
        if (v < 0) shortfall -= v;
      }
    }
    this.evaporationLoss += Math.max(0, n * n * this.evaporation * dt - shortfall) * area;
    for (const sp of this.springs) d[sp.index] += sp.rate * dt;
  }

  snapshotFluxes() {
    return {
      fluxL: this.fluxL.slice(),
      fluxR: this.fluxR.slice(),
      fluxT: this.fluxT.slice(),
      fluxB: this.fluxB.slice(),
    };
  }

  restoreFluxes(flux: { fluxL: Float32Array; fluxR: Float32Array; fluxT: Float32Array; fluxB: Float32Array }) {
    this.fluxL.set(flux.fluxL);
    this.fluxR.set(flux.fluxR);
    this.fluxT.set(flux.fluxT);
    this.fluxB.set(flux.fluxB);
    const { n, terrain: b, depth: d, surface: s } = this;
    const w = n + 2;
    for (let y = 0; y < n; y++) {
      const row = y * n, prow = (y + 1) * w + 1;
      for (let x = 0; x < n; x++) s[prow + x] = b[row + x] + d[row + x];
    }
  }

  volume(): number {
    let v = 0;
    for (let i = 0; i < this.depth.length; i++) v += this.depth[i];
    return v;
  }
}
