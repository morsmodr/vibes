import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

interface LevelsPool {
  version: Record<string, unknown>;
  levels: Array<{ seed: number } & Record<string, unknown>>;
}

// Emit one ~1.8 kB static JSON per valley seed from src/reach/levels.json so
// gameplay downloads only the active valley (~0.6 kB gz instead of 52.5 kB gz),
// while keeping src/reach/levels.json as the single source of truth.
function splitLevelsPlugin(): Plugin {
  const levelsPath = path.resolve(import.meta.dirname, "src/reach/levels.json");
  let cached: { mtimeMs: number; bySeed: Map<string, string> } | undefined;

  function loadSplit(): Map<string, string> {
    const stat = fs.statSync(levelsPath);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.bySeed;
    const pool = JSON.parse(fs.readFileSync(levelsPath, "utf8")) as LevelsPool;
    const bySeed = new Map<string, string>();
    for (const level of pool.levels) {
      bySeed.set(String(level.seed), JSON.stringify({ version: pool.version, level }));
    }
    cached = { mtimeMs: stat.mtimeMs, bySeed };
    return bySeed;
  }

  return {
    name: "watershed-split-levels",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0] ?? "";
        const match = url.match(/(?:^|\/)levels\/(\d+)\.json$/);
        if (!match) return next();
        const payload = loadSplit().get(match[1]);
        if (!payload) return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(payload);
      });
    },
    generateBundle() {
      for (const [seed, source] of loadSplit()) {
        this.emitFile({
          type: "asset",
          fileName: `levels/${seed}.json`,
          source,
        });
      }
    },
  };
}

// Inject preload hints into built index.html for critical WASM kernels (~13.5 kB gz).
// Do NOT modulepreload *.worker.js (modulepreload uses script cache, which misses Worker()
// destination cache on strict/uncached connections), and rely on Vite's own __vitePreload
// for main.ts / engine-main / three chunks (which resolves cleanly via import.meta.url).
function preloadCriticalWorkersPlugin(): Plugin {
  let base = "/";
  let preloadLinks: string[] = [];
  return {
    name: "watershed-preload-workers",
    configResolved(config) {
      base = config.base.endsWith("/") ? config.base : `${config.base}/`;
    },
    generateBundle(_options, bundle) {
      preloadLinks = [];
      for (const fileName of Object.keys(bundle)) {
        if (/(?:^|\/)(?:terrain|pipes)-[^/]+\.wasm$/.test(fileName)) {
          preloadLinks.push(`    <link rel="preload" as="fetch" crossorigin href="${base}${fileName}" />`);
        }
      }
      preloadLinks.sort();
    },
    transformIndexHtml(html) {
      if (!preloadLinks.length) return html;
      return html.replace("</head>", `${preloadLinks.join("\n")}\n  </head>`);
    },
  };
}

// Emit a tiny manifest-pruned Service Worker (dist/sw.js) so repeat mobile visits on GitHub Pages
// serve content-hashed /assets/* (JS, WASM, WebP/JPEG, fonts) at 0 KB network even past
// GitHub Pages' 10-minute Cache-Control max-age=600, while preserving unchanged vendor/texture
// assets (like 863 kB Three.js and 1.8 MB textures) across deploys and keeping HTML Network-First.
function serviceWorkerPlugin(): Plugin {
  return {
    name: "watershed-service-worker",
    generateBundle(_options, bundle) {
      const keys = Object.keys(bundle)
        .filter((k) => k.startsWith("assets/"))
        .sort();
      const buildHash = crypto.createHash("sha256").update(keys.join("\n")).digest("hex").slice(0, 8);
      const manifestList = JSON.stringify(keys.map((k) => k.slice("assets/".length)));
      const swSource = `// Auto-generated manifest-pruned Service Worker (${buildHash})
const ASSET_CACHE = "watershed-assets-v1";
const SHELL_CACHE = "watershed-shell-v1";
const MANIFEST = new Set(${manifestList});
const HASHED_ASSET = /\\/assets\\/([^/]+-[A-Za-z0-9_-]{6,12}\\.[a-z0-9]+)$/i;
const LEVEL_JSON = /\\/levels\\/\\d+\\.json$/;

const cacheable = (res) => res && res.status === 200 && res.type === "basic" && !res.redirected;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Remove any legacy per-build asset caches and prune only obsolete hashed assets from ASSET_CACHE
      // so unchanged Three.js, surface textures, WASM, and fonts survive every deploy at 0 KB.
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith("watershed-assets-") && n !== ASSET_CACHE)
          .map((n) => caches.delete(n)),
      );
      const cache = await caches.open(ASSET_CACHE);
      const reqs = await cache.keys();
      await Promise.all(
        reqs.map((req) => {
          const m = new URL(req.url).pathname.match(HASHED_ASSET);
          if (!m || !MANIFEST.has(m[1])) return cache.delete(req);
          return undefined;
        }),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "warm" || !Array.isArray(data.urls)) return;
  const scope = self.registration.scope;
  const list = data.urls.slice(0, 128);
  event.waitUntil(
    (async () => {
      const assetCache = await caches.open(ASSET_CACHE);
      const shellCache = await caches.open(SHELL_CACHE);
      for (const raw of list) {
        if (typeof raw !== "string") continue;
        try {
          const url = new URL(raw);
          if (url.origin !== self.location.origin || !url.href.startsWith(scope)) continue;
          const isAsset = HASHED_ASSET.test(url.pathname);
          const isLevel = LEVEL_JSON.test(url.pathname);
          const isShell = url.href === scope;
          if (!isAsset && !isLevel && !isShell) continue;
          const cache = isAsset ? assetCache : shellCache;
          const key = isShell ? scope : url.href;
          if (await cache.match(key)) continue;
          const res = await fetch(url.href, { cache: "force-cache" });
          if (cacheable(res)) await cache.put(key, res);
        } catch {
          /* ignore individual warm failures */
        }
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = self.registration.scope;
  if (!url.href.startsWith(scope)) return;
  const scopePath = new URL(scope).pathname;

  if (HASHED_ASSET.test(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (cacheable(res)) event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
        return res;
      }),
    );
    return;
  }

  if (LEVEL_JSON.test(url.pathname)) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        const net = fetch(req)
          .then((res) => {
            if (cacheable(res)) event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
            return res;
          })
          .catch(() => null);
        if (hit) {
          event.waitUntil(net);
          return hit;
        }
        return (await net) || Response.error();
      }),
    );
    return;
  }

  if (req.mode === "navigate" && (url.pathname === scopePath || url.pathname === scopePath + "index.html")) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (cacheable(res)) event.waitUntil(cache.put(scope, res.clone()).catch(() => {}));
          return res;
        } catch {
          return (await cache.match(scope)) || Response.error();
        }
      }),
    );
  }
});
`;
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: swSource,
      });
    },
  };
}

export default defineConfig({
  plugins: [splitLevelsPlugin(), preloadCriticalWorkersPlugin(), serviceWorkerPlugin()],
  worker: {
    format: "es",
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Consolidate tiny shared entry micro-chunks into one ~25 kB chunk so index.html
            // fits all entry JS + worker/WASM preloads in a single HTTP RTT on Fast 4G / mobile.
            {
              name: "arrival-core",
              test: /[\\/]src[\\/](?:view[\\/](?:arrival|flyover|startup|approach|place|light|framing|landscape|cloudbank|tiles|title|quality)\.ts|reach[\\/](?:plan|levelSeeds)\.ts)$/,
              priority: 20,
            },
            // Keep Three.js in its own long-lived vendor chunk so app deploys never bust
            // the 220 kB gz Three.js Service Worker cache on mobile devices.
            {
              name: "three",
              test: /[\\/]node_modules[\\/]three[\\/]/,
              priority: 15,
            },
            // Keep Cinematic painterly pipeline as one lazy chunk (eliminates 112 B facade chunk).
            {
              name: "painterly",
              test: /[\\/]src[\\/]engine[\\/]painterly\.ts$/,
              priority: 12,
            },
            // Consolidate small live-gameplay main.ts scene/view modules into one bundle so mobile
            // cellular avoids 20+ tiny module-graph RTTs, while keeping Three.js and lazy/study/worker-only
            // chunks (painterly, painterlyStudio, ranges.build, outskirts, horizon, basinRim, flowDetail,
            // birds, catalog, look, cliff, structure, seat, preview, bake) strictly separate.
            {
              name: "engine-main",
              test: /[\\/]src[\\/](?:(?:weather|drainage|houses|random|tuning|daily)\.ts|reach[\\/](?:constants|frame|history|outfalls|season|survey|headwaters|kernel|pipes)\.ts|engine[\\/](?!painterly\.ts$)[^/]+\.ts|hud[\\/](?!painterlyStudio\.ts$)[^/]+\.ts|view[\\/](?:stage|land|studyLand|filmLand|ground|bogs|water|strata|topsoil|stone|groves|forest|outskirtsMeta|woodland|ranges|ranges\.rings|terrainDetail|terrainDetail\.build|atmosphere|sky|cloud|rain|sunbreak|warmup|allocate|allocationView|architecture|dam|markers|outcrop|reflection|relief|resolution|ridgeLight|scene|studyMode|subdivide|surveyMesh|surveyedLand|threads|wetTiles|wind|yard|downstream|downstreamFloor|grid|gridData|materials|plungeFeet|assetsReady|liveDetail|flowUnpack|contact|high-water[\\/](?:preview|contact|flow|foam))\.ts)$/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
