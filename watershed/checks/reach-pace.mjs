import { CHROME, GPU_ARGS } from "../metrics/chrome.ts";
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const base = new URL(process.env.PREVIEW);
if (base.hostname !== "127.0.0.1") throw Error("Select a loopback preview");
const browser = await chromium.launch({
  executablePath: CHROME,
  args: [...GPU_ARGS, "--enable-unsafe-webgpu"],
});
try {
  for (const run of process.argv.slice(2)) {
    const [land, backend, mode] = run.split("-");
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    p.on("pageerror", (e) => {
      console.error(e.stack);
      errors.push(e.message);
    });
    p.on("console", (m) => {
      if (m.type() === "error") {
        console.error(m.text().slice(0, 180));
        errors.push(m.text());
      }
    });
    const url = new URL("checks/look.html", base);
    url.search =
      "?landscape=" +
      land +
      "&seed=42&mode=" +
      mode +
      (backend === "gl" ? "&cpu" : "") +
      (process.env.SCALE === "0.8" ? "&scale=0.8" : "");
    await p.goto(url.href);
    if (process.env.SNAPS) {
      await p.waitForFunction(() => document.querySelector("#state").textContent.includes("Storm"), null, {
        timeout: 90000,
      });
      await p.waitForTimeout(1400);
      await p.screenshot({ path: process.env.SNAPS + "/" + run + ".jpg" });
    }
    await p.waitForFunction(() => window.results, null, { timeout: 90000 });
    if (errors.length) throw Error(errors.join());
    const r = await p.evaluate(() => window.results);
    if (r.gpu !== (backend === "gpu")) throw Error("unexpected backend");
    const quant = (a, f) => a.slice().sort((a, b) => a - b)[Math.ceil(f * a.length) - 1];
    const summary = (a) => [0.5, 0.95, 0.99].map((f) => +quant(a, f).toFixed(2));
    const pacing = (rows) => ({
      n: rows.length,
      fps: +((1000 * rows.length) / rows.reduce((s, a) => s + a[0], 0)).toFixed(2),
      frame: summary(rows.map((a) => a[0])),
      over25: rows.filter((a) => a[0] > 25).length,
      lagSteps: summary(rows.map((a) => a[1])),
    });
    const timed = r.frames.filter((a) => a[3] > 750);
    const report = {
      run,
      pixels: r.pixels,
      coldMs: +r.init.toFixed(1),
      readyMs: Math.round(r.ready),
      solveMs: summary(r.jobs.map((j) => j[1] / j[0])),
      packMs: summary(r.jobs.map((j) => j[2])),
      stepsPerSecond: Math.round(2680000 / r.frames.at(-1)[3]),
      whole: pacing(r.frames),
      warm: pacing(timed),
      storm: pacing(timed.filter((a) => a[2] >= 400 && a[2] < 880)),
      edits: pacing(timed.filter((a) => a[2] >= 2120)),
      balance: r.balance,
    };
    if (process.env.RAW) writeFileSync(process.env.RAW + "/" + run + ".json", JSON.stringify(r));
    console.log(JSON.stringify(report));
    await p.close();
  }
} finally {
  await browser.close();
}
