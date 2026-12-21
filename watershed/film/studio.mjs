import { chromium } from "playwright-core";
import { createServer } from "vite";
import { homedir } from "node:os";
import { join } from "node:path";

export const shapes = [
  { name: "watershed", width: 1280, height: 720 },
  { name: "watershed-tall", width: 540, height: 960 },
];

export async function studio(run) {
  const server = await createServer({ server: { host: "127.0.0.1", port: 5274, strictPort: true }, appType: "mpa" });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROME || join(homedir(), "Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
      args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
    });
    await run(browser, server.resolvedUrls.local[0]);
  } finally {
    await browser?.close();
    await server.close();
  }
}

export async function openFilm(browser, url, { width, height }, deviceScaleFactor = 2) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor, reducedMotion: "no-preference" });
  page.on("console", msg => { if (msg.type() === "error") console.error(msg.text()); });
  page.on("pageerror", console.error);
  await page.goto(url + "film.html?step", { timeout: 120000 });
  await page.waitForFunction(() => window.film, null, { timeout: 120000 });
  return page;
}
