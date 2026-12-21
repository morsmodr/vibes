import type { Scene } from "three/webgpu";
import type { surfaceRecipe } from "../../src/view/sunbreak.ts";
export function prepare(valley: {scene: Scene, depth: Float32Array}, options?: {fixed?: boolean}): (recipe: typeof surfaceRecipe) => void;
