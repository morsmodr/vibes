// From watershed/: node --experimental-strip-types metrics/postcards.ts [output directory]
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const out = resolve(process.argv[2] ?? join(tmpdir(), "watershed-postcards"));
await mkdir(out, { recursive: true });
const base = "http://localhost:5192";
const chrome = `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const running = await fetch(base + "/look.html").then(r => r.ok, () => false);
const server = running ? null : await createServer({ server: { port: 5192, strictPort: true } });
try {
  await server?.listen();
  const browser = await chromium.launch({
    executablePath: chrome,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const seed of [42, 777, 5]) {
        for (const rain of [0, 1]) {
          await page.goto(`${base}/look.html?seed=${seed}&rain=${rain}&still`);
          await page.waitForSelector("html[data-ready]", { state: "attached" });
          await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
          if (errors.length) throw new Error(errors.join("\n"));
          const name = `${seed}-${rain ? "storm" : "dry"}-${width}x${height}.jpg`;
          await page.screenshot({ path: join(out, name), quality: 94 });
          console.log(name);
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
}
console.log(out);
