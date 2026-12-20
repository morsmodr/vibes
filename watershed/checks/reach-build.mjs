// node checks/reach-build.mjs /path/to/fresh-directory
import { build } from "vite";
import { resolve } from "node:path";
if (!process.argv[2]) throw new Error("Pass a separate output directory");
await build({
  base: "./",
  build: {
    outDir: resolve(process.argv[2]),
    emptyOutDir: false,
    rollupOptions: { input: resolve("checks/look.html") },
  },
});
