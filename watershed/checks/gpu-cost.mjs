// GPU time and triangles at fixed camera poses, best of three rounds.
// node checks/gpu-cost.mjs http://127.0.0.1:<port>/ [out-dir] [--hide] [--landscape=basin] [--seed=42] [--cpu]
// out-dir receives cost.json and one PNG per pose for picture comparison.
// --hide also times each large object hidden, to attribute cost.
// --compare times everything drawn against what the GPU allocates, turn about,
// and reports how far the two pictures differ beyond the scene's own motion.
// --against=<dir> also compares each whole picture with an earlier run's, to
// catch a change that alters both modes alike.
// GPU time comes from timestamp queries, so it is not capped by vsync.
// It still varies with other GPU work: run on a quiet machine.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHROME, GPU_ARGS } from "../metrics/chrome.ts";

const args = process.argv.slice(2);
const flag = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const [address, out] = args.filter((a) => !a.startsWith("--"));
const hide = args.includes("--hide"), compare = args.includes("--compare");
const url = new URL(address);
url.search = `?seed=${flag("seed", "42")}&landscape=${flag("landscape", "alpine")}&gpu-time${args.includes("--cpu") ? "&cpu" : ""}`;
if (out) mkdirSync(out, { recursive: true });

// Distances and angles around the landing target, in world units and radians.
const poses = {
  landing: null,
  overview: { distance: 330, polar: 0.85 },
  low: { distance: 90, polar: 1.3 },
  close: { distance: 32, polar: 0.95 },
};

const browser = await chromium.launch({ executablePath: CHROME, args: [...GPU_ARGS, "--enable-unsafe-webgpu"] });
// Reduced motion stops the clouds, wind and ripples, so pictures can be compared.
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: compare ? "reduce" : "no-preference" });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(url.href);
await page.waitForFunction(() => window.watershed?.stage && document.documentElement.dataset.landed === "true", null, { timeout: 120000 });
await page.waitForTimeout(3000);
const backend = await page.evaluate(() => watershed.renderer);
// WebGL2 has no timestamp queries. --cpu still reports triangles and pictures.
if (await page.evaluate(() => !watershed.gpuMs) && !args.includes("--cpu")) throw new Error("No GPU timestamps. WebGPU with timestamp-query is required.");

const landing = await page.evaluate(() => {
  const { camera, controls } = watershed.stage;
  return { target: controls.target.toArray(), eye: camera.position.toArray() };
});

async function pose(p) {
  await page.evaluate(([p, landing]) => {
    const { camera, controls } = watershed.stage;
    controls.target.fromArray(landing.target);
    camera.position.fromArray(landing.eye);
    if (p) {
      const offset = camera.position.clone().sub(controls.target);
      const azimuth = Math.atan2(offset.x, offset.z);
      camera.position.set(
        controls.target.x + p.distance * Math.sin(p.polar) * Math.sin(azimuth),
        controls.target.y + p.distance * Math.cos(p.polar),
        controls.target.z + p.distance * Math.sin(p.polar) * Math.cos(azimuth),
      );
    }
    controls.update();
  }, [p, landing]);
  await page.waitForTimeout(1500);
}

// Median GPU time over a window of frames, with the frame's triangles and draws.
async function sample(ms = 2000) {
  return page.evaluate(async (ms) => {
    const { renderer } = watershed.stage;
    const gpu = [], tris = [], calls = [];
    const end = performance.now() + ms;
    await new Promise((done) => {
      (function frame() {
        gpu.push(watershed.gpuMs);
        tris.push(renderer.info.render.triangles);
        calls.push(renderer.info.render.drawCalls);
        if (performance.now() < end) requestAnimationFrame(frame);
        else done();
      })();
    });
    const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
    return { gpu: median(gpu), triangles: median(tris), draws: median(calls), frames: gpu.length };
  }, ms);
}

// Top-level objects worth attributing, by triangles drawn at the landing pose.
const objects = hide
  ? await page.evaluate(() => {
      const { scene } = watershed.stage;
      return scene.children
        .map((o, i) => {
          let tris = 0;
          o.traverse((m) => {
            const g = m.geometry;
            if (!g || !m.isMesh) return;
            const n = g.index ? g.index.count : g.attributes.position?.count ?? 0;
            tris += (n / 3) * (m.isInstancedMesh ? m.count : 1);
          });
          return { i, name: o.name || o.type, tris: Math.round(tris), visible: o.visible };
        })
        .filter((o) => o.visible && o.tris > 20000);
    })
  : [];

// Mean and worst channel difference of two screenshots, and the share of pixels over 8 levels apart.
const difference = (a, b) =>
  page.evaluate(async ([a, b]) => {
    const pixels = async (data) => {
      const image = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height), c = canvas.getContext("2d");
      c.drawImage(image, 0, 0);
      return c.getImageData(0, 0, image.width, image.height).data;
    };
    const p = await pixels(a), q = await pixels(b);
    let sum = 0, worst = 0, over = 0;
    for (let i = 0; i < p.length; i += 4) {
      const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
      sum += d;
      worst = Math.max(worst, d);
      if (d > 8) over++;
    }
    return { mean: sum / (p.length / 4), worst, over: (over / (p.length / 4)) * 100 };
  }, [a.toString("base64"), b.toString("base64")]);
const whole = (on) => page.evaluate((on) => (watershed.stage.scene.userData.fullDetail = on), on);

const result = { url: url.href, backend, canvas: await page.evaluate(() => [view.width, view.height]), poses: {} };
for (const name of Object.keys(poses)) {
  await pose(poses[name]);
  const rounds = [];
  for (let r = 0; r < 3; r++) rounds.push(await sample());
  const best = rounds.reduce((a, b) => (b.gpu < a.gpu ? b : a));
  const entry = { ...best, rounds: rounds.map((r) => +r.gpu.toFixed(3)), hidden: {} };
  for (const o of objects) {
    await page.evaluate((i) => (watershed.stage.scene.children[i].visible = false), o.i);
    await page.waitForTimeout(300);
    const without = [];
    for (let r = 0; r < 3; r++) without.push((await sample(1200)).gpu);
    await page.evaluate((i) => (watershed.stage.scene.children[i].visible = true), o.i);
    entry.hidden[`${o.name} #${o.i} (${o.tris} tris)`] = +(best.gpu - Math.min(...without)).toFixed(3);
  }
  if (compare) {
    const full = [], tiled = [];
    for (let r = 0; r < 3; r++) {
      await whole(true);
      await page.waitForTimeout(300);
      full.push(await sample(1500));
      await whole(false);
      await page.waitForTimeout(300);
      tiled.push(await sample(1500));
    }
    const least = (a) => a.reduce((x, y) => (y.gpu < x.gpu ? y : x));
    await whole(true);
    await page.waitForTimeout(400);
    const a = await page.screenshot(out ? { path: join(out, `${name}-whole.png`) } : {});
    await page.waitForTimeout(400);
    const b = await page.screenshot();
    await whole(false);
    await page.waitForTimeout(400);
    const c = await page.screenshot(out ? { path: join(out, `${name}-tiles.png`) } : {});
    entry.compare = { whole: least(full), tiles: least(tiled), motion: await difference(a, b), change: await difference(b, c) };
    const earlier = flag("against") && join(flag("against"), `${name}-whole.png`);
    if (earlier && existsSync(earlier)) {
      entry.compare.earlier = await difference(readFileSync(earlier), a);
      console.log(`   whole picture against ${earlier}: ${entry.compare.earlier.mean.toFixed(3)} mean, ${entry.compare.earlier.over.toFixed(2)}% over 8`);
    }
    const { whole: w, tiles: t, motion, change } = entry.compare;
    console.log(
      `   everything ${w.gpu.toFixed(2)} ms | allocated ${t.gpu.toFixed(2)} ms` +
        ` | picture: scene motion alone ${motion.mean.toFixed(3)} mean, ${motion.over.toFixed(2)}% over 8; whole to tiles ${change.mean.toFixed(3)} mean, ${change.over.toFixed(2)}% over 8`,
    );
  }
  await page.waitForTimeout(300);
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
  result.poses[name] = entry;
  console.log(
    `${name.padEnd(9)} gpu ${best.gpu.toFixed(2)} ms (rounds ${entry.rounds.join(", ")})  triangles ${best.triangles}  draws ${best.draws}`,
  );
  for (const [k, v] of Object.entries(entry.hidden)) console.log(`   saves ${v.toFixed(2).padStart(6)} ms when hidden: ${k}`);
}
if (errors.length) console.log("page errors:", errors);
if (out) writeFileSync(join(out, "cost.json"), JSON.stringify(result, null, 1));
await browser.close();
