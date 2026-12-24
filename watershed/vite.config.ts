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

// Inject modulepreload/preload hints into built index.html for critical cold-load workers
// and WASM kernels (~77 kB gz total) so approach.worker, sim.worker, terrain.wasm, and
// pipes.wasm never starve at [VeryLow] behind main.ts chunks on Fast 4G. Also inject
// a tiny inline global mapping for secondary workers (terrainDetail & ranges) so arrival.ts
// can low-priority preload them right after watershed-terrain.
function preloadCriticalWorkersPlugin(): Plugin {
  let base = "/";
  let preloadLinks: string[] = [];
  let secondaryWorkers: string[] = [];
  return {
    name: "watershed-preload-workers",
    configResolved(config) {
      base = config.base.endsWith("/") ? config.base : `${config.base}/`;
    },
    generateBundle(_options, bundle) {
      preloadLinks = [];
      secondaryWorkers = [];
      for (const fileName of Object.keys(bundle)) {
        if (/(?:^|\/)(?:approach|sim)\.worker-[^/]+\.js$/.test(fileName)) {
          preloadLinks.push(`    <link rel="modulepreload" crossorigin href="${base}${fileName}" />`);
        } else if (/(?:^|\/)(?:terrain|pipes)-[^/]+\.wasm$/.test(fileName)) {
          preloadLinks.push(`    <link rel="preload" as="fetch" crossorigin href="${base}${fileName}" />`);
        } else if (/(?:^|\/)(?:terrainDetail|ranges)\.worker-[^/]+\.js$/.test(fileName)) {
          secondaryWorkers.push(`${base}${fileName}`);
        }
      }
      preloadLinks.sort();
      secondaryWorkers.sort();
    },
    transformIndexHtml(html) {
      const tags = [...preloadLinks];
      if (secondaryWorkers.length) {
        tags.push(`    <script>window.__wsWorkers=${JSON.stringify(secondaryWorkers)};</script>`);
      }
      if (!tags.length) return html;
      return html.replace("</head>", `${tags.join("\n")}\n  </head>`);
    },
  };
}

export default defineConfig({
  plugins: [splitLevelsPlugin(), preloadCriticalWorkersPlugin()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Consolidate tiny shared entry micro-chunks into one ~16 kB chunk so index.html
            // fits all entry JS + worker/WASM preloads in a single HTTP/1.1 RTT on Fast 4G.
            {
              name: "arrival-core",
              test: /[\\/]src[\\/](?:view[\\/](?:arrival|flyover|startup|approach|place|light|framing|landscape|cloudbank|tiles|title|levelSeeds)\.ts|reach[\\/]plan\.ts)$/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
});
