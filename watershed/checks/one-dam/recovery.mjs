// Browser lifecycle checks at phone width. Inject faults at worker boundaries.
import { chromium } from "playwright-core";
import { CHROME, GPU_ARGS } from "../../metrics/chrome.ts";
import assert from "node:assert/strict";
const origin = process.argv[2] ?? "http://127.0.0.1:5196/";
const browser = await chromium.launch({ executablePath: CHROME, args: GPU_ARGS });
try {
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date("2027-01-03T12:00:00Z"));
  await page.addInitScript(() => {
    const RealWorker = Worker;
    window.Worker = class extends RealWorker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("sim.worker")) window.live = this;
      }
      postMessage(msg, ...args) {
        super.postMessage(msg, ...args);
        if (msg.type === "commit") super.postMessage(msg);
      }
    };
    Object.defineProperty(window, "localStorage", {
      get() {
        throw Error("storage blocked");
      },
    });
  });
  const ready = () =>
    page.waitForFunction(
      () => window.watershed?.game?.mode === "planning" && document.documentElement.dataset.landed === "true",
      null,
      { timeout: 60000 },
    );
  await page.goto(origin + "?cpu");
  await ready();
  assert.equal(await page.evaluate(() => watershed.match.daily.year), 15);
  const first = page.locator(".site").first();
  await first.press("Enter");
  await first.press("Space");
  assert.equal(await page.evaluate(() => watershed.plan.site), null);
  const box = await first.boundingBox();
  const client = await page.context().newCDPSession(page);
  const contact = { x: box.x + 24, y: box.y + 24, id: 1 };
  const touch = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
  await touch("touchStart", contact);
  await touch("touchCancel");
  await touch("touchStart", contact);
  await touch("touchMove", { ...contact, y: contact.y + 28 });
  await touch("touchEnd");
  await touch("touchStart", contact);
  await touch("touchStart", contact, { x: 215, y: 390, id: 2 });
  await touch("touchMove", contact, { x: 240, y: 405, id: 2 });
  await touch("touchEnd");
  assert.equal(await page.evaluate(() => watershed.plan.site), null);
  const heaps = [];
  for (let i = 0; i < 3; i++) {
    await client.send("HeapProfiler.collectGarbage");
    heaps.push((await client.send("Runtime.getHeapUsage")).usedSize);
    assert.equal(await page.evaluate(() => watershed.game.time), 0);
    assert.deepEqual(await page.evaluate(() => watershed.plan.raised), []);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(".home").first().press("Space");
    await page.reload();
    await ready();
  }
  console.log("Post-GC JS heap on reloads", heaps);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.reload();
  await ready();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await first.tap();
  await page.locator("#begin").tap();
  await page.waitForFunction(() => watershed.game.time > 1);
  const paused = await page.evaluate(async () => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(350);
    const time = watershed.game.time;
    live.onmessage({ data: { type: "game", game: { mode: "planning", time: 0 } } });
    await wait(450);
    const after = watershed.game.time;
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    return { time, after };
  });
  assert.equal(paused.time, paused.after);
  await page.waitForFunction((t) => watershed.game.time > t, paused.after);
  await page.evaluate(() => live.onerror(new Event("error")));
  await page.waitForSelector("#retry");
  assert.equal(await page.evaluate(() => watershed.result), null);
  await page.locator("#retry").tap();
  await ready();
  await page.evaluate(() => document.querySelector("canvas#view").dispatchEvent(new Event("webglcontextlost")));
  await page.waitForSelector("#retry");
  assert.equal(await page.evaluate(() => watershed.result), null);
  assert.deepEqual(errors, []);
  console.log(
    "Demo, storage denial, keyboard, gestures, rotation, duplicate start, background, stale state, worker and context failure passed.",
  );
} finally {
  await browser.close();
}
