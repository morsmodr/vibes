// Exercise every published valley in a narrow emulated touch browser.
import { chromium } from "playwright-core";
import { CHROME, GPU_ARGS } from "../../metrics/chrome.ts";
import { levels } from "../../src/reach/calendar.ts";
import assert from "node:assert/strict";

const origin = process.argv[2] ?? "http://127.0.0.1:5196/";
const browser = await chromium.launch({ executablePath: CHROME, args: GPU_ARGS });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const level of levels.slice(Number(process.argv[3] ?? 0))) {
    await page.goto(origin + "?cpu&seed=" + level.seed);
    await page.waitForFunction(
      () => window.watershed?.game?.mode === "planning" && document.documentElement.dataset.landed === "true",
      null,
      { timeout: 60000 },
    );
    assert.equal(await page.evaluate(() => watershed.match.level.seed), level.seed);
    for (const [i, site] of level.sites.entries()) {
      await page.locator(".site").nth(i).tap();
      assert.equal(await page.evaluate(() => watershed.plan.site), site.id);
      // Measure the first rendered frame with all field cues projected.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const points = await page.locator(".target:visible").evaluateAll((buttons) =>
        buttons.map((b) => {
          const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }),
      );
      assert.equal(points.length, level.sites.length + 10);
      for (const [j, p] of points.entries()) {
        assert(p.x >= 24 && p.x <= 366 && p.y >= 90 && p.y <= 700, JSON.stringify({ seed: level.seed, p }));
        for (const q of points.slice(j + 1)) assert(Math.hypot(p.x - q.x, p.y - q.y) >= 47.99);
      }
    }
    for (const home of level.homes) {
      const target = page.locator(".home").nth(home.id);
      await target.tap();
      assert.deepEqual(await page.evaluate(() => watershed.plan.raised), [home.id]);
      await target.tap();
      assert.deepEqual(await page.evaluate(() => watershed.plan.raised), []);
    }
    assert.equal(await page.evaluate(() => watershed.game.time), 0);
    console.log("Passed", level.seed, level.sites.length);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
