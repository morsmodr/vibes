// Opens the game for first-time players who see pictures and send taps, nothing else.
//
//   npm run build && npm run preview -- --host 127.0.0.1 --port 5196
//   python3 film/high-water/lock.py node --experimental-strip-types checks/playtest/host.mjs \
//     http://127.0.0.1:5196/ <out-dir> daily:desktop 42:phone
//
// Each player gets a port from 7001 and a folder <out-dir>/p1, p2... Fill in player.md and give it
// to a fresh agent. What really happened is written to <out-dir>/truth, which players never see.
import http from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { CHROME, GPU_ARGS } from "../../metrics/chrome.ts";

const [origin, folder, ...players] = process.argv.slice(2);
if (!players.length) throw Error("Give an address, a folder and at least one seed:desktop or seed:phone");
const out = resolve(folder);
const IDLE = 6; // minutes without a command before closing, so an abandoned game never holds the GPU
const EVERY = 15; // run seconds between pictures while the year plays: 20 a year, on any machine
mkdirSync(join(out, "truth"), { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, args: GPU_ARGS });
const stop = async () => {
  await browser.close().catch(() => {});
  process.exit();
};
process.on("SIGTERM", stop).on("SIGINT", stop);
let idle = setTimeout(stop, IDLE * 60_000);

let open = players.length;
async function seat(player, i) {
  const [seed, device] = player.split(":");
  const phone = device === "phone";
  const id = "p" + (i + 1), dir = join(out, id), port = 7001 + i;
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: phone,
    isMobile: phone,
  });
  const errors = [], log = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
  await page.goto(origin + (seed === "daily" ? "" : "?seed=" + seed));
  await page.waitForFunction(
    () => window.watershed?.game && document.documentElement.dataset.landed === "true",
    null,
    { timeout: 120_000 },
  );
  const began = Date.now();
  let shots = 0;
  const picture = async (name = "shot-" + String(++shots).padStart(2, "0")) => {
    const path = join(dir, name + ".jpg");
    await page.screenshot({ path, type: "jpeg", quality: 85 });
    return path;
  };
  const truth = async () => {
    const world = await page.evaluate(() => {
      const { match, plan, game, comparison } = window.watershed;
      return { match: match.id, level: match.level, plan, result: game.result, losses: game.losses, homes: game.homes, comparison };
    });
    writeFileSync(join(out, "truth", id + ".json"), JSON.stringify({ player, log, errors, ...world }, null, 1));
  };
  let watching;
  async function watch() {
    for (let t = EVERY; t < 300; t += EVERY) {
      await page.waitForFunction((v) => watershed.game.time >= v, t, { timeout: 200_000 });
      await picture("year-" + String(t).padStart(3, "0"));
    }
    await page.waitForFunction(() => watershed.game.ended && watershed.comparison !== undefined, null, { timeout: 200_000 });
    await page.waitForTimeout(1500);
    await picture("year-end");
    await truth();
  }
  const act = {
    async tap(q) {
      await (phone ? page.touchscreen.tap(q.x, q.y) : page.mouse.click(q.x, q.y));
    },
    async drag(q) {
      await page.mouse.move(q.x, q.y);
      await page.mouse.down();
      await page.mouse.move(q.x2, q.y2, { steps: 12 });
      await page.mouse.up();
    },
    async zoom(q) {
      await page.mouse.move(q.x, q.y);
      for (let k = 0; k < 6; k++) await page.mouse.wheel(0, -60 * q.by);
    },
    async look() {},
  };
  const server = http.createServer(async (request, response) => {
    clearTimeout(idle);
    idle = setTimeout(stop, IDLE * 60_000);
    const url = new URL(request.url, "http://player");
    const name = url.pathname.slice(1);
    const q = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, Number(v)]));
    let answer;
    try {
      if (name === "leave") {
        await truth();
        await page.close();
        server.close();
        answer = "Thanks for playing";
        if (!--open) setTimeout(stop, 200);
      } else if (!act[name]) answer = "Use look, tap, drag, zoom or leave";
      else {
        log.push({ at: Date.now() - began, name, ...q });
        await act[name](q);
        if (name !== "look") await page.waitForTimeout(900);
        answer = await picture();
        if (!watching && (await page.evaluate(() => watershed.game.mode)) === "playing")
          watching = watch().catch((e) => errors.push(e.message));
      }
    } catch (e) {
      answer = "That did not work: " + e.message.split("\n")[0];
    }
    response.end(answer + "\n");
  });
  server.listen(port, "127.0.0.1");
  console.log(id, player, "http://127.0.0.1:" + port + "/look", dir);
}
await Promise.all(players.map(seat));
console.log("Ready");
