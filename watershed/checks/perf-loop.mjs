// Permanent performance & visual fidelity hill-climbing harness for Watershed.
// Always run via film/high-water/lock.py to serialize GPU access with visual research.
//
// Usage:
//   python3 film/high-water/lock.py node --experimental-strip-types checks/perf-loop.mjs <out-dir> [options]
//
// Options:
//   --modes=cinematic,performance   Presets to test (default: cinematic,performance)
//   --scenes=alpine,basin           Landscapes to test (default: alpine,basin)
//   --views=wide,bank,phone         Views per scene (default: wide,bank,phone)
//   --isolate                       Hide each major object to attribute GPU cost
//   --orbit                         Measure moving orbit GPU cost & shimmer
//   --play                          Run ordinary adaptive gameplay cadence & startup test (no ?gpu-time)
//   --equal-res                     Also test Performance at full 1600x900 native res
//   --ref=<dir>                     Compare against saved Cinematic reference PNGs in <dir>
//   --webgl2                        Also smoke-test WebGL2 fallback (?cpu)
//   --port=5198                     Vite preview port (default: 0 = ephemeral)
//   --label=baseline                Label recorded in report.json

import { chromium } from "playwright-core";
import { preview } from "vite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import os from "node:os";
import { CHROME, GPU_ARGS } from "../metrics/chrome.ts";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
};
const has = (name) => args.includes(`--${name}`);
const positional = args.filter((a) => !a.startsWith("--"));
const outDir = resolve(positional[0] || join(os.tmpdir(), "watershed-perf-run"));
mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, "views"), { recursive: true });

const modes = flag("modes", "cinematic,performance").split(",").filter(Boolean);
const sceneNames = flag("scenes", "alpine,basin").split(",").filter(Boolean);
const viewNames = flag("views", "wide,bank,phone").split(",").filter(Boolean);
const isolate = has("isolate");
const doOrbit = has("orbit");
const doPlay = has("play");
const equalRes = has("equal-res");
const doWebGL2 = has("webgl2");
const refDir = flag("ref", null);
const label = flag("label", "run");
const port = Number(flag("port", "0"));

// Versioned scene definitions matching quality-010 controls.
const SCENES = {
  alpine: {
    name: "alpine",
    landscape: "alpine",
    seed: 20280403,
    site: 115940,
    raised: [2],
    views: {
      wide: { width: 1600, height: 900, t: 1.5 },
      bank: { width: 1600, height: 900, t: 4.5 },
      phone: { width: 390, height: 844, t: 1.5 },
    },
  },
  basin: {
    name: "basin",
    landscape: "basin",
    seed: 7668520166,
    site: 126078,
    raised: [0],
    views: {
      wide: { width: 1600, height: 900, t: 19.8 },
      bank: { width: 1600, height: 900, t: 25.0 },
      phone: { width: 390, height: 844, t: 19.8 },
    },
  },
};

function gitSha() {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
}

function percentile(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  if (!s.length) return 0;
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

// Camera rail copied verbatim from src/view/film-live/camera.ts so poses are versioned and identical.
const CAMERA_SCRIPT = `
window.__directCamera = function(camera, controls, t, basin) {
  const tall = camera.aspect < 1;
  const smooth = (u) => u * u * (3 - 2 * u);
  function along([a,b,c,d], u) {
    const v = 1-u;
    const axis = (i) => a[i]*v*v*v + 3*b[i]*v*v*u + 3*c[i]*v*u*u + d[i]*u*u*u;
    return [axis(0),axis(1),axis(2)];
  }
  function move(from, to, eye, gaze, wide, portrait, widen = 0, settle = 0) {
    const phase = Math.min(1, Math.max(0, (t-from)/(to-from)));
    const u = phase + settle * phase**2 * (1-phase);
    const e = along(eye, u), g = along(gaze, u);
    camera.position.set(e[0], e[1], e[2]);
    controls.target.set(g[0], g[1], g[2]);
    camera.fov = (tall ? portrait : wide) + widen * smooth(u);
    camera.clearViewOffset();
    camera.lookAt(g[0], g[1], g[2]);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    controls.update();
  }
  if (!basin && t < 3) {
    move(-0.5, 3, tall
      ? [[31,155,227],[39,141,217],[47,125,196],[49,112,181]]
      : [[50,139,246],[42,133,238],[28,112,223],[24,99,208]],
      tall ? [[26,14,29],[28,14,29],[34,12,33],[37,12,34]]
           : [[2,14,36],[3,14,37],[11,12,40],[17,11,43]], 46, 57, -1);
  } else if (!basin && t < 5.5) {
    move(3, 5.5, [[9,20,60],[7,21,53],[9,25,42],[13,26,36]],
      [[36,5,45],[37,5,46],[38,4,49],[39,4,50]], 40, 58, 5);
  } else if (basin && t < 20.7) {
    move(17.5, 20.7, tall
      ? [[-14,108,186],[-11,105,182],[8,87,155],[12,74,140]]
      : [[-33,104,187],[-28,102,184],[2,84,159],[15,70,141]],
      [[-11,16,12],[-11,16,12],[-10,15,18],[-6,12,22]], 44, 57, 1);
  } else if (basin && t < 28.5) {
    move(23.5, 28.5, [[17,18,94],[10,12,69],[-4,58,44],[-5.5,60,41]],
      [[12,3,66],[8,4,47],[-10,5,20],[-10,5,19]], 45, 58, 1, .45);
  }
};
`;

// In-browser image comparison: RGB MAE, upper/lower/edge MAE, % > 8, plus Oklab perceptual Delta-E & multi-scale FLIP proxy.
const COMPARE_FN = async ([aB64, bB64]) => {
  async function decode(data) {
    const img = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, d: ctx.getImageData(0, 0, img.width, img.height).data };
  }
  const A = await decode(aB64);
  const B = await decode(bB64);
  const w = A.w, h = A.h, n = w * h;
  const p = A.d, q = B.d;
  const upperEnd = Math.floor(h * 0.44);
  const lowerStart = Math.floor(h * 0.68);
  let rgbSum = 0, upperSum = 0, upperN = 0, lowerSum = 0, lowerN = 0, edgeSum = 0, edgeN = 0;
  let over8 = 0, maxDiff = 0;
  // Oklab perceptual error (approximating FLIP color + luminance-edge sensitivity)
  const s2l = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    s2l[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  function rgbToOklab(r8, g8, b8) {
    const r = s2l[r8], g = s2l[g8], b = s2l[b8];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
  }
  let percSum = 0, percSq = 0, percOver01 = 0;
  const lumA = new Float32Array(n), lumB = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x, i = idx * 4;
      const dr = Math.abs(p[i] - q[i]), dg = Math.abs(p[i + 1] - q[i + 1]), db = Math.abs(p[i + 2] - q[i + 2]);
      const avg = (dr + dg + db) / 3;
      const mx = Math.max(dr, dg, db);
      rgbSum += avg;
      if (y < upperEnd) { upperSum += avg; upperN++; }
      if (y >= lowerStart) { lowerSum += avg; lowerN++; }
      if (mx > 8) over8++;
      if (mx > maxDiff) maxDiff = mx;
      lumA[idx] = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      lumB[idx] = 0.2126 * q[i] + 0.7152 * q[i + 1] + 0.0722 * q[i + 2];
      if (x > 0) {
        const gA = Math.abs(lumA[idx] - lumA[idx - 1]);
        const gB = Math.abs(lumB[idx] - lumB[idx - 1]);
        edgeSum += Math.abs(gA - gB);
        edgeN++;
      }
      // Subsample Oklab + edge perceptual metric on full pixels (fast in V8)
      const [L1, a1, b1] = rgbToOklab(p[i], p[i + 1], p[i + 2]);
      const [L2, a2, b2] = rgbToOklab(q[i], q[i + 1], q[i + 2]);
      const dE = Math.sqrt((L1 - L2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
      // Map Oklab distance into [0,1] FLIP-like perceptual range (0.25 Oklab ~ large visible difference)
      const flip = Math.min(1, dE * 2.5);
      percSum += flip;
      percSq += flip * flip;
      if (flip > 0.1) percOver01++;
    }
  }
  return {
    rgb: +(rgbSum / n).toFixed(3),
    upper: +(upperSum / upperN).toFixed(3),
    lower: +(lowerSum / lowerN).toFixed(3),
    edge: +(edgeSum / edgeN).toFixed(3),
    over8Pct: +((over8 / n) * 100).toFixed(3),
    maxDiff,
    flipMean: +(percSum / n).toFixed(4),
    flipRms: +Math.sqrt(percSq / n).toFixed(4),
    flipOver01Pct: +((percOver01 / n) * 100).toFixed(3),
  };
};

// Temporal shimmer metric between consecutive tiny orbit screenshots.
const SHIMMER_FN = async ([aB64, bB64]) => {
  async function decode(data) {
    const img = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, d: ctx.getImageData(0, 0, img.width, img.height).data };
  }
  const A = await decode(aB64), B = await decode(bB64);
  const w = A.w, h = A.h, p = A.d, q = B.d;
  let highDelta = 0, lapDiffSum = 0, n = w * h;
  // Measure high-frequency local contrast flicker (Laplacian energy change + pixels jumping > 20 levels)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const d = (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2])) / 3;
      if (d > 20) highDelta++;
      // Horizontal + vertical 2nd difference on green channel (captures 1-px grass/glint sparkle)
      const gA = Math.abs(4 * p[i + 1] - p[i - 3] - p[i + 5] - p[i - w * 4 + 1] - p[i + w * 4 + 1]);
      const gB = Math.abs(4 * q[i + 1] - q[i - 3] - q[i + 5] - q[i - w * 4 + 1] - q[i + w * 4 + 1]);
      lapDiffSum += Math.abs(gA - gB);
    }
  }
  return {
    panDeltaPct: +((highDelta / n) * 100).toFixed(4),
    hfEnergyDelta: +(lapDiffSum / n).toFixed(3),
  };
};

// Run fenced GPU timing: 4 groups of 8 draws with GPU queue fence per group, plus timestamp query median.
async function measureFenced(page, groups = 4, drawsPerGroup = 8) {
  return page.evaluate(async ([groups, drawsPerGroup]) => {
    const { renderer, scene, camera } = watershed.stage;
    const alloc = scene.userData.allocation;
    const ctx = renderer.getContext();
    const device = ctx.getConfiguration?.()?.device;
    // Warmup 6 draws
    for (let i = 0; i < 6; i++) {
      alloc?.frame(camera, scene.userData.fullDetail);
      renderer.render(scene, camera);
    }
    if (device) await device.queue.onSubmittedWorkDone();

    // Single-frame GPU timestamp query sample after warmup
    renderer.info.autoReset = false;
    renderer.info.reset();
    alloc?.frame(camera, scene.userData.fullDetail);
    renderer.render(scene, camera);
    const drawCalls = renderer.info.render.drawCalls;
    const triangles = renderer.info.render.triangles;
    await renderer.resolveTimestampsAsync("render");
    const tsMs = watershed.gpuMs ? +watershed.gpuMs.toFixed(3) : null;
    renderer.info.autoReset = true;

    const wallSamples = [];
    const cpuSamples = [];
    for (let g = 0; g < groups; g++) {
      const t0 = performance.now();
      let cpuSum = 0;
      for (let k = 0; k < drawsPerGroup; k++) {
        const c0 = performance.now();
        alloc?.frame(camera, scene.userData.fullDetail);
        renderer.render(scene, camera);
        cpuSum += performance.now() - c0;
      }
      if (device) await device.queue.onSubmittedWorkDone();
      const t1 = performance.now();
      wallSamples.push((t1 - t0) / drawsPerGroup);
      cpuSamples.push(cpuSum / drawsPerGroup);
    }
    wallSamples.sort((a, b) => a - b);
    cpuSamples.sort((a, b) => a - b);
    const canvas = document.querySelector("#view");
    return {
      wallMs: +wallSamples[wallSamples.length >> 1].toFixed(3),
      wallAll: wallSamples.map((v) => +v.toFixed(3)),
      tsMs,
      cpuMs: +cpuSamples[cpuSamples.length >> 1].toFixed(3),
      buffer: [canvas.width, canvas.height],
      drawCalls,
      triangles,
      heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    };
  }, [groups, drawsPerGroup]);
}

// Read indirect draw counts from Allocation when active.
async function readAllocationCounts(page) {
  return page.evaluate(async () => {
    const { renderer, scene } = watershed.stage;
    const alloc = scene.userData.allocation;
    if (!alloc) return null;
    const out = {};
    for (const { name, args, slot, per, most } of alloc.counts) {
      const words = new Uint32Array(await renderer.getArrayBufferAsync(args));
      const row = out[name] ?? { drawn: 0, most: 0 };
      row.drawn += Math.round(words[slot] * per);
      row.most += Math.round(most);
      out[name] = row;
    }
    return out;
  });
}

// Attribute GPU cost by hiding each distinct object category in turn.
async function measureIsolation(page, baseWallMs) {
  const groups = await page.evaluate(() => {
    const { scene } = watershed.stage;
    const cats = new Map();
    scene.children.forEach((o, i) => {
      if (!o.visible) return;
      let label = o.name || o.type;
      if (!o.name && o.isMesh) {
        if (o.geometry?.hasAttribute?.("shoulder")) label = "Surveyed Land";
        else if (o.geometry?.attributes?.position?.count > 40000 && o.material?.transparent) label = "Water";
        else if (o.geometry?.hasAttribute?.("exposure") && !o.geometry?.hasAttribute?.("shoulder")) label = "Ranges";
        else if (o.renderOrder === 1000) label = "Sky Dome";
      }
      if (o.name === "Interior detail" && o.isInstancedMesh) {
        label = o.userData.blades ? "Grass (Interior)" : o.instanceMatrix.count > 10000 ? "Rock Chips" : "Rock Blocks";
      }
      if (o.isGroup) label = "Homes/Farms/Dams";
      const list = cats.get(label) ?? [];
      list.push(i);
      cats.set(label, list);
    });
    return [...cats.entries()].map(([name, indices]) => ({ name, indices }));
  });

  const saved = {};
  // Paired (visible -> hidden) measurements cancel out thermal clock drift!
  for (const { name, indices } of groups) {
    if (name === "HemisphereLight" || name === "DirectionalLight" || name === "Valley return" || name === "Land shadow") continue;
    const vis = await measureFenced(page, 2, 4);
    await page.evaluate((idxs) => {
      const { scene } = watershed.stage;
      for (const i of idxs) scene.children[i].visible = false;
    }, indices);
    const hid = await measureFenced(page, 2, 4);
    await page.evaluate((idxs) => {
      const { scene } = watershed.stage;
      for (const i of idxs) scene.children[i].visible = true;
    }, indices);
    saved[name] = +(vis.wallMs - hid.wallMs).toFixed(3);
  }
  void baseWallMs;
  return saved;
}

const server = await preview({ logLevel: "error", preview: { host: "127.0.0.1", port } });
const baseUrl = server.resolvedUrls.local[0];
const report = {
  label,
  timestamp: new Date().toISOString(),
  sha: gitSha(),
  host: { cpus: os.cpus().length, loadStart: os.loadavg().map((x) => +x.toFixed(2)), platform: os.platform(), arch: os.arch() },
  views: {},
  orbit: {},
  play: {},
  webgl2: {},
};

const browser = await chromium.launch({
  executablePath: CHROME,
  args: [...GPU_ARGS, "--enable-unsafe-webgpu"],
});

try {
  // Store PNG buffers in memory for cross-mode comparison (against Cinematic).
  const cinematicPngs = new Map();

  for (const sceneKey of sceneNames) {
    const sc = SCENES[sceneKey];
    for (const viewKey of viewNames) {
      const v = sc.views[viewKey];
      const pairKey = `${sc.seed}-${viewKey}`;
      report.views[pairKey] = {};

      // Build ordered list of configurations to run for this (scene, view).
      const configs = [];
      for (const mode of modes) {
        if (mode === "performance") {
          // WebGPU Performance starts at native 1.0x (up to 1.44M px) since 7140c9e.
          configs.push({ id: "performance", quality: "performance", scale: 1.0 });
          if (equalRes && v.width * v.height > 850_000) {
            configs.push({ id: "performance-086", quality: "performance", scale: 0.86 });
          }
        } else {
          configs.push({ id: mode, quality: mode, scale: 1.0 });
        }
      }

      for (const cfg of configs) {
        const page = await browser.newPage({
          viewport: { width: v.width, height: v.height },
          deviceScaleFactor: 1,
          reducedMotion: "reduce",
        });
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(CAMERA_SCRIPT);
        const url = `${baseUrl}?seed=${sc.seed}&landscape=${sc.landscape}&quality=${cfg.quality}&gpu-time`;
        const tNav = performance.now();
        await page.goto(url, { timeout: 90000 });
        await page.waitForFunction(() => window.watershed?.stage && document.documentElement.dataset.landed === "true", null, { timeout: 90000 });
        const coldInputMs = Math.round(performance.now() - tNav);

        // Wait for land tile workers to finish whenever GPU allocation is active so steady state is measured.
        await page.waitForFunction(() => !watershed.stage.scene.userData.allocation || watershed.stage.scene.userData.allocation.land.side > 0, null, { timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(400);

        // Select the versioned site & raised homes (e.detail===0 triggers pick directly), then wait 2 frames to settle.
        await page.evaluate(([siteId, raisedHomes]) => {
          const s = document.querySelector(`button[data-kind="site"][data-key="${siteId}"]`);
          if (s) s.click();
          for (const h of raisedHomes) {
            const b = document.querySelector(`button[data-kind="home"][data-key="${h}"]`);
            if (b) b.click();
          }
        }, [sc.site, sc.raised]);
        await page.waitForTimeout(250);

        // Position camera and hide HUD for pure visual & GPU comparison.
        await page.evaluate(async ([scale, t, isBasin]) => {
          const { renderer, camera, controls } = watershed.stage;
          // Stop animation loop so our fenced draws control every frame cleanly without racing rAF.
          renderer.setAnimationLoop(null);
          if (scale !== 1.0) {
            renderer.setPixelRatio(scale);
            renderer.setSize(innerWidth, innerHeight, false);
          }
          // Hide HUD overlay for pure scene fidelity comparison
          const hud = document.getElementById("hud");
          const targets = document.getElementById("targets");
          if (hud) hud.style.display = "none";
          if (targets) targets.style.display = "none";
          window.__directCamera(camera, controls, t, isBasin);
        }, [cfg.scale, v.t, sc.landscape === "basin"]);

        const metrics = await measureFenced(page, 4, 8);
        const allocCounts = await readAllocationCounts(page);
        let iso = undefined;
        if (isolate && (cfg.id === "cinematic" || cfg.id === "performance" || cfg.id === "performance-native")) {
          iso = await measureIsolation(page, metrics.wallMs);
        }

        // Capture screenshot after fenced draws
        const png = await page.screenshot();
        const pngPath = join(outDir, "views", `${cfg.id}-${pairKey}.png`);
        writeFileSync(pngPath, png);
        const hash = sha256(png);
        if (cfg.id === "cinematic") cinematicPngs.set(pairKey, png);

        // Compare against Cinematic reference (either from this run or --ref)
        let diff = null;
        let refPng = refDir
          ? (existsSync(join(refDir, "views", `cinematic-${pairKey}.png`)) ? readFileSync(join(refDir, "views", `cinematic-${pairKey}.png`)) : null)
          : null;
        if (!refPng) refPng = cinematicPngs.get(pairKey);
        if (refPng && (cfg.id !== "cinematic" || refDir)) {
          diff = await page.evaluate(COMPARE_FN, [png.toString("base64"), refPng.toString("base64")]);
        }

        // Optional moving orbit & shimmer check (advances camera every draw so compute runs each frame)
        if (doOrbit && viewKey !== "phone") {
          const orbitFrames = [];
          const orbitTimes = [];
          for (let step = 0; step < 6; step++) {
            const wallMs = await page.evaluate(async () => {
              const { renderer, scene, camera, controls } = watershed.stage;
              const alloc = scene.userData.allocation;
              const device = renderer.getContext().getConfiguration?.()?.device;
              const stepCam = (ang) => {
                const off = camera.position.clone().sub(controls.target);
                const cos = Math.cos(ang), sin = Math.sin(ang);
                camera.position.set(controls.target.x + off.x * cos - off.z * sin, camera.position.y, controls.target.z + off.x * sin + off.z * cos);
                camera.lookAt(controls.target);
                camera.updateMatrixWorld(true);
                controls.update();
              };
              if (device) await device.queue.onSubmittedWorkDone();
              const t0 = performance.now();
              const draws = 4;
              for (let k = 0; k < draws; k++) {
                stepCam(0.002);
                alloc?.frame(camera, scene.userData.fullDetail);
                renderer.render(scene, camera);
              }
              if (device) await device.queue.onSubmittedWorkDone();
              return (performance.now() - t0) / draws;
            });
            orbitTimes.push(wallMs);
            orbitFrames.push(await page.screenshot());
          }
          const shimmers = [];
          for (let s = 1; s < orbitFrames.length; s++) {
            shimmers.push(await page.evaluate(SHIMMER_FN, [orbitFrames[s - 1].toString("base64"), orbitFrames[s].toString("base64")]));
          }
          report.orbit[`${cfg.id}-${pairKey}`] = {
            medianMs: +median(orbitTimes).toFixed(3),
            maxMs: +Math.max(...orbitTimes).toFixed(3),
            maxPanDeltaPct: +Math.max(...shimmers.map((x) => x.panDeltaPct)).toFixed(4),
            meanHfEnergyDelta: +(shimmers.reduce((a, b) => a + b.hfEnergyDelta, 0) / shimmers.length).toFixed(3),
          };
        }

        const landBuild = await page.evaluate(() => {
          const l = watershed.stage.scene.userData.allocation?.land;
          return l?.ms ? { ms: Math.round(l.ms), workers: l.workers } : null;
        });

        const entry = {
          backend: await page.evaluate(() => watershed.renderer),
          quality: cfg.quality,
          ...metrics,
          coldInputMs,
          landBuild,
          allocCounts,
          iso,
          diff,
          sha256: hash,
          errors,
        };
        report.views[pairKey][cfg.id] = entry;
        console.log(
          `${pairKey.padEnd(18)} ${cfg.id.padEnd(19)} ${String(metrics.buffer.join("x")).padEnd(10)} ` +
          `wall=${metrics.wallMs.toFixed(2)}ms ts=${metrics.tsMs ?? "-"}ms cpu=${metrics.cpuMs.toFixed(2)}ms ` +
          `heap=${metrics.heapMB ?? "-"}MB` +
          (diff ? ` | vsC: rgb=${diff.rgb} edge=${diff.edge} flip=${diff.flipMean}` : "")
        );
        if (iso) {
          const top = Object.entries(iso).sort((a, b) => b[1] - a[1]);
          console.log("   cost attribution (ms saved when hidden):", top.map(([k, v]) => `${k}=${v}`).join(", "));
        }
        await page.close();
      }
    }
  }

  // Ordinary adaptive gameplay cadence check (NO ?gpu-time! Real rAF, adaptive resolution, full year or 25s slice)
  if (doPlay) {
    for (const sceneKey of sceneNames) {
      const sc = SCENES[sceneKey];
      for (const mode of modes) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(() => {
          const samples = [];
          const sizes = new Set();
          let last = 0;
          function tick(t) {
            const g = window.watershed?.game;
            if (g?.mode === "playing") {
              if (last) samples.push(t - last);
              last = t;
              const c = document.querySelector("#view");
              if (c) sizes.add(`${c.width}x${c.height}`);
            }
            requestAnimationFrame(tick);
          }
          window.__playTiming = { samples, sizes };
          requestAnimationFrame(tick);
        });
        const t0 = performance.now();
        await page.goto(`${baseUrl}?seed=${sc.seed}&landscape=${sc.landscape}&quality=${mode}`, { timeout: 90000 });
        await page.waitForFunction(() => window.watershed?.game && document.documentElement.dataset.landed === "true", null, { timeout: 90000 });
        const startupMs = Math.round(performance.now() - t0);
        // Select versioned site & raised homes, start year, play through autumn gate release!
        await page.evaluate(([siteId, raisedHomes]) => {
          document.querySelector(`button[data-kind="site"][data-key="${siteId}"]`)?.click();
          for (const h of raisedHomes) document.querySelector(`button[data-kind="home"][data-key="${h}"]`)?.click();
        }, [sc.site, sc.raised]);
        await page.waitForTimeout(150);
        await page.locator("#begin").click();
        await page.waitForFunction(() => watershed.game?.ended === true, null, { timeout: 120000 });
        const stats = await page.evaluate(() => {
          const { samples, sizes } = window.__playTiming;
          return {
            result: watershed.game.result,
            samples,
            sizes: [...sizes],
            backend: watershed.renderer,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
            inputMark: Math.round(performance.getEntriesByName("watershed-input")[0]?.startTime ?? 0),
          };
        });
        const p50 = +percentile(stats.samples, 0.5).toFixed(2);
        const p95 = +percentile(stats.samples, 0.95).toFixed(2);
        const p99 = +percentile(stats.samples, 0.99).toFixed(2);
        const slow20 = stats.samples.filter((x) => x > 20).length;
        const slow25 = stats.samples.filter((x) => x > 25).length;
        const avgFps = +(1000 / (stats.samples.reduce((a, b) => a + b, 0) / Math.max(1, stats.samples.length))).toFixed(2);
        report.play[`${sc.seed}-${mode}`] = {
          backend: stats.backend,
          startupMs,
          inputMark: stats.inputMark,
          frames: stats.samples.length,
          avgFps,
          p50,
          p95,
          p99,
          slow20,
          slow25,
          sizes: stats.sizes,
          heapMB: stats.heapMB,
          result: stats.result,
          errors,
        };
        console.log(
          `PLAY ${sc.seed}-${mode}: fps=${avgFps} p50=${p50} p95=${p95} p99=${p99} slow>25ms=${slow25} ` +
          `sizes=${stats.sizes.join(",")} heap=${stats.heapMB}MB homes=${stats.result.homesSaved} harvest=${stats.result.harvest.toFixed(1)}`
        );
        await page.close();
      }
    }
  }

  // Optional WebGL2 fallback smoke check
  if (doWebGL2) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${baseUrl}?seed=20280403&landscape=alpine&cpu`, { timeout: 90000 });
    await page.waitForFunction(() => window.watershed?.game && document.documentElement.dataset.landed === "true", null, { timeout: 90000 });
    await page.waitForTimeout(500);
    const info = await page.evaluate(() => ({
      backend: watershed.renderer,
      quality: watershed.quality,
      buffer: [document.querySelector("#view").width, document.querySelector("#view").height],
    }));
    report.webgl2 = { ...info, errors };
    console.log(`WEBGL2 fallback: backend=${info.backend} mode=${info.quality.mode} buffer=${info.buffer.join("x")} errors=${errors.length}`);
    await page.close();
  }

  report.host.loadEnd = os.loadavg().map((x) => +x.toFixed(2));
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(`\nSaved report to ${join(outDir, "report.json")}`);
} finally {
  await browser.close();
  await server.close();
}
