// The virtual-pipes water model as WebGPU compute passes (three.js TSL), mirroring src/sim.ts
// step for step. Water lives in GPU buffers that the renderer reads directly. The CPU keeps the
// authoritative terrain (edits are uploaded row ranges) and a copy of the depth that sync()
// refreshes, which is what the game rules read.

import * as THREE from "three/webgpu";
import { float, Fn, If, instancedArray, instanceIndex, int, max, select, uniform, vec4 } from "three/tsl";
import type { Rect } from "../terrain.ts";
import type { Spring } from "../sim.ts";
import type { Water } from "../game.ts";

const GRAVITY = 9.81;
const DAMPING = 0.995;
const MAX_SPRINGS = 4;

export class GpuWater implements Water {
  readonly n: number;
  readonly terrain: Float32Array; // authoritative, on the CPU
  readonly depth: Float32Array; // copy, refreshed by sync()
  readonly terrainBuffer;
  readonly depthBuffer;
  private readonly flux; // vec4 per cell: left, right, top (row - 1), bottom (row + 1)
  private readonly rainU = uniform(0);
  private readonly evaporationU = uniform(0.0004);
  private readonly dtU = uniform(0.05);
  private readonly springCells = Array.from({ length: MAX_SPRINGS }, () => uniform(-1, "int"));
  private readonly springRates = Array.from({ length: MAX_SPRINGS }, () => uniform(0));
  private readonly fluxPass;
  private readonly depthPass;
  private springList: Spring[] = [];

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    n: number,
    terrain: Float32Array,
    depth: Float32Array,
  ) {
    this.n = n;
    this.terrain = terrain;
    this.depth = depth.slice();
    this.terrainBuffer = instancedArray(terrain.slice(), "float");
    this.depthBuffer = instancedArray(depth.slice(), "float");
    this.flux = instancedArray(n * n, "vec4");
    const N = int(n);
    const area = float((256 / n) ** 2); // see src/sim.ts: cells are 256/n world units wide
    const b = this.terrainBuffer, d = this.depthBuffer, f = this.flux, dt = this.dtU;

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
        const total = l.add(r).add(t).add(bo).mul(dt).div(area);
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
      const v = d.element(i).add(dt.mul(inflow.sub(outflow)).div(area)).add(this.rainU.sub(this.evaporationU).mul(dt)).toVar();
      v.assign(max(v, 0));
      for (let s = 0; s < MAX_SPRINGS; s++) v.addAssign(select(i.equal(this.springCells[s]), this.springRates[s].mul(dt), float(0)));
      d.element(i).assign(v);
    })().compute(n * n);
  }

  get rain() { return this.rainU.value; }
  set rain(v: number) { this.rainU.value = v; }
  get evaporation() { return this.evaporationU.value; }
  set evaporation(v: number) { this.evaporationU.value = v; }
  get springs() { return this.springList; }
  set springs(list: Spring[]) {
    this.springList = list;
    for (let s = 0; s < MAX_SPRINGS; s++) {
      this.springCells[s].value = list[s]?.index ?? -1;
      this.springRates[s].value = list[s]?.rate ?? 0;
    }
  }

  step(dt: number, count: number): void {
    this.renderer.compute(this.passes(count, dt));
  }

  /** The compute passes for count steps, to hand to renderer.compute in one call. */
  passes(count: number, dt: number): THREE.ComputeNode[] {
    this.dtU.value = dt;
    const passes: THREE.ComputeNode[] = [];
    for (let s = 0; s < count; s++) passes.push(this.fluxPass as unknown as THREE.ComputeNode, this.depthPass as unknown as THREE.ComputeNode);
    return passes;
  }

  terrainChanged(rect: Rect): void {
    const attr = (this.terrainBuffer as any).value as THREE.StorageInstancedBufferAttribute;
    const array = attr.array as Float32Array;
    const start = rect.y0 * this.n, count = rect.h * this.n;
    array.set(this.terrain.subarray(start, start + count), start);
    attr.addUpdateRange(start, count);
    attr.needsUpdate = true;
  }

  /** Copies the GPU's water depth into this.depth: all of it, or rows y0..y0+rows. */
  async sync(y0 = 0, rows = this.n): Promise<void> {
    const attr = (this.depthBuffer as any).value as THREE.StorageInstancedBufferAttribute;
    const buf = await this.renderer.getArrayBufferAsync(attr, null, y0 * this.n * 4, rows * this.n * 4);
    this.depth.set(new Float32Array(buf as ArrayBuffer), y0 * this.n);
  }

  volume(): number {
    let v = 0;
    for (let i = 0; i < this.depth.length; i++) v += this.depth[i];
    return v * (256 / this.n) ** 2;
  }
}
