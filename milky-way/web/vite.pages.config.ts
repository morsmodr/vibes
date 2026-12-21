import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { solarSystemSchema } from "./app/astronomy/system";
import catalogue from "./pages/solar-system.json";

export default defineConfig({
  root: "pages",
  base: "./",
  plugins: [tailwindcss()],
  define: {
    __SOLAR_SYSTEM__: JSON.stringify(solarSystemSchema.parse(catalogue)),
  },
  build: { outDir: "../build/pages", emptyOutDir: true },
});
