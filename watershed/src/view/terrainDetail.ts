// Draw each tile of the surveyed land at the version the camera needs.
// One GPU thread picks a version per tile from the camera and lays the
// chosen ranges end to end. A second pass copies their indices into the
// index buffer the land draws through an indirect draw. Without WebGPU
// the whole land is drawn.
import * as THREE from "three/webgpu";
import { Fn, If, Loop, Return, float, instanceIndex, max, select, storage, uint, vec3 } from "three/tsl";
import { TILE, joinTiles, type Tiles } from "./terrainDetail.build.ts";
import { SHADOW_LAYER, type Allocation } from "./allocate.ts";

/** Largest surface error allowed on screen, in canvas pixels. */
const PIXELS = 1;
const CINEMATIC_PIXELS = 0.45;

export function landDetail(scene: THREE.Scene, mesh: THREE.Mesh, n: number) {
  const allocation = scene.userData.allocation as Allocation | undefined;
  if (!allocation) return;
  const full = mesh.geometry;
  const { position, normal } = full.attributes;
  // Share the rows among the spare cores, leaving one for this page and one for the water.
  const parts = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 2));
  const built: Tiles[] = [], begun = performance.now();
  const channels = Array.from({ length: parts - 1 }, () => new MessageChannel());
  for (let part = 0; part < parts; part++) {
    const worker = new Worker(new URL("./terrainDetail.worker.ts", import.meta.url), { type: "module" });
    worker.onerror = () => worker.terminate();
    worker.onmessage = ({ data }: MessageEvent<Tiles>) => {
      worker.terminate();
      built[part] = data;
      if (built.filter(Boolean).length < parts) return;
      performance.measure("land tiles", { start: begun, detail: { parts } });
      start(joinTiles(built), allocation);
    };
    if (part) {
      const port = channels[part - 1].port2;
      worker.postMessage({ port, part, parts }, [port]);
      continue;
    }
    // One copy, moved rather than cloned, so the workers read the mesh as surveyed while edits continue here.
    const ports = channels.map((c) => c.port1);
    const job = { position: position.array.slice(), normal: normal.array.slice(), indices: (full.index!.array as Uint32Array).slice(), n, part, parts, ports };
    worker.postMessage(job, [job.position.buffer, job.normal.buffer, job.indices.buffer, ...ports]);
  }

  function start(tiles: Tiles, { lossless, view, add, counts, land }: Allocation) {
    const { side, versions, indices, starts, lengths, errors, floor, ceiling } = tiles;
    const count = full.index!.count, tileCount = side * side;
    const pixelLimit = lossless ? CINEMATIC_PIXELS : PIXELS;
    // Start from the whole land so nothing is missing before the first pick.
    const drawn = new THREE.StorageBufferAttribute(new Uint32Array(full.index!.array), 1);
    const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array([count, 1, 0, 0, 0]), 5);
    const geometry = new THREE.BufferGeometry().setIndex(drawn).setIndirect(args);
    for (const [name, attribute] of Object.entries(full.attributes)) geometry.setAttribute(name, attribute);

    const caster = new THREE.Mesh(full, mesh.material);
    caster.name = "Land shadow";
    caster.castShadow = true;
    caster.layers.set(SHADOW_LAYER);
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    mesh.geometry = geometry;
    scene.add(caster);

    const table = (array: Uint32Array | Float32Array) => new THREE.StorageBufferAttribute(array, 1);
    const source = storage(table(indices), "uint", indices.length).toReadOnly();
    // WebGPU allows 8 storage buffers per pass by default, so pairs share one.
    const ranges = new Uint32Array(starts.length * 2);
    starts.forEach((s, k) => ranges.set([s, lengths[k]], k * 2));
    const range = storage(table(ranges), "uint", ranges.length).toReadOnly();
    const error = storage(table(errors), "float", errors.length).toReadOnly();
    const heights = new Float32Array(tileCount * 2);
    heights.set(floor);
    heights.set(ceiling, tileCount);
    const height = storage(table(heights), "float", heights.length).toReadOnly();
    const offset = storage(table(new Uint32Array(tileCount)), "uint", tileCount);
    const first = storage(table(new Uint32Array(tileCount)), "uint", tileCount);
    const target = storage(drawn, "uint", count);
    // The version each tile drew this frame, versions when hidden, for the allocation view.
    const shown = new THREE.StorageBufferAttribute(new Uint32Array(tileCount).fill(versions), 1);
    const version = storage(shown, "uint", tileCount);
    const total = storage(args, "uint", 5);
    const half = (n - 1) / 2;

    const pick = Fn(() => {
      const sum = uint(0).toVar();
      Loop(tileCount, ({ i }) => {
        const t = uint(i);
        const x = float(t.mod(side).mul(TILE)).sub(half), z = float(t.div(side).mul(TILE)).sub(half);
        const lo = vec3(x, height.element(t), z), hi = vec3(x.add(TILE), height.element(t.add(tileCount)), z.add(TILE));
        // A box is outside when its corner farthest along a plane's normal is behind it.
        let inside: THREE.Node<"bool"> | undefined;
        for (let k = 0; k < 6; k++) {
          const plane = view.plane(k);
          const pick = (a: "x" | "y" | "z") => select(plane[a].greaterThanEqual(0), hi[a], lo[a]);
          const corner = vec3(pick("x"), pick("y"), pick("z"));
          const test = plane.xyz.dot(corner).add(plane.w).greaterThanEqual(0);
          inside = inside ? inside.and(test) : test;
        }
        const nearest = max(lo.sub(view.eye), max(view.eye.sub(hi), vec3(0))).length();
        const allowed = float(pixelLimit).mul(max(nearest, float(1))).div(view.pixels);
        const v = uint(0).toVar();
        // Errors never fall as versions coarsen, so the last within the allowance is the coarsest.
        for (let k = 1; k < versions; k++)
          If(view.full.equal(uint(0)).and(error.element(t.mul(versions).add(k)).lessThanEqual(allowed)), () => {
            v.assign(k);
          });
        const k = t.mul(versions).add(v);
        offset.element(t).assign(sum);
        first.element(t).assign(range.element(k.mul(2)));
        version.element(t).assign(uint(versions));
        If(view.full.equal(uint(1)).or(inside!), () => {
          sum.addAssign(range.element(k.mul(2).add(1)));
          version.element(t).assign(v);
        });
      });
      total.element(0).assign(sum);
    })().compute(1);

    // Copy one triangle (3 indices) per thread: 3x fewer threads and binary searches.
    const steps = Math.ceil(Math.log2(tileCount)) + 1;
    const copy = Fn(() => {
      const base = instanceIndex.mul(3).toVar();
      If(base.greaterThanEqual(total.element(0)), () => {
        Return();
      });
      const lo = uint(0).toVar(), hi = uint(tileCount - 1).toVar();
      Loop(steps, () => {
        // offset[0] is 0, so a range above base never starts at the first tile.
        const mid = lo.add(hi).add(1).div(2);
        If(offset.element(mid).lessThanEqual(base), () => {
          lo.assign(mid);
        }).Else(() => {
          hi.assign(mid.sub(1));
        });
      });
      const src = first.element(lo).add(base.sub(offset.element(lo))).toVar();
      target.element(base).assign(source.element(src));
      target.element(base.add(1)).assign(source.element(src.add(1)));
      target.element(base.add(2)).assign(source.element(src.add(2)));
    })().compute(count / 3);
    add(pick, copy);
    counts.push({ name: "Land", args, slot: 0, per: 1 / 3, most: count / 3 });
    const measured = performance.getEntriesByName("land tiles").at(-1) as PerformanceMeasure | undefined;
    Object.assign(land, { side, versions, lengths, shown, ms: measured?.duration ?? 0, workers: parts });
  }
}
