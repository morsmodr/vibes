// npm run dam:play -- [url] [desktop|phone] [first|second|lower] [capture]
import { chromium } from "playwright-core";
import { CHROME, GPU_ARGS } from "../../metrics/chrome.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { prepare, advance, control, replay } from "../../src/reach/season.ts";
import { kernels } from "./generate.mjs";
const [url = "http://127.0.0.1:5196/", device = "desktop", which = "first", mode] = process.argv.slice(2);
const touch = device === "phone",
  prefix = ".local/" + device + "-" + which;
mkdirSync(".local", { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: GPU_ARGS });
try {
  const page = await browser.newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: touch,
    isMobile: touch,
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });
  await page.addInitScript((defer) => {
    // Hold the genuine comparison until the score has already been shown.
    if (defer) {
      window.Worker = class extends Worker {
        constructor(url, init) {
          super(url, init);
          if (String(url).includes("comparison.worker")) {
            this.addEventListener("message", (event) => {
              event.stopImmediatePropagation();
              window.releaseComparison = () => this.onmessage(event);
            });
          }
        }
      };
    }
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    const samples = [],
      seasons = [];
    let last;
    function read(t) {
      const g = window.watershed?.game;
      if (g?.mode === "playing") {
        if (last) samples.push(t - last);
        last = t;
        seasons[g.season] ??= t;
      } else if (g?.ended) seasons[3] ??= t;
      requestAnimationFrame(read);
    }
    window.timingSamples = { seasons, samples };
    requestAnimationFrame(read);
  }, touch);
  await page.goto(url + "?seed=42" + (touch ? "&cpu" : ""));
  const tap = async (selector, i = 0) => {
    const element = page.locator(selector).nth(i);
    if (touch) await element.tap();
    else await element.click();
  };
  const ready = () =>
    page.waitForFunction(
      () => window.watershed?.game && document.documentElement.dataset.landed === "true",
      null,
      { timeout: 65000 },
    );
  await ready();
  const shot = async (name) => {
    if (mode === "capture") await page.screenshot({ path: prefix + "-" + name + ".jpg", quality: 84 });
  };
  await page.waitForTimeout(700);
  await shot("plan");
  assert(await page.locator("#begin").isDisabled());
  if (touch) {
    const motion = await page.evaluate(async () => {
      const button = document.querySelector(".home");
      const y = () => button.getBoundingClientRect().top;
      const frame = () => new Promise(requestAnimationFrame);
      const before = y();
      button.click();
      const positions = new Set();
      for (let i = 0; i < 10; i++) {
        await frame();
        positions.add(y());
      }
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { steps: positions.size, delta: y() - before, raised: watershed.plan.raised };
    });
    console.log("Lift and reverse", motion);
    assert(motion.steps > 1 && Math.abs(motion.delta) < 0.25);
    assert.deepEqual(motion.raised, []);
  }
  await tap(".home");
  await tap(".site", 1);
  await tap(".site", 0);
  await tap(".site", 0);
  assert(await page.locator("#begin").isDisabled());
  await tap(".site", which === "second" ? 1 : 0);
  if (which !== "lower") {
    await tap(".home", 1);
    await tap(".home", 2);
    assert.deepEqual(await page.evaluate(() => watershed.plan.raised), [0, 1]);
  }
  await page.waitForTimeout(2900);
  await shot("selected");
  assert.equal(await page.evaluate(() => watershed.game.time), 0);
  await tap("#begin");
  const until = (time) => page.waitForFunction((v) => watershed.game.time >= v, time, { timeout: 125000 });
  if (mode === "capture") {
    for (const [label, t] of [
      ["holding", 53],
      ["dry", 165],
      ["before", 198],
      ["release", 200],
      ["open", 205],
      ["storm", 285],
    ]) {
      await until(t);
      await shot(label);
    }
  }
  await until(300);
  if (touch) {
    await page.waitForFunction(() => window.releaseComparison !== undefined);
    await page.waitForSelector("#recap");
    assert.match(await page.innerText("#versus"), /Checking/);
    await page.evaluate(() => {
      window.releaseComparison();
    });
    await page.waitForSelector("#versus:text('vs left alone')");
  }
  await page.waitForFunction(() => watershed.comparison !== undefined, null, { timeout: 90000 });
  await shot("result");
  const data = await page.evaluate(() => {
    const { game, match, record, renderer, comparison } = watershed;
    const { seasons, samples } = timingSamples;
    const sorted = samples.slice().sort((a, b) => a - b);
    const durations = seasons.slice(1).map((v, i) => (v - seasons[i]) / 1000);
    const heap = performance.memory?.usedJSHeapSize;
    return {
      game,
      match,
      record,
      renderer,
      comparison,
      heap,
      durations,
      startup: performance.getEntriesByName("watershed-input")[0]?.startTime,
      fps: (samples.length * 1000) / (seasons[3] - seasons[0]),
      p95: sorted[Math.floor(0.95 * sorted.length)],
    };
  });
  writeFileSync(prefix + ".json", JSON.stringify(data));
  console.log({ ...data, game: data.game.result, match: data.match.id, comparison: data.comparison?.harvest });
  await tap("#copy");
  assert.match(await page.inputValue("#share"), /Watershed, practice valley 42/);
  await tap("#again");
  await ready();
  assert.equal(await page.evaluate(() => watershed.game.time), 0);
  console.log("Retry heap", await page.evaluate(() => performance.memory?.usedJSHeapSize));
  assert.deepEqual(errors, []);
  await page.close();
  const run = replay(data.match, data.record, kernels(), 1013);
  assert.deepEqual(data.game, run.game);
  const { run: alone } = prepare(data.match, kernels());
  control(alone);
  advance(alone, Infinity);
  assert.deepEqual(data.comparison, { challenge: data.match.id, ...alone.game.result, losses: alone.game.losses });
  console.log("Browser, replay and independent comparison agree.");
} finally {
  await browser.close();
}
