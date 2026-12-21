// Run after npm run build. CHROME_PATH can select an installed Chromium.
// Each JSON line is one fresh browser process or a nearest-rank summary.
import { chromium } from "playwright-core";
import { preview } from "vite";

// GL_SEEDS=777,61345 checks for shader variants across new profiles.
// Use one landscape per invocation. Keep instrumentation out of normal runs.
const seeds = process.env.GL_SEEDS?.split(",").map(Number);
if (seeds && (!seeds.every(Number.isSafeInteger) || new Set(seeds).size < 2))
  throw Error("GL_SEEDS requires at least two distinct integer seeds");
const count = Number(process.argv[2] ?? (seeds ? 1 : 20));
if (!Number.isInteger(count) || count < 1) throw Error("Use a positive number of rounds");
const server = await preview({ logLevel: "error", preview: { host: "127.0.0.1", port: 0 } });
// Reproduce the narrow WebGL2 case with PHONE=1. This changes only
// the viewport and seed, and cannot predict a physical phone's GPU.
const phone = process.env.PHONE === "1";
// Hold only the Three renderer. The seed, simulation and survey worker
// still run at real speed. DELAY_MS is additional latency, not total time.
const delay = Number(process.env.DELAY_MS ?? 0);
if (!Number.isFinite(delay) || delay < 0) throw Error("Invalid DELAY_MS");
// CSS viewport and drawing-buffer density are independent variables.
const dpr = Number(process.env.DPR ?? 1);
if (!Number.isFinite(dpr) || dpr <= 0) throw Error("Invalid DPR");
const cases = seeds ? ["webgl2", "webgl2-record"] : ["webgpu", "webgl2", "webgpu-record", "webgl2-record"];
const results = [];

// Mean absolute channel change, in byte values, for consecutive captured
// frames. Includes camera travel. Retain the interval so missing frames
// cannot masquerade as a shader discontinuity. Decode only after landing.
async function compare(frames) {
  const canvas = new OffscreenCanvas(80, 50);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let previous, peak = 0, interval = 0;
  for (const { data, time } of frames) {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    ctx.drawImage(image, 0, 0, 80, 50);
    image.close();
    const pixels = ctx.getImageData(0, 5, 80, 40).data;
    if (previous) {
      let sum = 0;
      for (let j = 0; j < pixels.length; j++) sum += Math.abs(pixels[j] - previous.pixels[j]);
      const mean = sum / (80 * 40 * 3);
      if (mean > peak) { peak = mean; interval = time - previous.time; }
    }
    previous = { pixels, time };
  }
  return frames.length > 1 ? { peakChange: +peak.toFixed(2), changeInterval: Math.round(interval) } : {};
}

let reference;
async function trial(mode, seed) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
  });
  try {
    const page = await browser.newPage({ deviceScaleFactor: dpr, viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 } });
    // The title can be composited between game frames. Record actual
    // changes to camera distance separately from page presentations.
    await page.addInitScript(() => {
      const steps = window.cameraSteps = [];
      addEventListener("watershed-settling", () => {
        let last;
        function sample() {
          const distance = window.watershed?.view.distance;
          if (distance !== undefined && distance !== last) {
            steps.push([performance.now(), document.querySelector("#view").width]);
            last = distance;
          }
          if (!document.documentElement.dataset.landed) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      }, { once: true });
    });
    if (seeds) await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype;
      const submit = gl.shaderSource;
      const sources = new Set();
      // Snapshot at the same event in every run. The next game frame
      // prepares rain and may precede the end of tracing on a fast GPU.
      addEventListener("watershed-landed", () => {
        window.shaderSources = [...sources];
        gl.shaderSource = submit;
      }, { once: true });
      gl.shaderSource = function(shader, source) {
        sources.add(source);
        return submit.call(this, shader, source);
      };
    });
    let held = false;
    if (delay) await page.route(/\/assets\/three\.webgpu-.*\.js$/, async route => {
      held = true;
      await new Promise(resolve => setTimeout(resolve, delay));
      await route.continue();
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    const trace = [], frames = [];
    session.on("Tracing.dataCollected", ({ value }) => {
      for (const e of value) {
        if (["watershed-dawn", "Display::FrameDisplayed", "CommandBuffer::Flush", "RendererRasterWorker"].includes(e.name))
          trace.push({ name: e.name, t: e.ts / 1000, duration: (e.dur ?? 0) / 1000 });
      }
    });
    await session.send("Tracing.start", {
      categories: "viz,cc,gpu,benchmark,blink.user_timing,disabled-by-default-gpu.service",
      transferMode: "ReportEvents",
    });
    const recording = mode.endsWith("-record");
    if (recording) {
      session.on("Page.screencastFrame", e => {
        frames.push({ time: e.metadata.timestamp * 1000, data: e.data });
        void session.send("Page.screencastFrameAck", { sessionId: e.sessionId }).catch(() => {});
      });
      await session.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 896 });
    }
    const cpu = mode.startsWith("webgl2") ? "&cpu" : "";
    const landscape = phone ? "" : "&landscape=basin";
    await page.goto(server.resolvedUrls.local[0] + "?seed=" + seed + landscape + cpu, { timeout: 90000 });
    await page.waitForFunction(() => document.documentElement.dataset.landed, null, { timeout: 90000 });
    const { start, marks, renderer, paint, steps, snapshots } = await page.evaluate(() => ({
      snapshots: performance.getEntriesByName("watershed-terrain").length,
      steps: window.cameraSteps,
      paint: performance.getEntriesByName("first-paint")[0]?.startTime,
      start: performance.timeOrigin, renderer: window.watershed.renderer,
      marks: Object.fromEntries(performance.getEntriesByType("mark")
        .filter(e => e.name.startsWith("watershed-")).map(e => [e.name.slice(10), e.startTime])),
    }));
    if (snapshots !== 1) throw Error(`Expected one ground preview, got ${snapshots}`);
    if (delay && !held) throw Error("Renderer request not found. Check the production chunk name.");
    if (renderer !== mode.split("-")[0]) throw Error("Unexpected backend " + renderer);
    const complete = new Promise(resolve => session.once("Tracing.tracingComplete", resolve));
    await session.send("Tracing.end");
    await complete;
    if (recording) await session.send("Page.stopScreencast");
    if (seeds) {
      const sources = await page.evaluate(() => window.shaderSources);
      if (!sources.length) throw Error("No WebGL shaders captured");
      reference ??= new Set(sources);
      if (sources.length !== reference.size || sources.some(source => !reference.has(source)))
        throw Error("WebGL shader sources changed on seed " + seed);
    }
    const origin = trace.find(e => e.name === "watershed-dawn").t - marks.dawn;
    const visible = trace.filter(e => e.t >= origin + marks.sky && e.t <= origin + marks.landed);
    const displayed = visible.filter(e => e.name === "Display::FrameDisplayed").map(e => e.t - origin).sort((a,b) => a-b);
    if (displayed.length < 2 || !marks.input) throw Error("Missing presentation or input marks");
    const gaps = displayed.slice(1).map((t,i) => t - displayed[i]);
    const flush = visible.filter(e => e.name === "CommandBuffer::Flush");
    if (!flush.length) throw Error("Missing GPU trace");
    // Include the interval straddling the first full scene even if
    // there were no intermediate presentation events during the stall.
    const overlaps = (a, b) => a <= marks.live && b >= marks.submitting;
    const firstGaps = gaps.filter((_, i) => overlaps(displayed[i], displayed[i+1]));
    const firstFlush = flush.filter(e => overlaps(e.t-origin, e.t-origin+e.duration));
    // Count the intervals on both sides of the cloud transfer. The
    // display trace may include pre-paint swaps from the empty page.
    const cloudEnd = Math.max(marks.dawn + 300, (marks.clouds ?? marks.dawn) + 125);
    const cloudGaps = gaps.filter((_, i) => displayed[i+1] >= (paint ?? marks.sky) && displayed[i] <= cloudEnd);
    // Swaps may stop while the static title is the only content.
    // Keep the raw gap above, and separately measure actual motion.
    const moving = gaps.filter((_, i) => displayed[i] >= marks.clouds && displayed[i] <= marks.landed);
    const fade = gaps.filter((_, i) => displayed[i] >= marks.clouds && displayed[i] <= marks.clouds + 520);
    const raster = visible.filter(e => e.name === "RendererRasterWorker");
    const afterTransfer = raster.filter(e => e.t >= origin + marks.clouds && e.t < origin + marks.clouds + 125);
    // Include a gap straddling the handoff, even when the animation
    // callbacks on either side appeared to run on time.
    function peak(from, to) {
      const intervals = gaps.filter((_, i) => displayed[i+1] >= from && displayed[i] <= to);
      return intervals.length ? Math.round(Math.max(...intervals)) : null;
    }
    const camera = steps.filter(([t]) => t >= marks.flight && t <= marks.landed);
    const framesInGlide = [marks.flight, ...camera.map(([t]) => t), marks.landed];
    const intervals = framesInGlide.slice(1).map((t,i) => t - framesInGlide[i]);
    const arrivalRaster = raster.filter(e => e.t < origin + marks.flight + 400 &&
      e.t + e.duration > origin + marks.flight);
    const capture = frames.filter(f => f.time >= start + marks.sky && f.time <= start + marks.landed);
    const reveal = capture.filter(f => Math.abs(f.time - start - marks.flight - 200) < 450);

    return {
      mode, ...(seeds && { seed, shaderCount: reference.size }),
      terrain: Math.round(marks.terrain), water: Math.round(marks.water),
      waterToInputMs: Math.round(marks.input - marks.water),
      compileMs: Math.round(marks.compiled - marks.compiling),
      submissionMs: Math.round(marks.live - marks.submitting),
      input: Math.round(marks.input), landed: Math.round(marks.landed),
      paint: paint == null ? null : Math.round(paint), clouds: marks.clouds ? Math.round(marks.clouds) : null,
      cloudGap: cloudGaps.length ? Math.round(Math.max(...cloudGaps)) : null,
      fadeGap: fade.length ? Math.round(Math.max(...fade)) : null,
      motionGap: moving.length ? Math.round(Math.max(...moving)) : null,
      cloudRaster: raster.length && marks.clouds ? +Math.max(0, ...afterTransfer.map(e => e.duration)).toFixed(2) : null,
      delay, approachGap: peak(marks.river, marks.submitting),
      dpr, glideGap: peak(marks.flight, marks.landed),
      cameraHz: Math.round(1000 * camera.length / (marks.landed - marks.flight)),
      cameraGap: Math.round(Math.max(...intervals)),
      glideResizes: camera.slice(1).filter(([, width], i) => width !== camera[i][1]).length,
      probeMs: marks.paced ? Math.round(marks.paced - marks.submitting) : 0,
      arrivalRaster: raster.length ? +Math.max(0, ...arrivalRaster.map(e => e.duration)).toFixed(2) : null,
      firstDrawWait: Math.round(marks.live - marks.submitted),
      firstDrawGap: firstGaps.length ? Math.round(Math.max(...firstGaps)) : null,
      firstDrawFlush: +Math.max(0, ...firstFlush.map(e => e.duration)).toFixed(2),
      displayGap: Math.round(Math.max(...gaps)),
      over50: gaps.filter(g => g > 50).length, over100: gaps.filter(g => g > 100).length,
      flush: +Math.max(...flush.map(e => e.duration)).toFixed(2),
      earlyFlush: +Math.max(0, ...flush.filter(e => e.t < origin + marks.compiling).map(e => e.duration)).toFixed(2),
      ...(recording && {
        captureGap: capture.length > 1 ? Math.round(Math.max(...capture.slice(1).map((f,i) => f.time - capture[i].time))) : null,
        revealSamples: reveal.length,
        ...await page.evaluate(compare, reveal),
      }),
    };
  } finally { await browser.close(); }
}

try {
  // Rotate the order so no mode always runs first on a busy host.
  for (let round = 0; round < count; round++) {
    for (let j = 0; j < cases.length; j++) {
      for (const seed of seeds ?? [phone ? 5 : 777]) {
        const row = await trial(cases[(round + j) % cases.length], seed);
        results.push(row);
        console.log(JSON.stringify(row));
      }
    }
  }
  for (const mode of cases) {
    const rows = results.filter(row => row.mode === mode);
    const summary = { mode, count: rows.length };
    for (const key of new Set(rows.flatMap(row => Object.keys(row)))) {
      if (key === "mode" || key === "seed") continue;
      const sorted = rows.map(r => r[key]).filter(Number.isFinite).sort((a,b) => a-b);
      const n = sorted.length;
      if (n) summary[key] = { n, median: (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2,
        p95: sorted[Math.ceil(.95 * n)-1], worst: sorted[n-1] };
    }
    console.log(JSON.stringify(summary));
  }
} finally { await server.close(); }
