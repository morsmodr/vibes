// node --experimental-strip-types checks/game-pace.mjs http://127.0.0.1:<port>/ [gpu|gl] [seasons] [seed|daily]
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
  const daily = seed === "daily";
  const places = daily ? ["daily"] : backend === "gl" ? ["alpine", "basin"] : ["basin", "alpine"];
  for (const place of places) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    const url = new URL(address);
    if (!daily) url.search = "?seed=" + seed + "&landscape=" + place;
    if (backend === "gl") url.searchParams.set("cpu", "");
    await page.addInitScript(() => {
      const frames = [];
      window.framesLog = frames;
      let prev = 0;
      function measure() {
        const w = window.watershed,
          now = performance.now(),
          canvas = document.getElementById("view");
        if (prev)
          frames.push([
            now,
            now - prev,
            w?.timing.lagMs,
            w?.timing.computeLag,
            canvas?.width,
            w?.timing.step,
            w?.game?.mode,
            w?.stats?.msPerStep,
            w?.timing.frameMs,
            w?.stats?.packMs,
            w?.game?.mode === "playing" ? w.timing.drawAgeMs : undefined,
          ]);
        prev = now;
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
    assert.equal(await page.evaluate(() => watershed.integrated), true);
    assert.equal(await page.evaluate(() => watershed.game.homes.length), 5);
    const actualSeed = await page.evaluate(() => watershed.seed);
    const dayKey = "watershed:daily:v1:" + String(actualSeed).replace(/^(....)(..)(..)$/, "$1-$2-$3");
    if (daily) await page.evaluate(key => localStorage.setItem(key, "legacy"), dayKey);
    assert.equal(mode, backend === "gl" ? "webgl2" : "webgpu");
    async function report(phase) {
      // The title animates on the compositor while the scene is built.
      // Its main-thread callback cadence is a startup diagnostic only.
      const a = await page.evaluate((startup) => {
        if (!startup) return framesLog.splice(0);
        const cutoff = performance.getEntriesByName("watershed-input")[0].startTime;
        const end = framesLog.findIndex(([time]) => time >= cutoff);
        return framesLog.splice(0, end === -1 ? framesLog.length : end);
      }, phase === "startup");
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
          seed: daily ? actualSeed : seed,
          phase,
          ms: Math.round(ms),
          frames: a.length,
          fps: +((1000 * a.length) / ms).toFixed(2),
          frame: summarize(1),
          renderCPU: summarize(8),
          packMs: state[1] ? summarize(9) : null,
          worst: a.slice().sort((a, b) => b[1] - a[1]).slice(0, 3).map((row) => ({
            ms: +row[1].toFixed(1), width: row[4], step: row[5], mode: row[6],
          })),
          drawAge: state[1] ? summarize(10) : null,
          water: state[1] ? summarize(2) : null,
          compute: state[1] ? summarize(3) : null,
          stepMs: state[1] ? summarize(7) : null,
          slow: a.filter((row) => row[1] > 25).length,
          widths,
          state,
        }),
      );
    }
    await report("startup");
    await report("arrival");
    const gauge = page.locator(".earth");
    assert.equal(await gauge.getAttribute("aria-label"), "Earth left 100%");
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
    assert.notEqual(await gauge.getAttribute("aria-label"), "Earth left 100%");
    for (let s = 0; s < +seasons; s++) {
      const name = ["spring", "summer", "autumn"][s];
      // Include any delayed frame at the handoff, even if it happens
      // before the automated click returns to the harness.
      await page.evaluate(() => {
        document.querySelector("#start").addEventListener("pointerdown", () => {
          framesLog.length = 0;
        }, { once: true });
      });
      await page
        .getByRole("button", { name: new RegExp("Start " + name, "i") })
        .first()
        .click({ timeout: 5000 });
      await page.waitForFunction(() => watershed.game.mode === "playing");
      await page.waitForFunction(() => watershed.game.mode !== "playing", null, { timeout: 50000 });
      await report(name);
      assert.equal(await page.evaluate(() => watershed.record.physics), "weathered-reach-1");
      assert.equal(await page.evaluate(() => watershed.timing.step), (s + 1) * SEASON_STEPS);
      await page.waitForTimeout(600);
    }
    if (+seasons === 3) {
      if (daily) {
        await page.waitForFunction(() => watershed.result?.leftAlone != null, null, { timeout: 60000 });
        const saved = await page.evaluate(key => ({
          old: localStorage.getItem(key),
          current: JSON.parse(localStorage.getItem(watershed.record.physics + ":" + key)),
          result: watershed.result,
        }), dayKey);
        assert.equal(saved.old, "legacy");
        assert.deepEqual(saved.current.first, saved.result);
        assert.deepEqual(saved.current.best, saved.result);
      } else {
        assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => k.includes("watershed:daily:"))), false);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
