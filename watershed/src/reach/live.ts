import { DataTexture, FloatType, RedFormat } from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import { STEPS_PER_SECOND, DT } from "../game.ts";
import { basin, key, requested } from "../view/place.ts";
import { createLand, floatTexture } from "../view/land.ts";
import { buildRangesGeometryGen } from "../view/ranges.build.ts";
import { createStage } from "../view/stage.ts";
import { waterFrame } from "../view/current.ts";
import { createWater, currentTexture } from "../view/water.ts";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") ?? "raised";
const status = document.querySelector("#state")!;
const worker = new Worker(new URL("./step.worker.ts", import.meta.url), { type: "module" });
const start = performance.now();
const first = new Promise<MessageEvent>((resolve) => (worker.onmessage = resolve));
worker.postMessage({ seed: key, mode, until: 0 });
const gpu = !params.has("cpu") && !!(await navigator.gpu?.requestAdapter());
const { renderer, scene, controls, camera, setRain, render } = await createStage(
  document.querySelector("canvas")!,
  gpu,
);
// The fallback can trade shaded pixels for frame time without coarsening the solve.
const scale = params.get("scale") === "0.8" ? 0.8 : 1;
if (scale !== 1) renderer.setPixelRatio(renderer.getPixelRatio() * scale);
const { data: init } = await first;
const n: number = init.n,
  heights: Float32Array = init.terrain;
scene.userData.buildRangesSync = buildRangesGeometryGen;
const land = createLand(scene, n, 1, heights);
const samples = new Float32Array(n * n);
const depth = floatTexture(n, samples),
  current = currentTexture(n);
const opticalBed = new Float32Array(n * n);
const reference = new DataTexture(opticalBed, n, n, RedFormat, FloatType);
const river = createWater(n, 1, reference, (x, y) => textureLoad(depth, ivec2(x, y)).r, current.map);
// Clip the decorative apron at the model boundary. Keep the original
// vertex IDs since the shader uses them to address its physical samples.
const stride = Math.sqrt(river.geometry.attributes.position.count);
const border = (stride - n) / 2;
river.geometry.setIndex(
  Array.from(river.geometry.index!.array).filter((_, i) => {
    const k = Math.floor(i / 6),
      x = k % (stride - 1),
      y = Math.floor(k / (stride - 1));
    return x >= border && x < border + n - 1 && y >= border && y < border + n - 1;
  }),
);
scene.add(river);
let buffer: ArrayBuffer | undefined,
  done = 0,
  epoch = 0,
  last = 0;
const frames: number[][] = [],
  jobs: number[][] = [];
function update(data: typeof init) {
  const frame = waterFrame(n * n, data.buffer);
  samples.set(frame.depth);
  opticalBed.set(new Float32Array(data.buffer, n * n * 6, n * n));
  reference.needsUpdate = true;
  current.data.set(frame.current);
  depth.needsUpdate = current.map.needsUpdate = true;
  if (data.terrain && data.step) {
    heights.set(data.terrain);
    land.patch({ x0: data.x - 5, y0: data.y - 5, w: 11, h: 11 });
  }
  done = data.step;
  buffer = data.buffer;
  if (done) jobs.push([data.count, data.solve, data.pack, done]);
  if (done === 2680) results.balance = data.balance;
  else if (epoch && targetStep(performance.now()) - done >= 4) schedule(performance.now());
}
const results = {
  gpu,
  mode,
  pixels: [renderer.domElement.width, renderer.domElement.height],
  init: init.setup,
  ready: 0,
  frames,
  jobs,
  balance: undefined,
};
update(init);
worker.onmessage = ({ data }) => update(data);
const nav = document.querySelector("nav")!;
for (const [k, title] of [
  ["legacy", "Original"],
  ["open", "Open sill"],
  ["raised", "Raise & reopen"],
]) {
  const a = document.createElement("a");
  const query = new URLSearchParams(params);
  query.set("mode", k);
  a.href = "?" + query.toString();
  a.textContent = title;
  a.setAttribute("aria-current", String(k === mode));
  nav.append(a);
}
const reset = document.createElement("button");
reset.textContent = "Replay";
reset.onclick = () => location.reload();
nav.append(reset);
function targetStep(now: number) {
  return Math.min(2680, Math.max(0, Math.floor(((now - epoch) * STEPS_PER_SECOND) / 1000)));
}
function schedule(now: number) {
  const target = targetStep(now);
  if (buffer && target > done) {
    worker.postMessage({ until: Math.min(target, done + 12), buffer }, [buffer]);
    buffer = undefined;
  }
}
const state = () =>
  done < 400
    ? "Flow"
    : done < 880
      ? "Storm"
      : done < 1520
        ? "Recession"
        : done < 2120
          ? "Release"
          : done < 2360
            ? "Fill"
            : "Breach";

let submitted = false;
renderer.setAnimationLoop(() => {
  controls.update();
  const now = performance.now();
  if (!epoch) {
    if (submitted) return;
    if (!render()) return;
    // Use the actual simulation bed at all vertices, including split edges.
    const landMesh = scene.children.find(
      (m) => "geometry" in m && (m as typeof river).geometry.hasAttribute("shoulder"),
    ) as typeof river;
    const { position, uv } = landMesh.geometry.attributes;
    function align() {
      for (let i = 0; i < position.count; i++) {
        const x = Math.round(uv.getX(i) * (n - 1) * 2) / 2,
          z = Math.round((1 - uv.getY(i)) * (n - 1) * 2) / 2;
        const j = Math.min(n - 2, Math.floor(x)),
          k = Math.min(n - 2, Math.floor(z)),
          a = x - j,
          b = z - k,
          q = j + k * n;
        const y =
          a + b <= 1
            ? heights[q] * (1 - a - b) + heights[q + 1] * a + heights[q + n] * b
            : heights[q + n + 1] * (a + b - 1) + heights[q + n] * (1 - a) + heights[q + 1] * (1 - b);
        position.setXYZ(i, x - (n - 1) / 2, y, z - (n - 1) / 2);
      }
      position.needsUpdate = true;
    }
    align();
    scene.userData.invalidateShadows?.();
    const message = worker.onmessage!;
    worker.onmessage = (e) => {
      message.call(worker, e);
      if (e.data.terrain) align();
    };
    render();
    // Complete the first scene before timing or advancing water. Report
    // this cost in startup, including shader compilation on a cold load.
    submitted = true;
    const begin = () => {
      epoch = last = performance.now();
      results.ready = epoch - start;
    };
    const context = renderer.getContext() as GPUCanvasContext | WebGL2RenderingContext;
    if ("getConfiguration" in context) {
      const device = context.getConfiguration()?.device;
      if (device) void device.queue.onSubmittedWorkDone().then(begin, begin);
      else begin();
    } else begin();
    return;
  }
  frames.push([now - last, targetStep(now) - done, done, now - epoch]);
  last = now;
  schedule(now);
  setRain(done >= 400 && done < 880 ? 1 : 0, 0.0167);
  status.textContent =
    (basin ? "Basin" : "Alpine") +
    " " +
    requested +
    "   /   " +
    state() +
    "   ·   " +
    (done * DT).toFixed(1) +
    " s";
  render();
  if (done === 2680) {
    Object.assign(window, { results });
    document.documentElement.dataset.done = "true";
    renderer.setAnimationLoop(null);
    worker.terminate();
    controls.addEventListener("change", () => renderer.render(scene, camera));
  }
});
