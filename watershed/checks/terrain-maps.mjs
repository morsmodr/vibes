// node --experimental-strip-types checks/terrain-maps.mjs [--gl]
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { CHROME, GPU_ARGS } from "../metrics/chrome.ts";

const server = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false }, logLevel: "error" });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.CHROME || CHROME,
    args: [...GPU_ARGS, "--enable-unsafe-webgpu"],
  });
  for (const landscape of ["basin", "alpine"]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => {
      console.error(error);
      errors.push(error);
    });
    const backend = process.argv.includes("--gl") ? "&cpu" : "";
    await page.goto(
      server.resolvedUrls.local[0] +
        "checks/terrain-maps.html?detail=balanced&seed=42&landscape=" +
        landscape +
        backend,
    );
    await page.waitForFunction(() => window.results, null, { timeout: 60000 });
    const results = await page.evaluate(() => window.results);
    console.log(landscape, results);
    if (
      errors.length ||
      Object.values(results)
        .flat()
        .some((score) => !Number.isFinite(score) || score > 0.35)
    )
      process.exitCode = 1;
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
