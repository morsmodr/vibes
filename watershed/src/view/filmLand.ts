// Scope film inputs to synchronous mesh construction. All terrain geometry,
// moisture updates and later worker patches stay with the normal land builder.
import { createLand as build } from "./studyLand.ts";
import { beginLand, endLand, surfaces } from "./scene.ts";
import { attribute, float, positionWorld, smoothstep } from "three/tsl";
import type { DataTexture, Mesh, Node } from "three/webgpu";
export { floatTexture } from "./land.ts";

export function createLand(...args: [...Parameters<typeof build>, DataTexture?]) {
  const [scene,n,cell,,,,,,sheet] = args;
  // A film/export scene draws the complete survey. The interactive tile
  // allocator would replace its index buffer and add a second shadow mesh.
  // Do this before any deferred terrain work starts.
  if (!scene.userData.quality?.gameplay && scene.userData.allocation) throw Error("Full detail must be selected before creating film terrain");
  const start = scene.children.length;
  beginLand(sheet);
  const land = (() => {
    try { return build(...args.slice(0,8) as Parameters<typeof build>); }
    finally { endLand(); }
  })();
  let moisture: Uint8Array | undefined;
  for (const child of scene.children.slice(start)) {
    const material = (child as Mesh).material;
    if (!material || Array.isArray(material)) continue;
    const surface = surfaces.get(material);
    if (surface?.kind === "ranges") moisture = surface.moisture;
    if (sheet && surface?.kind === "terrain") {
      // Match contact shadow weight to the receiving bank on the far side.
      const fade = smoothstep(0, 8, float((n-1)*cell/2)
        .sub(positionWorld.x.abs().max(positionWorld.z.abs())));
      const p = attribute("penumbra", "vec4");
      Object.assign(material, {
        receivedShadowNode: (shadow: Node<"float">) => shadow.add(p.y.sub(shadow.mul(p.x)).mul(fade)),
      });
    }
  }
  if (!moisture) throw new Error("Film terrain has no wetness field");
  return Object.assign(land,{moisture});
}
