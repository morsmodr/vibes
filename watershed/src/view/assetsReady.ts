// Aggregates all asynchronous valley texture & procedural tile readiness promises
// so module evaluation and WebGPU init never block behind network downloads, while
// guaranteeing every texture is 100% loaded before offscreen RVT/SVT bakes and Frame 0.
import { cloudFieldReady } from "./atmosphere.ts";
import { fracturesReady } from "./stone.ts";
import { strataReady } from "./strata.ts";
import { topsoilReady } from "./topsoil.ts";

export const assetsReady: Promise<void> = Promise.all([strataReady, topsoilReady, fracturesReady, cloudFieldReady]).then(() => {});
