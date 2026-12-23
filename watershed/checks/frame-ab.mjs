// GPU and script time per frame of two source trees, on a machine that is not quiet.
// node checks/frame-ab.mjs --a DIR --b DIR [--seeds 42,7668520166] [--rounds 12] [--quality performance] [--port 5210]
// Both pages stay open and draw short batches turn about, so other work on the
// machine reaches both. `paired` is the median of each round's B / A. Pass the
// same tree twice to see the noise. Passes overlap on Apple GPUs, so summed
// timestamps are only comparable there within one camera.
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i < 0 ? fallback : args[i + 1];
};
if (!option("a") || !option("b")) throw new Error("Pass --a DIR and --b DIR");
const roots = { A: resolve(option("a")), B: resolve(option("b")) };
const seeds = option("seeds", "42,7668520166").split(","), rounds = Number(option("rounds", 12)), frames = 30;
// Target x, z, azimuth, polar angle, distance, as in survey-views.mjs. The last turns.
const cameras = {
  landing: null, south: [0, 20, 0, 55, 330], corner: [70, 70, 45, 62, 230], orbit: [0, 20, 0, 60, 250],
  close: [20, 60, 30, 60, 80], turning: [0, 20, 0, 60, 250, 4],
};
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.floor(list.length * share)];

// Runs in the page. Takes over the frame callback that the game gave to three.
function install() {
  const { renderer, camera, controls } = window.surveyScene, { device, timestampQueryPool: pools } = renderer.backend;
  const { nodeFrame } = renderer._nodes, game = renderer.getAnimationLoop();
  renderer.setAnimationLoop(null);
  const home = [camera.position.clone(), controls.target.clone()];
  const place = (c, turn = 0) => {
    if (c) {
      const [x, z, a, p, d] = c, t = Math.PI / 180, flat = d * Math.sin(p * t);
      controls.maxDistance = 600;
      controls.target.set(x, 6, z);
      camera.position.set(x + flat * Math.sin((a + turn) * t), 6 + d * Math.cos(p * t), z + flat * Math.cos((a + turn) * t));
    } else {
      camera.position.copy(home[0]);
      controls.target.copy(home[1]);
    }
    controls.update();
  };
  const draw = () => {
    renderer.info.reset();
    nodeFrame.update();
    renderer.info.frame = nodeFrame.frameId;
    game(performance.now());
  };
  const passes = async () => {
    const found = new Map();
    for (const type of ["render", "compute"]) {
      const pool = pools[type], all = new Map();
      if (!pool) continue;
      do {
        await pool.resolveQueriesAsync();
        for (const [id, ms] of pool.timestamps) all.set(id, ms);
      } while (pool.currentQueryIndex || pool.pendingResolve);
      for (const [id, ms] of all) {
        const frame = Number(id.match(/:f(\d+)$/)[1]);
        found.set(frame, (found.get(frame) ?? 0) + ms);
      }
    }
    return found;
  };
  const low = (list, share) => list.sort((a, b) => a - b)[Math.floor(list.length * share)];
  window.batch = async (c, n) => {
    place(c);
    draw(); draw();
    await device.queue.onSubmittedWorkDone();
    await passes();
    const first = nodeFrame.frameId, js = [];
    for (let i = 0; i < n; i++) {
      if (c?.[5]) place(c, i * c[5]);
      const start = performance.now();
      draw();
      js.push(performance.now() - start);
    }
    await device.queue.onSubmittedWorkDone();
    return { gpu: low([...await passes()].filter(([f]) => f > first).map(([, ms]) => ms), 0.2), js: low(js, 0.5) };
  };
}

const servers = {}, browser = await chromium.launch({
  channel: "chrome", headless: true, args: ["--enable-gpu", "--enable-unsafe-webgpu", "--enable-webgpu-developer-features"],
});
try {
  let port = Number(option("port", 5210));
  for (const [side, root] of Object.entries(roots)) {
    servers[side] = await createServer({
      root, cacheDir: join(tmpdir(), "frame-ab-" + side), configFile: false, logLevel: "error",
      server: { host: "127.0.0.1", port: port++, strictPort: true, hmr: false, watch: null },
      plugins: [{ name: "frame-ab", enforce: "pre", transform: (code, id) =>
        id.endsWith("/src/main.ts") ? code + "\nwindow.surveyScene={scene,camera,controls,renderer};" : undefined }],
    });
    await servers[side].listen();
  }
  for (const seed of seeds) {
    const pages = {};
    for (const side of ["A", "B"]) {
      const page = (pages[side] = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 }));
      page.on("pageerror", (e) => console.log(side, e.message));
      await page.goto(`${servers[side].resolvedUrls.local[0]}?landscape=${Number(seed) >= 2 ** 32 ? "basin" : "alpine"}&seed=${seed}&quality=${option("quality", "performance")}&gpu-time`);
      await page.waitForFunction(() => window.watershed?.game && window.surveyScene && document.documentElement.dataset.landed === "true", null, { timeout: 240000 });
      // Unpublished seeds open as another valley.
      const opened = await page.evaluate(() => window.watershed.seed);
      if (opened !== Number(seed)) throw new Error(`Seed ${seed} opened as ${opened}`);
      await page.waitForTimeout(2500);
      await page.evaluate(install);
    }
    for (const [name, camera] of Object.entries(cameras)) {
      const got = { A: [], B: [] }, run = (side) => pages[side].evaluate(([c, n]) => window.batch(c, n), [camera, frames]);
      for (let i = 0; i < 4; i++) { await run("A"); await run("B"); }
      for (let r = 0; r < rounds; r++) for (const side of r % 2 ? ["B", "A"] : ["A", "B"]) got[side].push(await run(side));
      const line = (what) => {
        const [a, b] = ["A", "B"].map((side) => got[side].map((g) => g[what]));
        return `${what} ${at(a, 0.25).toFixed(3)} -> ${at(b, 0.25).toFixed(3)} ms, paired ${(100 * (at(b.map((v, i) => v / a[i]), 0.5) - 1)).toFixed(1)}%`;
      };
      console.log(seed, name.padEnd(8), line("gpu"), " ", line("js"));
    }
    for (const page of Object.values(pages)) await page.close();
  }
} finally {
  await browser.close();
  await Promise.all(Object.values(servers).map((s) => s.close()));
}
process.exit(0);
