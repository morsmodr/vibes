import { MathUtils, Vector3, Vector4, type Camera } from "three/webgpu";
import type { YearState } from "../contract.ts";
import type { Markers } from "../view/markers.ts";
import { icon } from "./icons.ts";

/** Carry the cottage light onto the edge of the view when the roof is out of shot. */
export function createEdgeLights(root: HTMLElement, camera: Camera, slop: number, actions: {
  aim(id: number, source: "edge" | "roof"): void;
  homeAt(x: number, y: number, touch: boolean): number | undefined;
}) {
  const edges = ["left", "right", "top", "bottom"].map(side => {
    const el = document.createElement("button");
    el.className = "edge-light edge-" + side;
    el.setAttribute("aria-label", `Look at threatened home (${side})`);
    el.innerHTML = icon("home");
    el.hidden = true;
    root.append(el);
    const edge = { el, id: -1, weight: 0, position: 0, strength: 0 };
    el.addEventListener("click", e => {
      if (!e.detail && !el.hidden) actions.aim(edge.id, "edge"); // keyboard or assistive technology
    });
    return edge;
  });
  const roof = new Vector3(), clip = new Vector4();

  // OrbitControls captures the pointer on the valley. Remember the house at
  // press time, even if the light moves or two homes trade places before release.
  let press: { pointer: number; id: number; source: "edge" | "roof"; x: number; y: number } | undefined;
  const cancel = () => { press = undefined; };
  root.addEventListener("pointerdown", e => {
    cancel();
    if (!e.isPrimary || e.button !== 0) return;
    const edge = edges.find(({ el }) => el.contains(e.target as Node));
    const id = edge?.id ?? actions.homeAt(e.clientX, e.clientY, e.pointerType === "touch");
    if (id === undefined) return;
    press = { pointer: e.pointerId, id, source: edge ? "edge" : "roof", x: e.clientX, y: e.clientY };
  });
  root.addEventListener("pointermove", e => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > slop) cancel();
  });
  root.addEventListener("pointerup", e => {
    if (press?.pointer === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= slop) {
      actions.aim(press.id, press.source);
    }
    cancel();
  });
  root.addEventListener("lostpointercapture", cancel);
  root.addEventListener("pointercancel", cancel);
  root.addEventListener("wheel", cancel, { passive: true });
  window.addEventListener("blur", cancel);

  function update(game: YearState, markers: Markers) {
    for (const edge of edges) edge.weight = edge.position = edge.strength = 0;
    for (const home of game.homes) {
      const risk = markers.warning(home.id);
      const light = MathUtils.smoothstep(risk, 0.14, 0.68);
      if (light < 0.04) continue;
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
      if (risk > edge.strength) {
        edge.id = home.id;
        edge.strength = risk;
      }
    }
    for (const { el, position, weight, strength } of edges) {
      if (!weight) {
        if (!el.hidden) el.hidden = true;
        continue;
      }
      if (el.hidden) el.hidden = false;
      el.style.setProperty("--along", (50 + 50 * position / weight).toFixed(1) + "%");
      el.style.opacity = MathUtils.smoothstep(strength, 0.14, 0.68).toFixed(2);
    }
  }
  return {
    update,
    get pressingRoof() { return press?.source === "roof"; },
    clear() {
      // A tap on the roof may straddle a season boundary.
      if (press?.source === "edge") cancel();
      for (const { el } of edges) el.hidden = true;
    },
  };
}
