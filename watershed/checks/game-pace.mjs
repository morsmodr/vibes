// node --experimental-strip-types checks/game-pace.mjs http://127.0.0.1:<port>/ [gpu|gl] [seasons] [seed]
import { chromium } from "playwright-core";
import { CHROME, GPU_ARGS } from "../metrics/chrome.ts";
import assert from "node:assert/strict";
import { SEASON_STEPS } from "../src/tuning.ts";
const [, , address, backend = "gpu", seasons = "3", seed = "42"] = process.argv;
const browser = await chromium.launch({
  executablePath: CHROME,
  args: [...GPU_ARGS, "--enable-unsafe-webgpu"],
});
try {
  for (const place of backend === "gl" ? ["alpine", "basin"] : ["basin", "alpine"]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    const url = new URL(address);
    url.search = "?integrated&seed=" + seed + "&landscape=" + place + (backend === "gl" ? "&cpu" : "");
    await page.addInitScript(() => {
      const frames = [];
      window.framesLog = frames;
      let prev = 0;
      function measure() {
        const w = window.watershed,
          now = performance.now(),
          canvas = document.getElementById("view");
        if (w?.game && prev)
          frames.push([
            now,
            now - prev,
            w.timing.lagMs,
            w.timing.computeLag,
            canvas.width,
            w.timing.step,
            w.game.mode,
            w.stats?.msPerStep,
          ]);
        if (w?.game) prev = now;
        requestAnimationFrame(measure);
      }
      requestAnimationFrame(measure);
    });
    await page.goto(url.href);
    await page.waitForFunction(
      () => window.watershed?.game && document.documentElement.dataset.landed === "true",
      null,
      { timeout: 60000 },
    );
    const mode = await page.evaluate(() => watershed.renderer);
    assert.equal(mode, backend === "gl" ? "webgl2" : "webgpu");
    async function report(phase) {
      const a = await page.evaluate(() => framesLog.splice(0));
      if (!a.length) return;
      const summarize = (i) => {
        const l = a
          .map((row) => row[i])
          .filter((v) => v != null)
          .sort((a, b) => a - b);
        return [0.5, 0.95, 0.99, 1].map((p) => Number(l[Math.ceil(l.length * p) - 1]?.toFixed(2)));
      };
      const ms = a.reduce((v, row) => v + row[1], 0);
      const widths = {};
      for (const row of a) widths[row[4]] = (widths[row[4]] ?? 0) + 1;
      const state = await page.evaluate(() => [
        watershed.edits,
        watershed.timing.step,
        watershed.stats?.wasm,
        watershed.result?.leftAlone,
        performance.getEntriesByName("watershed-input")[0]?.startTime,
      ]);
      console.log(
        JSON.stringify({
          place,
          mode,
          seed,
          phase,
          ms: Math.round(ms),
          frames: a.length,
          fps: +((1000 * a.length) / ms).toFixed(2),
          frame: summarize(1),
          water: state[1] ? summarize(2) : null,
          compute: state[1] ? summarize(3) : null,
          stepMs: state[1] ? summarize(7) : null,
          slow: a.filter((row) => row[1] > 25).length,
          widths,
          state,
        }),
      );
    }
    await report("arrival");
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      framesLog.length = 0;
    });
    await page.mouse.move(575, 518);
    await page.mouse.down();
    await page.waitForFunction(() => watershed.edits > 0, null, { timeout: 5000 });
    await page.waitForTimeout(160);
    await report("first stroke");
    await page.mouse.move(638, 495, { steps: 56 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    await report("brush");
    assert.ok(await page.evaluate(() => watershed.edits > 0));
    for (let s = 0; s < +seasons; s++) {
      const name = ["spring", "summer", "autumn"][s];
      await page
        .getByRole("button", { name: new RegExp("Start " + name, "i") })
        .first()
        .click({ timeout: 5000 });
      await page.waitForFunction(() => watershed.game.mode === "playing");
      await page.evaluate(() => {
        framesLog.length = 0;
      });
      await page.waitForFunction(() => watershed.game.mode !== "playing", null, { timeout: 50000 });
      await report(name);
      assert.equal(await page.evaluate(() => watershed.timing.step), (s + 1) * SEASON_STEPS);
      await page.waitForTimeout(600);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
