import type { bake } from "./bake.ts";

type Tiles = ReturnType<typeof bake>;
let pending: Promise<Tiles> | undefined;

// Start alongside the game download. Both materials use the same one-shot
// worker. Fall back to the identical bake if workers are unavailable.
export function tiles() {
  return pending ??= new Promise<Tiles>((resolve, reject) => {
    const worker = new Worker(new URL("./tiles.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Tiles>) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = worker.onmessageerror = () => {
      worker.terminate();
      reject();
    };
  }).catch(async () => (await import("./bake.ts")).bake());
}
