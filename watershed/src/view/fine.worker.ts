import { generateTerrain } from "../terrain.ts";

// Only the seed is needed for the fine relief. Erosion and the solver
// share no mutable state. The parent owns the result after this transfer.
self.onmessage = ({ data: seed }: MessageEvent<number>) => {
  const fine = generateTerrain(1024, seed);
  self.postMessage(fine, { transfer: [fine.buffer] });
};
