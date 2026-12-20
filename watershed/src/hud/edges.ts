import { MathUtils, Vector3, Vector4, type Camera } from "three/webgpu";
import type { YearState } from "../contract.ts";
import type { Markers } from "../view/markers.ts";
import { icon } from "./icons.ts";

/** Carry the cottage light onto the edge of the view when the roof is out of shot. */
export function createEdgeLights(root: HTMLElement, camera: Camera) {
  const edges = ["left", "right", "top", "bottom"].map(side => {
    const el = document.createElement("div");
    el.className = "edge-light edge-" + side;
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = icon("home");
    el.hidden = true;
    root.append(el);
    return { el, weight: 0, position: 0, strength: 0 };
  });
  const roof = new Vector3(), clip = new Vector4();

  return (game: YearState, markers: Markers) => {
    for (const edge of edges) edge.weight = edge.position = edge.strength = 0;
    for (const home of game.homes) {
      const light = MathUtils.smoothstep(markers.warning(home.id), 0.14, 0.68);
      if (!light) continue;
      markers.roof(home.id, roof);
      // Keep w signed. Dividing by it would mirror a house behind the camera.
      clip.set(roof.x, roof.y, roof.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      const { x, w } = clip;
      // Directly behind the player, point down toward the near bank.
      const y = w > 0 ? -clip.y : Math.abs(clip.y) - w;
      const reach = Math.max(Math.abs(x), Math.abs(y));
      if (reach <= w) continue;

      // Blend nearby warnings into a single light along each edge.
      const lateral = Math.abs(x) > Math.abs(y);
      const edge = lateral ? edges[x < 0 ? 0 : 1] : edges[y < 0 ? 2 : 3];
      edge.weight += light;
      edge.position += light * (lateral ? y : x) / reach;
      edge.strength = Math.max(edge.strength, light);
    }
    for (const { el, position, weight, strength } of edges) {
      if (!weight) {
        if (!el.hidden) el.hidden = true;
        continue;
      }
      if (el.hidden) el.hidden = false;
      el.style.setProperty("--along", (50 + 50 * position / weight).toFixed(1) + "%");
      el.style.opacity = strength.toFixed(2);
    }
  };
}
