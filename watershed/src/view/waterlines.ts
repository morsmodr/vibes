import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { carveSize } from "./carveSize.ts";
import { bearing } from "./light.ts";

/** The way to the sun, over the ground. */
export const sunward = [bearing / Math.hypot(bearing, 1), 0, -1 / Math.hypot(bearing, 1)] as const;

/** What water has made of the ground: the calm river's bed, its banks, and the
 *  washes. One sheet for the valley and the land outside, because the valley's
 *  ground already reads as many textures as WebGPU promises, and both read the
 *  river anyway. */
export interface Waterlines {
  /** The river, its banks, then the washes: full along the middle and half at
   *  the edges, nothing until they are known. Last, how the ground there leans
   *  toward the sun, middling where it lies even. */
  at: (p: THREE.Node<"vec2">) => THREE.Node<"vec4">;
  /** Two bytes a sample over the river's own sheet. */
  settle(pairs: Uint8Array): void;
  /** The worker traces the washes once the page already has its land. Four
   *  bytes a sample over the carved ground, the first two left to the river. */
  lay(sheet: Uint8Array): void;
  /** What must be drawn again then. */
  changed?: () => void;
}

export function waterlines(reach: number): Waterlines {
  let wide = reach, river = new Uint8Array(2 * reach * reach);
  const map = new THREE.DataTexture(new Uint8Array(4 * reach * reach), reach, reach), span = uniform(reach);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const flow = () => {
    const kept = map.image.data as Uint8Array, skip = (wide - reach) / 2;
    for (let i = 0; i < reach * reach; i++) {
      const x = i % reach, to = 4 * (((i - x) / reach + skip) * wide + x + skip);
      kept[to] = river[2 * i];
      kept[to + 1] = river[2 * i + 1];
    }
    map.needsUpdate = true;
  };
  const lines: Waterlines = {
    at: (p) => texture(map, p.div(span).add(0.5)),
    settle(pairs) {
      river = pairs as Uint8Array<ArrayBuffer>;
      flow();
    },
    lay(sheet) {
      map.dispose();
      map.image = { data: sheet as Uint8Array<ArrayBuffer>, width: carveSize, height: carveSize };
      span.value = wide = carveSize;
      flow();
      lines.changed?.();
    },
  };
  return lines;
}
