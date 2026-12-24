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

export default defineConfig({
  plugins: [splitLevelsPlugin()],
});
