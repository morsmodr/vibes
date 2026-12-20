// Watershed playtest: plays whole years of the real game in headless Chrome, the way a player
// would, saves screenshots and a play-by-play, and fails on what a player would trip over:
// the browser's year differing from the same year replayed in Node, water moving while the
// player plans, a season far from 20 s, the tools left on screen while a season plays, a loss
// without a sentence, or any console error.
//
//   node --experimental-strip-types metrics/playtest.ts               seed 42 at 1280×800
//   node --experimental-strip-types metrics/playtest.ts --all         today's valley, 42, 777 and 5, desktop and phone
//   node --experimental-strip-types metrics/playtest.ts --seed 777 --phone [--no-brush] [--out dir]
//
// Each year also digs and fills before autumn; --no-brush only plants. The Node replay reads the
// page's window.watershed.record, so it covers the strokes too.
//
// Builds the game and serves it on port 5191 (stream 1's port), then closes the server.
// Output goes to the system temp folder unless --out is given; nothing here is committed.

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { Page } from "playwright-core";
import { leftAlone, replayYear, type YearRecord } from "../src/year.ts";
import { formatResult, homesVsLeftAlone } from "../src/daily.ts";
import { SEASONS } from "../src/weather.ts";
import type { YearState } from "../src/contract.ts";
import type { Phase } from "../src/weather.ts";
import { CHROME, GPU_ARGS } from "./chrome.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5191;
const SEASON_WALL = [17, 25]; // seconds a season may take on the wall clock (20 s at 240 steps/s)
const FIELDS_PER_STOP = [3, 2, 0]; // fields planted before spring, summer and autumn
const BRUSH = !hasArg("--no-brush");
function hasArg(name: string) { return process.argv.includes(name); }

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const out = arg("--out") ?? join(tmpdir(), `watershed-playtest-${new Date().toISOString().replace(/[:.]/g, "-")}`);
const DESKTOP = { name: "desktop", width: 1280, height: 800, touch: false };
const PHONE = { name: "phone", width: 390, height: 844, touch: true };
type Viewport = typeof DESKTOP;
const runs: { seed: number | null; viewport: Viewport }[] = args.includes("--all")
  ? [null, 42, 777, 5].flatMap((seed) => [DESKTOP, PHONE].map((viewport) => ({ seed, viewport })))
  : [{ seed: arg("--seed") === "today" ? null : Number(arg("--seed") ?? 42), viewport: args.includes("--phone") ? PHONE : DESKTOP }];

interface Watershed { game: YearState | null; phases: Phase[]; seed: number; record?: YearRecord }
const state = (page: Page) => page.evaluate(() => {
  const w = (window as unknown as { watershed?: Watershed }).watershed;
  return w ? { game: w.game, phases: w.phases, seed: w.seed, record: w.record ?? null } : null;
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(get: () => Promise<T>, ok: (v: T) => boolean, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > end) return v;
    await sleep(100);
  }
}

/** One whole year. Returns the problems found; writes screenshots and a play-by-play. */
async function playYear(page: Page, seed: number | null, viewport: Viewport, dir: string) {
  const log: string[] = [];
  const problems: string[] = [];
  const fail = (text: string) => { problems.push(text); log.push(`- **Problem:** ${text}`); };
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  let shots = 0;
  const shot = async (what: string) => {
    const file = `${String(++shots).padStart(2, "0")}-${what}.png`;
    await page.screenshot({ path: join(dir, file) });
    log.push(`  ![${what}](${file})`);
  };

  const t0 = Date.now();
  await page.goto(`http://localhost:${PORT}/${seed === null ? "" : `?seed=${seed}`}`);
  const first = await until(() => state(page), (s) => !!s?.game, 30000);
  if (!first?.game) { fail("the game never landed (no window.watershed.game after 30 s)"); return { problems, log }; }
  log.push(`Landed after ${((Date.now() - t0) / 1000).toFixed(1)} s on valley ${first.seed}.`);
  // Controls come alive while the camera may still be gliding in; frame the arrival shot after it lands.
  const glided = await page.waitForFunction(() => document.documentElement.dataset.landed === "true", null, { timeout: 15000 }).then(() => true, () => false);
  if (!glided) fail("the camera never finished landing (no data-landed after 15 s)");
  await shot("arrival");

  for (let season = 0; season < 3; season++) {
    let s = (await state(page))!;
    log.push(`\n### ${SEASONS[season]}\n`);
    if (s.game!.mode !== "planning" || s.game!.season !== season) fail(`expected planning ${SEASONS[season]}, found ${s.game!.mode} season ${s.game!.season}`);

    // The water waits for the player.
    const before = s.game!;
    await sleep(2000);
    s = (await state(page))!;
    if (s.game!.time !== before.time || s.game!.harvest !== before.harvest) fail(`the year moved while planning ${SEASONS[season]}: time ${before.time} → ${s.game!.time}`);

    // Plant fields with the real tool, trying points across the middle of the screen.
    if (FIELDS_PER_STOP[season]) {
      await page.click('[data-tool="plant"]');
      const want = s.game!.farms.length + FIELDS_PER_STOP[season];
      const tried = new Set<string>();
      for (let k = 0; k < 40 && s.game!.farms.length < want; k++) {
        const px = Math.round(viewport.width * (0.2 + 0.6 * (((k * 7) % 11) / 10)));
        const py = Math.round(viewport.height * (0.3 + 0.35 * (((k * 3) % 7) / 6)));
        if (tried.has(`${px},${py}`)) continue;
        tried.add(`${px},${py}`);
        const count = s.game!.farms.length;
        if (viewport.touch) await page.touchscreen.tap(px, py);
        else { await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.up(); }
        // A tap pins a priced preview; the field is planted only when its Plant button is pressed.
        const offered = await page.waitForSelector(".plant-confirm:not([hidden]):not([disabled])", { state: "visible", timeout: 1500 }).catch(() => null);
        if (offered) await offered.click();
        s = await until(() => state(page).then((v) => v!), (v) => v.game!.farms.length > count, 1500);
        if (s.game!.farms.length > count) {
          const f = s.game!.farms[s.game!.farms.length - 1];
          log.push(`- Planted the ${f.name} field at cell ${f.x}, ${f.y} (screen ${px}, ${py}). Earth used ${s.game!.earth.used.toFixed(0)} of ${s.game!.earth.limit}.`);
        } else {
          const notice = await page.$eval("#notice", (e) => e.classList.contains("show") ? e.textContent!.trim() : "").catch(() => "");
          log.push(`- Tap at ${px}, ${py}: ${notice ? `refused, "${notice}"` : "nothing planted"}.`);
        }
      }
      if (s.game!.farms.length < want) fail(`planted ${s.game!.farms.length} of ${want} fields before ${SEASONS[season]}`);
    }
    if (BRUSH && season === 2) {
      for (const tool of ["dig", "fill"] as const) {
        await page.click(`[data-tool="${tool}"]`);
        let done = false;
        for (let k = 0; k < 8 && !done; k++) {
          const before = s.game!.earth.used;
          const px = Math.round(viewport.width * (0.3 + 0.05 * k)), py = Math.round(viewport.height * (0.45 + 0.03 * (k % 3)));
          if (viewport.touch) {
            // A finger has to rest before it digs, and Playwright's tap can't hold, so send raw touches.
            const cdp = await page.context().newCDPSession(page);
            const touch = (type: string, x: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: py }] });
            await touch("touchStart", px);
            for (let i = 0; i < 12; i++) { await sleep(80); await touch("touchMove", px + i * 3); }
            await touch("touchEnd", px + 36);
            await cdp.detach();
          } else {
            await page.mouse.move(px, py);
            await page.mouse.down();
            for (let i = 0; i < 12; i++) { await sleep(80); await page.mouse.move(px + i * 3, py); }
            await page.mouse.up();
          }
          s = await until(() => state(page).then((v) => v!), (v) => v.game!.earth.used > before, 800);
          const notice = await page.$eval("#notice", (e) => e.classList.contains("show") ? e.textContent!.trim() : "").catch(() => "");
          if (s.game!.earth.used > before) { done = true; log.push(`- ${tool === "dig" ? "Dug" : "Filled"} a stroke at screen ${px}, ${py}. Earth used ${s.game!.earth.used.toFixed(0)} of ${s.game!.earth.limit}.`); }
          else log.push(`- ${tool === "dig" ? "Dig" : "Fill"} at ${px}, ${py}: ${notice ? `refused, "${notice}"` : "no earth moved"}.`);
        }
        if (!done) fail(`no ${tool} stroke moved any earth before Autumn`);
      }
    }
    await shot(`plan-${SEASONS[season].toLowerCase()}`);

    // Start the season and watch it.
    const label = (await page.textContent("#start"))?.trim();
    if (label !== `Start ${SEASONS[season].toLowerCase()}`) fail(`the button says "${label}", expected "Start ${SEASONS[season].toLowerCase()}"`);
    await page.click("#start");
    const started = Date.now();
    s = await until(() => state(page).then((v) => v!), (v) => v.game!.mode === "playing", 3000);
    if (s.game!.mode !== "playing") { fail(`${SEASONS[season]} did not start`); break; }
    // The tools leave the screen within a second of the season starting (they fade out).
    const toolsGone = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-tool], #start")].every((b) => {
      const r = b.getBoundingClientRect(), css = getComputedStyle(b);
      return !!b.closest("[inert]") || css.visibility === "hidden" || Number(css.opacity) < 0.05 || r.bottom <= 0 || r.top >= innerHeight || r.width === 0;
    }));
    if (!(await until(toolsGone, (v) => v, 1000))) fail(`the tools are still usable 1 s into ${SEASONS[season]}`);

    // The wettest weather of the season gets a screenshot at its middle.
    const from = season * 100, to = from + 100;
    const wet = s.phases.filter((p) => p.start < to && p.end > from && (p.kind === "storm" || p.kind === "rain"))
      .sort((a, b) => (b.kind === "storm" ? 1 : 0) - (a.kind === "storm" ? 1 : 0))[0];
    const wetAt = wet ? (Math.max(wet.start, from) + Math.min(wet.end, to)) / 2 : null;
    let wetShot = false;
    for (;;) {
      s = (await state(page))!;
      if (s.game!.mode !== "playing") break;
      if (wetAt !== null && !wetShot && s.game!.time >= wetAt) { wetShot = true; await shot(`${SEASONS[season].toLowerCase()}-${wet!.kind}`); }
      if (Date.now() - started > 60000) { fail(`${SEASONS[season]} was still playing after 60 s`); break; }
      await sleep(150);
    }
    const took = (Date.now() - started) / 1000;
    log.push(`- ${SEASONS[season]} played in ${took.toFixed(1)} s.${wet ? ` Its ${wet.kind} ran from ${wet.start.toFixed(0)} to ${wet.end.toFixed(0)} run seconds.` : " No rain."}`);
    if (took < SEASON_WALL[0] || took > SEASON_WALL[1]) fail(`${SEASONS[season]} took ${took.toFixed(1)} s, outside ${SEASON_WALL[0]}–${SEASON_WALL[1]} s`);
    const lost = s.game!.losses.filter((l) => l.atSec > from && l.atSec <= to);
    for (const l of lost) log.push(`- Lost at ${l.atSec.toFixed(0)} s: ${l.reason}`);
  }

  // The result, and the same year replayed in Node.
  const end = await until(() => state(page).then((v) => v!), (v) => !!v.game?.result, 5000);
  const g = end.game!;
  if (!g.result) { fail("no result when the year ended"); return { problems, log }; }
  await sleep(1500); // let the result screen settle
  await shot("result");
  const share = formatResult(g.result);
  log.push(`\n### Result\n\n\`\`\`\n${share}\n\`\`\``);
  if (!/^Watershed, (Year \d+|practice valley \d+)\n/.test(share)) fail(`share text starts "${share.split("\n")[0]}"`);
  for (const l of g.losses) if (!/^The .+\.$/.test(l.reason)) fail(`a loss has no proper sentence: "${l.reason}"`);
  if (g.losses.filter((l) => l.kind === "home").length !== 5 - g.result.homesSaved) fail("home losses don't match homes saved");

  // The page's record of every accepted action, replayed in Node, must give the same year.
  if (!end.record) { fail("the page has no window.watershed.record, so the year can't be replayed"); return { problems, log }; }
  const record = end.record;
  log.push(`\nReplayed in Node from window.watershed.record (${record.actions.length} actions).`);
  const again = replayYear(record).game;
  const pick = (y: YearState) => ({ result: y.result && { ...y.result, leftAlone: undefined }, losses: y.losses.map((l) => l.reason), farms: y.farms.map((f) => [f.x, f.y, f.state]) });
  if (!isDeepStrictEqual(pick(again), pick(g))) {
    fail("the browser's year differs from the Node replay");
    log.push("```\nbrowser " + JSON.stringify(pick(g)) + "\nnode    " + JSON.stringify(pick(again)) + "\n```");
  } else log.push("The Node replay matches the browser exactly: result, every loss and every field.");

  // The comparison on the result screen must match the valley left alone, played in Node.
  const alone = leftAlone(end.seed);
  // The page keeps the shown score (window.watershed.result) apart from the replayable year.
  const shownScore = () => page.evaluate(() => (window as unknown as { watershed: { result: { leftAlone?: number } | null } }).watershed.result);
  const shown = (await until(shownScore, (r) => r?.leftAlone !== undefined, 60000))?.leftAlone;
  const line = (await page.textContent("#comparison").catch(() => ""))?.trim();
  if (shown === undefined) fail("the result never got its left-alone comparison");
  else if (shown !== alone.homesSaved) fail(`the result says ${shown} homes left alone, Node says ${alone.homesSaved}`);
  else if (line !== homesVsLeftAlone(g.result.homesSaved, shown)) fail(`the result screen says "${line}", expected "${homesVsLeftAlone(g.result.homesSaved, shown)}"`);
  else log.push(`Left alone, the valley keeps ${alone.homesSaved} homes; the result screen says "${line}".`);

  for (const e of errors) fail(`console error: ${e}`);
  return { problems, log };
}

// --- Main ---

const { build, preview } = await import("vite");
await build({ root: ROOT, logLevel: "error" });
const server = await preview({ root: ROOT, logLevel: "error", preview: { port: PORT, strictPort: true, host: "127.0.0.1" } });
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ executablePath: CHROME, args: GPU_ARGS });
mkdirSync(out, { recursive: true });
const report: string[] = [`# Watershed playtest, ${new Date().toISOString()}`];
let failed = 0;
try {
  for (const { seed, viewport } of runs) {
    const name = `${seed ?? "today"}-${viewport.name}`;
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.touch, isMobile: viewport.touch, deviceScaleFactor: 1 });
    const page = await context.newPage();
    process.stderr.write(`Playing ${name}…\n`);
    const { problems, log } = await playYear(page, seed, viewport, dir);
    await context.close();
    writeFileSync(join(dir, "play-by-play.md"), [`# ${name}`, "", ...log].join("\n") + "\n");
    report.push(`\n## ${name}: ${problems.length ? `${problems.length} problem${problems.length > 1 ? "s" : ""}` : "no problems"}\n`, ...problems.map((p) => `- ${p}`));
    process.stderr.write(problems.length ? problems.map((p) => `  PROBLEM ${p}\n`).join("") : "  ok\n");
    failed += problems.length ? 1 : 0;
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(join(out, "report.md"), report.join("\n") + "\n");
console.log(`${runs.length - failed} of ${runs.length} years played without problems. Screenshots and play-by-play: ${out}`);
process.exitCode = failed ? 1 : 0;
