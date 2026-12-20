// Play the untouched valley off both the render thread and the live simulation.
import { leftAlone } from "./year.ts";

export type Comparison = ReturnType<typeof leftAlone>;

self.onmessage = ({ data: seed }: MessageEvent<number>) => {
  self.postMessage(leftAlone(seed));
};
