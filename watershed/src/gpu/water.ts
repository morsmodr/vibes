// The virtual-pipes water model as WebGPU compute passes (three.js TSL), mirroring src/sim.ts
// step for step so the two can be compared. Buffers stay on the GPU; the renderer can read
// them directly, and the CPU reads back only when asked.

import * as THREE from "three/webgpu";
import { float, Fn, If, instancedArray, instanceIndex, int, max, select, uniform, vec4 } from "three/tsl";

const GRAVITY = 9.81;
const DAMPING = 0.995;
const MAX_SPRINGS = 4;

export class WaterSimGPU {
  readonly n: number;
  readonly terrain;
  readonly depth;
  private readonly flux; // vec4 per cell: left, right, top (row - 1), bottom (row + 1)
  readonly rain = uniform(0);
  readonly evaporation = uniform(0.0004);
  private readonly dt = uniform(0.05);
  private readonly springCells = Array.from({ length: MAX_SPRINGS }, () => uniform(-1, "int"));
  private readonly springRates = Array.from({ length: MAX_SPRINGS }, () => uniform(0));
  private readonly fluxPass;
  private readonly depthPass;

  constructor(n: number, terrain: Float32Array, depth: Float32Array) {
    this.n = n;
    this.terrain = instancedArray(terrain.slice(), "float");
    this.depth = instancedArray(depth.slice(), "float");
    this.flux = instancedArray(n * n, "vec4");
    const N = int(n);
    const b = this.terrain, d = this.depth, f = this.flux, dt = this.dt;

    // 1. Outflow through each pipe from the difference in water surface height. A neighbour
    //    beyond the edge is that edge cell's own ground with no water, so edges drain.
    this.fluxPass = Fn(() => {
      const i = int(instanceIndex);
      const x = i.mod(N), y = i.div(N);
      const di = d.element(i);
      const out = f.element(i);
      If(di.lessThanEqual(0), () => {
        out.assign(vec4(0));
      }).Else(() => {
        const h = b.element(i).add(di);
        const surface = (j: any) => b.element(j).add(d.element(j));
        const hl = select(x.equal(0), b.element(i), surface(i.sub(1)));
        const hr = select(x.equal(N.sub(1)), b.element(i), surface(i.add(1)));
        const ht = select(y.equal(0), b.element(i), surface(i.sub(N)));
        const hb = select(y.equal(N.sub(1)), b.element(i), surface(i.add(N)));
        const k = dt.mul(GRAVITY);
        const old = out.toVar();
        const l = max(0, old.x.mul(DAMPING).add(k.mul(h.sub(hl)))).toVar();
        const r = max(0, old.y.mul(DAMPING).add(k.mul(h.sub(hr)))).toVar();
        const t = max(0, old.z.mul(DAMPING).add(k.mul(h.sub(ht)))).toVar();
        const bo = max(0, old.w.mul(DAMPING).add(k.mul(h.sub(hb)))).toVar();
        const total = l.add(r).add(t).add(bo).mul(dt);
        const scale = select(total.greaterThan(di), di.div(total), float(1));
        out.assign(vec4(l, r, t, bo).mul(scale));
      });
    })().compute(n * n);

    // 2. Move water: inflow from neighbours' pipes minus own outflow, plus rain and springs,
    //    minus evaporation. Nothing flows in from beyond the edge.
    this.depthPass = Fn(() => {
      const i = int(instanceIndex);
      const x = i.mod(N), y = i.div(N);
      const own = f.element(i);
      const fromLeft = select(x.equal(0), float(0), f.element(i.sub(1)).y);
      const fromRight = select(x.equal(N.sub(1)), float(0), f.element(i.add(1)).x);
      const fromTop = select(y.equal(0), float(0), f.element(i.sub(N)).w);
      const fromBottom = select(y.equal(N.sub(1)), float(0), f.element(i.add(N)).z);
      const inflow = fromLeft.add(fromRight).add(fromTop).add(fromBottom);
      const outflow = own.x.add(own.y).add(own.z).add(own.w);
      const v = d.element(i).add(dt.mul(inflow.sub(outflow))).add(this.rain.sub(this.evaporation).mul(dt)).toVar();
      v.assign(max(v, 0));
      for (let s = 0; s < MAX_SPRINGS; s++) v.addAssign(select(i.equal(this.springCells[s]), this.springRates[s].mul(dt), float(0)));
      d.element(i).assign(v);
    })().compute(n * n);
  }

  setSprings(springs: { index: number; rate: number }[]) {
    for (let s = 0; s < MAX_SPRINGS; s++) {
      this.springCells[s].value = springs[s]?.index ?? -1;
      this.springRates[s].value = springs[s]?.rate ?? 0;
    }
  }

  /** The compute passes for count steps, to hand to renderer.compute in one call. */
  steps(count: number, dt = 0.05) {
    this.dt.value = dt;
    const passes: THREE.ComputeNode[] = [];
    for (let s = 0; s < count; s++) passes.push(this.fluxPass as unknown as THREE.ComputeNode, this.depthPass as unknown as THREE.ComputeNode);
    return passes;
  }

  /** Copies water depth back to the CPU: all of it, or rows y0..y0+rows. */
  async readDepth(renderer: THREE.WebGPURenderer, y0 = 0, rows = this.n): Promise<Float32Array> {
    const attr = (this.depth as any).value as THREE.StorageInstancedBufferAttribute;
    const buf = await renderer.getArrayBufferAsync(attr, null, y0 * this.n * 4, rows * this.n * 4);
    return new Float32Array(buf as ArrayBuffer);
  }
}
