// node --experimental-strip-types metrics/postcards.ts [directory] [--score | --existing]
// --score adds basin and inspection shots, plus scores.json. --existing reads
// the directory's JPEGs without starting Vite and prints their scores as JSON.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";

const args = process.argv.slice(2);
const existing = args.includes("--existing"), score = args.includes("--score");
const out = resolve(args.find(s => !s.startsWith("--")) ?? join(tmpdir(), "watershed-postcards"));
const base = "http://localhost:5192";
const chrome = `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;

// Compare only matched shots at identical dimensions and JPEG quality.
// Detail rises with noise too. Inspect flagged regions instead of maximizing it.
async function inspect(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  const w = canvas.width = img.width, h = canvas.height = img.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, w, h);
  const luma = new Float32Array(w * h), band = new Float32Array(w * h);
  let dark = 0, bright = 0, detail = 0;
  for (let i = 0; i < luma.length; i++) {
    const j = i * 4;
    luma[i] = 0.213 * data[j] + 0.715 * data[j + 1] + 0.072 * data[j + 2];
    if (luma[i] < 5) dark++;
    if (luma[i] > 250) bright++;
  }
  const edge = (i: number, r: number) => luma[i] -
    (luma[i - r] + luma[i + r] + luma[i - w * r] + luma[i + w * r]) / 4;
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) {
    const i = y * w + x;
    detail += Math.abs(edge(i, 1));
    // Remove broad lighting and limit the influence of the skyline.
    band[i] = Math.max(-18, Math.min(18, edge(i, 4)));
  }

  // Search all integer translations, including diagonal repeats. Sample
  // nine regions separately so a tiled hillside can stand out beside water.
  const radius = Math.max(0, Math.min(96, Math.floor(Math.min(w, h) / 6) - 4));
  const samples = new Int32Array(256);
  function correlation(shift: number) {
    let product = 0, energy = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = band[samples[i]], b = band[samples[i] + shift];
      product += a * b;
      energy += a * a + b * b;
    }
    // Require texture in the patch. A flat frame must not score as tiled.
    return 2 * product / Math.max(energy, samples.length * 8);
  }
  let repeat = 0, match = null;
  for (const row of [0.25, 0.5, 0.75]) for (const col of [0.25, 0.5, 0.75]) {
    const x = Math.floor(col * w), y = Math.floor(row * h);
    for (let i = 0; i < samples.length; i++) {
      const u = (i * 0.754877666 % 1 - 0.5) * radius;
      const v = (i * 0.569840296 % 1 - 0.5) * radius;
      samples[i] = Math.round(y + v) * w + Math.round(x + u);
    }
    for (let dy = 0; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy < 100) continue;
      const peak = correlation(dy * w + dx);
      if (peak <= repeat) continue;
      // A single straight edge or a smooth gradient also matches at
      // half the offset. Keep only peaks that stand out from that match.
      const halfway = correlation(Math.round(dy / 2) * w + Math.round(dx / 2));
      if (peak - halfway < 0.15) continue;
      repeat = peak;
      match = { x, y, dx, dy };
    }
  }
  const round = (v: number) => +v.toFixed(3);
  return { detail: round(detail / Math.max(1, (w - 8) * (h - 8))), repeat: round(repeat), match,
    darkPct: round(100 * dark / luma.length), brightPct: round(100 * bright / luma.length) };
}

// Frame pacing in a still view, including browser scheduling and vsync.
// Keep timing separate from the image analysis below.
async function capture(page: Page) {
  const errors: string[] = [];
  const timings = new Map<string, number | null>();
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const basin of score ? [false, true] : [false]) {
      for (const seed of [42, 777, 5]) {
        const extra = score && width === 1280 && seed === (basin ? 777 : 42);
        for (const shot of extra ? ["dry", "storm", "aerial", "close"] : ["dry", "storm"]) {
          const name = `${basin ? "basin-" : ""}${seed}-${shot}-${width}x${height}.jpg`;
          const query = `seed=${seed}&rain=${Number(shot === "storm")}&still`;
          await page.goto(`${base}/look.html?${query}${basin ? "&landscape=basin" : ""}${score ? "&shot=" + shot : ""}`);
          await page.waitForSelector("html[data-ready]", { state: "attached" });
          const p95 = await page.evaluate(async measure => {
            const frame = () => new Promise<number>(done => requestAnimationFrame(done));
            for (let i = 0; i < (measure ? 15 : 2); i++) await frame();
            if (!measure) return null;
            const intervals = [];
            let t = await frame();
            for (let i = 0; i < 60; i++) {
              const next = await frame();
              intervals.push(next - t);
              t = next;
            }
            return +intervals.sort((a, b) => a - b)[56].toFixed(2);
          }, score);
          if (errors.length) throw new Error(errors.join("\n"));
          await page.screenshot({ path: join(out, name), quality: 94 });
          timings.set(name, p95);
          console.log(name);
        }
      }
    }
  }
  return timings;
}

const running = existing || await fetch(base + "/look.html").then(r => r.ok, () => false);
const server = running ? null : await createServer({ server: { port: 5192, strictPort: true } });
try {
  if (!existing) await mkdir(out, { recursive: true });
  await server?.listen();
  const browser = await chromium.launch({
    executablePath: chrome,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
  });
  try {
    const page = await browser.newPage();
    const timings = existing ? null : await capture(page);
    if (score || existing) {
      await page.goto("about:blank");
      const names = timings ? [...timings.keys()] : (await readdir(out)).filter(s => /\.jpe?g$/i.test(s)).sort();
      const rows = [];
      for (const name of names) {
        const src = (await readFile(join(out, name))).toString("base64");
        const stats = await page.evaluate(inspect, "data:image/jpeg;base64," + src);
        rows.push({ name, frameP95Ms: timings?.get(name) ?? null, ...stats });
      }
      const json = JSON.stringify(rows, null, 2);
      if (existing) console.log(json);
      else {
        await writeFile(join(out, "scores.json"), json + "\n");
        console.table(rows);
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
}
if (!existing) console.log(out);
