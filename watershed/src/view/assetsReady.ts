// Aggregates all asynchronous valley texture & procedural tile readiness promises
// so module evaluation and WebGPU init never block behind network downloads, while
// guaranteeing every texture is loaded (256² progressive tier or full-res) before Frame 0.
import { cloudFieldReady } from "./atmosphere.ts";
import { fracturesReady } from "./stone.ts";
import { strataFullReady, strataReady, strataTextures, type AssetTextureEntry } from "./strata.ts";
import { topsoilFullReady, topsoilReady, topsoilTextures } from "./topsoil.ts";

export const assetTextures: readonly AssetTextureEntry[] = [
  ...strataTextures,
  ...topsoilTextures,
];

export const assetsReady: Promise<void> = Promise.all([strataReady, topsoilReady, fracturesReady, cloudFieldReady]).then(() => {});
export const assetsFullReady: Promise<void> = Promise.all([strataFullReady, topsoilFullReady, fracturesReady, cloudFieldReady]).then(() => {});
