// Stills of many valleys from the same cameras, for before and after comparisons.
// node checks/survey-views.mjs OUT [--root DIR] [--seeds 42,b7668520166] [--poses landing,top]
//   [--sizes 1280x800,390x844] [--quality performance] [--query cpu] [--levels FILE]
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const args = process.argv.slice(2), out = resolve(args.shift());
const option = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i < 0 ? fallback : args[i + 1];
};
const root = resolve(option("root", "."));
const seeds = option("seeds", "42,7668520166").split(",");
const sizes = option("sizes", "1280x800").split(",").map((s) => s.split("x").map(Number));
const quality = option("quality", "performance"), query = option("query", "gpu-time");
const extra = option("levels", "") && JSON.parse(await readFile(option("levels", ""), "utf8"));
// ?gpu-time holds the drawing size, so stills from two builds line up.
// Add your own with --pose name=x,z,azimuth,polar,distance (repeatable).
// target x, z, then azimuth and polar angle in degrees, then distance.
export const POSES = {
  landing: null,
  top: [0, 0, 0, 8, 420],
  south: [0, 20, 0, 55, 330],
  north: [0, -10, 180, 55, 330],
  east: [20, 0, 90, 58, 330],
  west: [-20, 0, -90, 58, 330],
  corner: [70, 70, 45, 62, 230],
  mouth: [0, 118, 20, 60, 120],
  back: [0, -110, 200, 62, 150],
  low: [0, 40, 30, 74, 90],
};
const custom = args.flatMap((a, i) => (args[i - 1] === "--pose" ? [a.split("=")] : []));
for (const [name, value] of custom) POSES[name] = value.split(",").map(Number);
const poses = custom.length && !args.includes("--poses") ? custom.map((c) => c[0]) : option("poses", Object.keys(POSES).join(",")).split(",");
await mkdir(out, { recursive: true });
const server = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  cacheDir: join(out, ".cache"),
  server: { host: "127.0.0.1", port: Number(option("port", 5192)), hmr: false, watch: null },
  plugins: [{
    name: "survey-views",
    enforce: "pre",
    transform(code, id) {
      if (id.endsWith("/src/main.ts"))
        return code + `
window.surveyPose=(x,z,a,p,d)=>{const t=Math.PI/180;controls.maxDistance=600;controls.target.set(x,6,z);
camera.position.set(x+d*Math.sin(p*t)*Math.sin(a*t),6+d*Math.cos(p*t),z+d*Math.sin(p*t)*Math.cos(a*t));controls.update();};
window.surveyScene={scene,camera,controls,renderer};`;
      if (extra && id.endsWith("/levels.json")) {
        const pool = JSON.parse(code);
        pool.levels.push(...extra.filter((l) => !pool.levels.some((p) => p.seed === l.seed)));
        return JSON.stringify(pool);
      }
    },
  }],
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-gpu", "--enable-unsafe-webgpu"] });
let failed = 0;
try {
  for (const seed of seeds)
    for (const [width, height] of sizes) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)));
      try {
        const basin = Number(seed) >= 2 ** 32;
        await page.goto(`${server.resolvedUrls.local[0]}?landscape=${basin ? "basin" : "alpine"}&seed=${seed}&quality=${quality}${query && "&" + query}`);
        await page.waitForFunction(() => window.watershed?.game && window.surveyPose && document.documentElement.dataset.landed === "true", null, { timeout: 120000 });
        const got = await page.evaluate(() => [watershed.seed, watershed.renderer]);
        if (got[0] !== Number(seed)) console.log("NOTE", seed, "opened as", got[0]);
        await page.waitForTimeout(1500);
        const name = (pose) => join(out, `${seed}-${width}-${pose}.png`);
        for (const pose of poses) {
          if (POSES[pose]) await page.evaluate((p) => window.surveyPose(...p), POSES[pose]);
          // Headless Chrome on Windows does not composite a WebGPU canvas into
          // page screenshots. Read the canvas after the game draws, in the same frame.
          const url = await page.evaluate(async () => {
            for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
            return new Promise((done) => requestAnimationFrame(() => done(document.querySelector("#view").toDataURL("image/png"))));
          });
          await writeFile(name(pose), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
        }
        console.log(seed, `${width}x${height}`, got[1], errors.length ? errors : "ok");
      } catch (e) {
        failed++;
        console.log("FAILED", seed, `${width}x${height}`, e.message.split("\n")[0], errors);
      }
      await page.close();
    }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
