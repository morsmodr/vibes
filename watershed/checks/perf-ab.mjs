// Paired ABBA A/B benchmark comparing two production builds (control vs candidate)
// inside a single GPU lock session to eliminate thermal & host-load drift.
//
// Usage:
//   python3 film/high-water/lock.py node --experimental-strip-types checks/perf-ab.mjs <out-dir> \
//     --control=<dist-dir-A> --candidate=<dist-dir-B> [--modes=cinematic,performance] [--scenes=alpine,basin] [--views=wide,bank,phone] [--orbit] [--play] [--label=exp]

import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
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
const outDir = resolve(positional[0] || join(os.tmpdir(), "watershed-perf-ab"));
mkdirSync(join(outDir, "views"), { recursive: true });

const controlArg = flag("control", "");
if (!controlArg) {
  console.error("Missing required --control=<dist-dir> argument.");
  process.exit(1);
}
const controlDist = resolve(controlArg);
const candidateDist = resolve(flag("candidate", "dist"));
const modes = flag("modes", "cinematic,performance").split(",").filter(Boolean);
const sceneNames = flag("scenes", "alpine,basin").split(",").filter(Boolean);
const viewNames = flag("views", "wide,bank,phone").split(",").filter(Boolean);
const doOrbit = has("orbit");
const doPlay = has("play");
const doFresh = has("fresh");
const doWebgl2 = has("webgl2");
const skipPairs = has("no-pairs");
const equalRes = has("equal-res");
const ctrlPerfScale = Number(flag("ctrl-perf-scale", "1.0"));
const label = flag("label", "ab");

const FRESH_SEEDS = [
  { name: "alpine-weak1", landscape: "alpine", seed: 854564510, view: { width: 1600, height: 900, t: 1.5 } },
  { name: "alpine-weak2", landscape: "alpine", seed: 517543455, view: { width: 1600, height: 900, t: 1.5 } },
  { name: "basin-weak1", landscape: "basin", seed: 6100911202, view: { width: 1600, height: 900, t: 19.8 } },
  { name: "basin-weak2", landscape: "basin", seed: 4682670962, view: { width: 1600, height: 900, t: 19.8 } },
];

const SCENES = {
  alpine: {
    name: "alpine", landscape: "alpine", seed: 20280403, site: 115940, raised: [2],
    views: {
      wide: { width: 1600, height: 900, t: 1.5 },
      bank: { width: 1600, height: 900, t: 4.5 },
      phone: { width: 390, height: 844, t: 1.5 },
    },
  },
  basin: {
    name: "basin", landscape: "basin", seed: 7668520166, site: 126078, raised: [0],
    views: {
      wide: { width: 1600, height: 900, t: 19.8 },
      bank: { width: 1600, height: 900, t: 25.0 },
      phone: { width: 390, height: 844, t: 19.8 },
    },
  },
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function serveDir(dir) {
  return new Promise((ok) => {
    const srv = createServer((req, res) => {
      const clean = (req.url || "/").split("?")[0];
      const file = join(dir, clean === "/" ? "index.html" : clean);
      if (!existsSync(file) || statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
      createReadStream(file).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      ok({ url: `http://127.0.0.1:${addr.port}/`, close: () => new Promise((r) => srv.close(r)) });
    });
  });
}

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

const COMPARE_FN = async ([aB64, bB64]) => {
  async function decode(data) {
    const img = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
    const c = new OffscreenCanvas(img.width, img.height), ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, d: ctx.getImageData(0, 0, img.width, img.height).data };
  }
  const A = await decode(aB64), B = await decode(bB64);
  const w = A.w, h = A.h, n = w * h, p = A.d, q = B.d;
  const upperEnd = Math.floor(h * 0.44), lowerStart = Math.floor(h * 0.68);
  let rgbSum = 0, upperSum = 0, upperN = 0, lowerSum = 0, lowerN = 0, edgeSum = 0, edgeN = 0, over8 = 0, maxDiff = 0;
  const s2l = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const s = i / 255; s2l[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
  function oklab(r8, g8, b8) {
    const r = s2l[r8], g = s2l[g8], b = s2l[b8];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  let percSum = 0, percSq = 0, percOver01 = 0;
  const lumA = new Float32Array(n), lumB = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x, i = idx * 4;
      const dr = Math.abs(p[i] - q[i]), dg = Math.abs(p[i + 1] - q[i + 1]), db = Math.abs(p[i + 2] - q[i + 2]);
      const avg = (dr + dg + db) / 3, mx = Math.max(dr, dg, db);
      rgbSum += avg;
      if (y < upperEnd) { upperSum += avg; upperN++; }
      if (y >= lowerStart) { lowerSum += avg; lowerN++; }
      if (mx > 8) over8++;
      if (mx > maxDiff) maxDiff = mx;
      lumA[idx] = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      lumB[idx] = 0.2126 * q[i] + 0.7152 * q[i + 1] + 0.0722 * q[i + 2];
      if (x > 0) { edgeSum += Math.abs(Math.abs(lumA[idx] - lumA[idx - 1]) - Math.abs(lumB[idx] - lumB[idx - 1])); edgeN++; }
      const [L1, a1, b1] = oklab(p[i], p[i + 1], p[i + 2]);
      const [L2, a2, b2] = oklab(q[i], q[i + 1], q[i + 2]);
      const flip = Math.min(1, Math.sqrt((L1 - L2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2) * 2.5);
      percSum += flip; percSq += flip * flip; if (flip > 0.1) percOver01++;
    }
  }
  return {
    rgb: +(rgbSum / n).toFixed(3), upper: +(upperSum / upperN).toFixed(3), lower: +(lowerSum / lowerN).toFixed(3),
    edge: +(edgeSum / edgeN).toFixed(3), over8Pct: +((over8 / n) * 100).toFixed(3), maxDiff,
    flipMean: +(percSum / n).toFixed(4), flipRms: +Math.sqrt(percSq / n).toFixed(4), flipOver01Pct: +((percOver01 / n) * 100).toFixed(3),
  };
};

const SHIMMER_FN = async ([aB64, bB64]) => {
  async function decode(data) {
    const img = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
    const c = new OffscreenCanvas(img.width, img.height), ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, d: ctx.getImageData(0, 0, img.width, img.height).data };
  }
  const A = await decode(aB64), B = await decode(bB64);
  const w = A.w, h = A.h, p = A.d, q = B.d, n = w * h;
  let highDelta = 0, lapDiffSum = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const d = (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2])) / 3;
      if (d > 20) highDelta++;
      const gA = Math.abs(4 * p[i + 1] - p[i - 3] - p[i + 5] - p[i - w * 4 + 1] - p[i + w * 4 + 1]);
      const gB = Math.abs(4 * q[i + 1] - q[i - 3] - q[i + 5] - q[i - w * 4 + 1] - q[i + w * 4 + 1]);
      lapDiffSum += Math.abs(gA - gB);
    }
  }
  return { panDeltaPct: +((highDelta / n) * 100).toFixed(4), hfEnergyDelta: +(lapDiffSum / n).toFixed(3) };
};

async function measureGroup(page, draws = 8) {
  return page.evaluate(async (draws) => {
    const { renderer, scene, camera } = watershed.stage;
    const alloc = scene.userData.allocation;
    const device = renderer.getContext().getConfiguration?.()?.device;
    // 2 warmup draws
    for (let i = 0; i < 2; i++) { alloc?.frame(camera, scene.userData.fullDetail); renderer.render(scene, camera); }
    if (device) await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    let cpuSum = 0;
    for (let k = 0; k < draws; k++) {
      const c0 = performance.now();
      alloc?.frame(camera, scene.userData.fullDetail);
      renderer.render(scene, camera);
      cpuSum += performance.now() - c0;
    }
    if (device) await device.queue.onSubmittedWorkDone();
    const wallMs = (performance.now() - t0) / draws;
    const canvas = document.querySelector("#view");
    return { wallMs, cpuMs: cpuSum / draws, buffer: [canvas.width, canvas.height], heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null };
  }, draws);
}

async function openScenePage(browser, url, sc, v, quality, scale) {
  const page = await browser.newPage({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    const t = msg.type(), text = msg.text();
    if (t === "error" || (t === "warning" && /webgpu|wgsl|shader|pipeline|inter-stage|limit|compile|glsl/i.test(text))) {
      errors.push(`${t}: ${text}`);
    }
  });
  await page.addInitScript(CAMERA_SCRIPT);
  const t0 = performance.now();
  await page.goto(`${url}?seed=${sc.seed}&landscape=${sc.landscape}&quality=${quality}&gpu-time`, { timeout: 90000 });
  await page.waitForFunction(() => window.watershed?.stage && document.documentElement.dataset.landed === "true", null, { timeout: 90000 });
  const coldInputMs = Math.round(performance.now() - t0);
  await page.waitForFunction(() => !watershed.stage.scene.userData.allocation || watershed.stage.scene.userData.allocation.land.side > 0, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(250);
  await page.evaluate(([siteId, raisedHomes]) => {
    if (siteId != null) document.querySelector(`button[data-kind="site"][data-key="${siteId}"]`)?.click();
    for (const h of raisedHomes ?? []) document.querySelector(`button[data-kind="home"][data-key="${h}"]`)?.click();
  }, [sc.site ?? null, sc.raised ?? []]);
  await page.waitForTimeout(200);
  await page.evaluate(([scale, t, isBasin]) => {
    const { renderer, camera, controls } = watershed.stage;
    renderer.setAnimationLoop(null);
    if (scale !== 1.0) { renderer.setPixelRatio(scale); renderer.setSize(innerWidth, innerHeight, false); }
    const hud = document.getElementById("hud"), targets = document.getElementById("targets");
    if (hud) hud.style.display = "none";
    if (targets) targets.style.display = "none";
    window.__directCamera(camera, controls, t, isBasin);
  }, [scale, v.t, sc.landscape === "basin"]);
  // Warm up 4 draws + resolve alloc counts
  await measureGroup(page, 4);
  const info = await page.evaluate(async () => {
    const { renderer, scene } = watershed.stage;
    const alloc = scene.userData.allocation;
    let allocCounts = null;
    if (alloc) {
      allocCounts = {};
      for (const { name, args, slot, per, most } of alloc.counts) {
        const words = new Uint32Array(await renderer.getArrayBufferAsync(args));
        const row = allocCounts[name] ?? { drawn: 0, most: 0 };
        row.drawn += Math.round(words[slot] * per);
        row.most += Math.round(most);
        allocCounts[name] = row;
      }
    }
    const l = alloc?.land;
    return { landBuild: l?.ms ? { ms: Math.round(l.ms), workers: l.workers } : null, allocCounts };
  });
  return { page, coldInputMs, errors, ...info };
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

const srvCtrl = await serveDir(controlDist);
const srvCand = await serveDir(candidateDist);
const browser = await chromium.launch({ executablePath: CHROME, args: [...GPU_ARGS, "--enable-unsafe-webgpu"] });
const report = { label, timestamp: new Date().toISOString(), controlDist, candidateDist, host: { loadStart: os.loadavg().map((x) => +x.toFixed(2)) }, pairs: {}, fresh: {}, orbit: {}, play: {}, webgl2: {} };

try {
  // Store control Cinematic PNGs so Performance candidate is ALSO scored against Control Cinematic!
  const ctrlCinematicPng = new Map();

  for (const sceneKey of skipPairs ? [] : sceneNames) {
    const sc = SCENES[sceneKey];
    for (const viewKey of viewNames) {
      const v = sc.views[viewKey];
      const pairKey = `${sc.seed}-${viewKey}`;
      report.pairs[pairKey] = {};

      const modeList = [];
      for (const m of modes) {
        if (m === "performance") {
          const px = v.width * v.height;
          const cScale = px > 850_000 ? ctrlPerfScale : 1.0;
          modeList.push({ id: "performance", quality: "performance", ctrlScale: cScale, candScale: 1.0 });
          if (equalRes && px > 850_000 && cScale !== 1.0) {
            modeList.push({ id: "performance-eq", quality: "performance", ctrlScale: 1.0, candScale: 1.0 });
          }
        } else {
          modeList.push({ id: m, quality: m, ctrlScale: 1.0, candScale: 1.0 });
        }
      }

      for (const cfg of modeList) {
        // Open BOTH control and candidate tabs simultaneously and alternate ABBA groups!
        const A = await openScenePage(browser, srvCtrl.url, sc, v, cfg.quality, cfg.ctrlScale);
        const B = await openScenePage(browser, srvCand.url, sc, v, cfg.quality, cfg.candScale);

        const aWall = [], bWall = [], aCpu = [], bCpu = [];
        let aMeta, bMeta;
        // ABBA interleaved rounds (4 groups each = 32 draws each, thermally balanced)
        for (const turn of ["A", "B", "B", "A", "B", "A", "A", "B"]) {
          if (turn === "A") { aMeta = await measureGroup(A.page, 8); aWall.push(aMeta.wallMs); aCpu.push(aMeta.cpuMs); }
          else { bMeta = await measureGroup(B.page, 8); bWall.push(bMeta.wallMs); bCpu.push(bMeta.cpuMs); }
        }

        const pngA = await A.page.screenshot();
        const pngB = await B.page.screenshot();
        writeFileSync(join(outDir, "views", `ctrl-${cfg.id}-${pairKey}.png`), pngA);
        writeFileSync(join(outDir, "views", `cand-${cfg.id}-${pairKey}.png`), pngB);
        if (cfg.id === "cinematic") ctrlCinematicPng.set(pairKey, pngA);

        const vsCtrl = await B.page.evaluate(COMPARE_FN, [pngB.toString("base64"), pngA.toString("base64")]);
        const refC = ctrlCinematicPng.get(pairKey);
        const vsCtrlC = refC && cfg.id !== "cinematic"
          ? await B.page.evaluate(COMPARE_FN, [pngB.toString("base64"), refC.toString("base64")])
          : null;
        const ctrlVsCtrlC = refC && cfg.id !== "cinematic"
          ? await A.page.evaluate(COMPARE_FN, [pngA.toString("base64"), refC.toString("base64")])
          : null;

        let orbitRes = null;
        if (doOrbit && viewKey !== "phone") {
          const aOrb = [], bOrb = [], aImgs = [], bImgs = [];
          for (let s = 0; s < 5; s++) {
            for (const [tag, pg, arr, imgs] of [["A", A.page, aOrb, aImgs], ["B", B.page, bOrb, bImgs]]) {
              // Advance the camera on every timed draw so culling/LOD compute passes run each frame.
              const wallMs = await pg.evaluate(async () => {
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
              arr.push(wallMs);
              imgs.push(await pg.screenshot());
            }
          }
          const aShim = [], bShim = [];
          for (let s = 1; s < aImgs.length; s++) {
            aShim.push(await A.page.evaluate(SHIMMER_FN, [aImgs[s - 1].toString("base64"), aImgs[s].toString("base64")]));
            bShim.push(await B.page.evaluate(SHIMMER_FN, [bImgs[s - 1].toString("base64"), bImgs[s].toString("base64")]));
          }
          orbitRes = {
            ctrlMs: +median(aOrb).toFixed(3),
            candMs: +median(bOrb).toFixed(3),
            deltaPct: +(((median(bOrb) - median(aOrb)) / median(aOrb)) * 100).toFixed(1),
            ctrlHf: +(aShim.reduce((x, y) => x + y.hfEnergyDelta, 0) / aShim.length).toFixed(3),
            candHf: +(bShim.reduce((x, y) => x + y.hfEnergyDelta, 0) / bShim.length).toFixed(3),
            ctrlPanPct: +Math.max(...aShim.map((x) => x.panDeltaPct)).toFixed(3),
            candPanPct: +Math.max(...bShim.map((x) => x.panDeltaPct)).toFixed(3),
          };
          report.orbit[`${cfg.id}-${pairKey}`] = orbitRes;
        }

        const ctrlMed = +median(aWall).toFixed(3);
        const candMed = +median(bWall).toFixed(3);
        const deltaPct = +(((candMed - ctrlMed) / ctrlMed) * 100).toFixed(1);
        report.pairs[pairKey][cfg.id] = {
          control: { wallMs: ctrlMed, wallAll: aWall.map((x) => +x.toFixed(2)), cpuMs: +median(aCpu).toFixed(2), buffer: aMeta.buffer, heapMB: aMeta.heapMB, coldInputMs: A.coldInputMs, landBuild: A.landBuild, allocCounts: A.allocCounts, errors: A.errors },
          candidate: { wallMs: candMed, wallAll: bWall.map((x) => +x.toFixed(2)), cpuMs: +median(bCpu).toFixed(2), buffer: bMeta.buffer, heapMB: bMeta.heapMB, coldInputMs: B.coldInputMs, landBuild: B.landBuild, allocCounts: B.allocCounts, errors: B.errors },
          deltaMs: +(candMed - ctrlMed).toFixed(3),
          deltaPct,
          candVsCtrl: vsCtrl,
          ctrlVsCtrlC,
          candVsCtrlC: vsCtrlC,
        };
        console.log(
          `${pairKey.padEnd(18)} ${cfg.id.padEnd(15)} ctrl=${ctrlMed.toFixed(2)}ms (${aMeta.buffer.join("x")}) -> cand=${candMed.toFixed(2)}ms (${bMeta.buffer.join("x")}) [${deltaPct > 0 ? "+" : ""}${deltaPct}%]` +
          ` | vsCtrl: rgb=${vsCtrl.rgb} flip=${vsCtrl.flipMean}` +
          (vsCtrlC ? ` | vsCtrlC: rgb=${ctrlVsCtrlC.rgb}->${vsCtrlC.rgb} flip=${ctrlVsCtrlC.flipMean}->${vsCtrlC.flipMean}` : "") +
          (orbitRes ? ` | orbit: ${orbitRes.ctrlMs}->${orbitRes.candMs}ms (${orbitRes.deltaPct}%) hf=${orbitRes.ctrlHf}->${orbitRes.candHf}` : "")
        );
        await A.page.close();
        await B.page.close();
      }
    }
  }

  // Fresh / worst-decile seed cohort generalization check
  if (doFresh) {
    for (const sc of FRESH_SEEDS) {
      const pairKey = `${sc.seed}-wide`;
      report.fresh[pairKey] = {};
      let refC = null;
      for (const m of modes) {
        const ctrlScale = m === "performance" ? ctrlPerfScale : 1.0;
        const candScale = 1.0;
        const A = await openScenePage(browser, srvCtrl.url, sc, sc.view, m, ctrlScale);
        const B = await openScenePage(browser, srvCand.url, sc, sc.view, m, candScale);
        const aWall = [], bWall = [];
        for (const turn of ["A", "B", "B", "A"]) {
          if (turn === "A") aWall.push((await measureGroup(A.page, 8)).wallMs);
          else bWall.push((await measureGroup(B.page, 8)).wallMs);
        }
        const pngA = await A.page.screenshot();
        const pngB = await B.page.screenshot();
        if (m === "cinematic") refC = pngA;
        const vsCtrl = await B.page.evaluate(COMPARE_FN, [pngB.toString("base64"), pngA.toString("base64")]);
        const vsCtrlC = refC && m !== "cinematic" ? await B.page.evaluate(COMPARE_FN, [pngB.toString("base64"), refC.toString("base64")]) : null;
        const ctrlVsCtrlC = refC && m !== "cinematic" ? await A.page.evaluate(COMPARE_FN, [pngA.toString("base64"), refC.toString("base64")]) : null;
        const ctrlMed = +median(aWall).toFixed(3), candMed = +median(bWall).toFixed(3);
        const deltaPct = +(((candMed - ctrlMed) / ctrlMed) * 100).toFixed(1);
        report.fresh[pairKey][m] = {
          landscape: sc.landscape, ctrlMs: ctrlMed, candMs: candMed, deltaPct,
          candVsCtrl: vsCtrl, ctrlVsCtrlC, candVsCtrlC: vsCtrlC,
          ctrlErrors: A.errors, candErrors: B.errors,
        };
        console.log(
          `FRESH ${sc.name.padEnd(13)} ${m.padEnd(12)} ctrl=${ctrlMed.toFixed(2)}ms -> cand=${candMed.toFixed(2)}ms [${deltaPct > 0 ? "+" : ""}${deltaPct}%]` +
          ` | vsCtrl: rgb=${vsCtrl.rgb} flip=${vsCtrl.flipMean}` +
          (vsCtrlC ? ` | vsCtrlC: rgb=${ctrlVsCtrlC.rgb}->${vsCtrlC.rgb} flip=${ctrlVsCtrlC.flipMean}->${vsCtrlC.flipMean}` : "")
        );
        await A.page.close();
        await B.page.close();
      }
    }
  }

  // Ordinary adaptive gameplay test (NO ?gpu-time) on BOTH control and candidate at 1600x900
  if (doPlay) {
    const percentile = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] || 0; };
    for (const sceneKey of sceneNames) {
      const sc = SCENES[sceneKey];
      for (const mode of modes) {
        const pair = {};
        for (const [tag, baseUrl] of [["control", srvCtrl.url], ["candidate", srvCand.url]]) {
          const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
          const errors = [];
          page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
          page.on("console", (msg) => {
            const t = msg.type(), text = msg.text();
            if (t === "error" || (t === "warning" && /webgpu|wgsl|shader|pipeline|inter-stage|limit|compile|glsl/i.test(text))) {
              errors.push(`${t}: ${text}`);
            }
          });
          await page.addInitScript(() => {
            const samples = [], sizes = new Set();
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
            window.__play = { samples, sizes };
            requestAnimationFrame(tick);
          });
          const t0 = performance.now();
          await page.goto(`${baseUrl}?seed=${sc.seed}&landscape=${sc.landscape}&quality=${mode}`, { timeout: 90000 });
          await page.waitForFunction(() => window.watershed?.game && document.documentElement.dataset.landed === "true", null, { timeout: 90000 });
          const startupMs = Math.round(performance.now() - t0);
          await page.evaluate(([siteId, raisedHomes]) => {
            document.querySelector(`button[data-kind="site"][data-key="${siteId}"]`)?.click();
            for (const h of raisedHomes) document.querySelector(`button[data-kind="home"][data-key="${h}"]`)?.click();
          }, [sc.site, sc.raised]);
          await page.waitForTimeout(150);
          await page.locator("#begin").click();
          await page.waitForFunction(() => watershed.game?.ended === true, null, { timeout: 120000 });
          const st = await page.evaluate(() => ({
            result: watershed.game.result,
            samples: window.__play.samples,
            sizes: [...window.__play.sizes],
            backend: watershed.renderer,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
          }));
          const avgFps = +(1000 / (st.samples.reduce((a, b) => a + b, 0) / Math.max(1, st.samples.length))).toFixed(2);
          pair[tag] = {
            backend: st.backend, startupMs, frames: st.samples.length, avgFps,
            p50: +percentile(st.samples, 0.5).toFixed(2), p95: +percentile(st.samples, 0.95).toFixed(2), p99: +percentile(st.samples, 0.99).toFixed(2),
            slow20: st.samples.filter((x) => x > 20).length, slow25: st.samples.filter((x) => x > 25).length,
            sizes: st.sizes, heapMB: st.heapMB, result: st.result, errors,
          };
          console.log(`PLAY ${sc.seed}-${mode} [${tag.padEnd(9)}]: fps=${pair[tag].avgFps} p50=${pair[tag].p50} p95=${pair[tag].p95} p99=${pair[tag].p99} slow>25=${pair[tag].slow25} sizes=${pair[tag].sizes.join(",")} homes=${pair[tag].result.homesSaved} harvest=${pair[tag].result.harvest.toFixed(1)} err=${errors.length}`);
          await page.close();
        }
        pair.identicalGameplay = pair.control.result.homesSaved === pair.candidate.result.homesSaved &&
          Math.abs(pair.control.result.harvest - pair.candidate.result.harvest) < 1e-6;
        report.play[`${sc.seed}-${mode}`] = pair;
      }
    }
  }

  // WebGL2 fallback (?cpu) verification on candidate build
  if (doWebgl2) {
    for (const sceneKey of sceneNames) {
      const sc = SCENES[sceneKey];
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (msg) => {
        const t = msg.type(), text = msg.text();
        if (t === "error" || (t === "warning" && /webgl|glsl|shader|compile|limit/i.test(text))) {
          errors.push(`${t}: ${text}`);
        }
      });
      await page.addInitScript(CAMERA_SCRIPT);
      const t0 = performance.now();
      await page.goto(`${srvCand.url}?seed=${sc.seed}&landscape=${sc.landscape}&cpu`, { timeout: 90000 });
      await page.waitForFunction(() => window.watershed?.game && document.documentElement.dataset.landed === "true", null, { timeout: 90000 });
      const startupMs = Math.round(performance.now() - t0);
      await page.waitForTimeout(400);
      const st = await page.evaluate(() => {
        const c = document.querySelector("#view");
        return { backend: watershed.renderer, quality: watershed.quality, buffer: [c.width, c.height] };
      });
      const png = await page.screenshot();
      writeFileSync(join(outDir, "views", `webgl2-${sc.seed}.png`), png);
      report.webgl2[sc.seed] = { ...st, startupMs, errors };
      console.log(`WEBGL2 ${sc.seed}: backend=${st.backend} mode=${st.quality.mode} buffer=${st.buffer.join("x")} startup=${startupMs}ms err=${errors.length}`);
      await page.close();
    }
  }

  report.host.loadEnd = os.loadavg().map((x) => +x.toFixed(2));
  writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(`\nSaved AB report to ${join(outDir, "report.json")}`);
} finally {
  await browser.close();
  await srvCtrl.close();
  await srvCand.close();
}
