import { createRoot } from "react-dom/client";

import "../app/app.css";
import type { PlanetarySystem } from "../app/astronomy/system";
import { Viewer } from "../app/solar-system/viewer";

// Validated and embedded by vite.pages.config.ts.
declare const __SOLAR_SYSTEM__: PlanetarySystem;

createRoot(document.getElementById("root")!).render(
  <Viewer
    system={__SOLAR_SYSTEM__}
    breadcrumb={
      <>
        <a href="../#milky-way" className="text-sky-200 hover:text-white">← vibes</a> · Milky Way
      </>
    }
  />,
);
