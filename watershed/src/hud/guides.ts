import { Matrix4, type PerspectiveCamera } from "three/webgpu";
import type { YearState } from "../contract.ts";
import { SEASON_SECONDS, SEASONS } from "../weather.ts";
import { suggest, type Ground } from "./earthwork.ts";
import { drawing } from "./flow.ts";
import type { Hud, Tool } from "./hud.ts";
import type { Cell, Trace, Traces } from "./runoff.ts";

/** Project the measured inflow and one suggested stroke into the player's own view. */
export function createHomeGuides(root: HTMLElement, camera: PerspectiveCamera, ground: Ground, hud: Hud) {
  const paths = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  paths.id = "home-guides";
  paths.setAttribute("aria-hidden", "true");
  root.prepend(paths);
  const draw = drawing(camera, ground);
  const view = new Matrix4(), projection = new Matrix4();
  let id: number | undefined, fields = 0;
  let trace: Trace | undefined;
  let routes: ReturnType<typeof suggest> | undefined;
  let active: Tool = "dig";
  let stroke: Cell[] | undefined;
  let revision = -1, explain = false;
  window.addEventListener("resize", () => revision = -1);

  function choose(tool: Tool) {
    active = tool;
    hud.setTool(tool);
    explain = id !== undefined && tool !== "plant";
  }

  function select(next: number | undefined, game: YearState | null, traces: Traces, tool: Tool) {
    if (next === undefined || !game) {
      if (id !== undefined) {
        paths.replaceChildren();
        id = undefined;
        routes = undefined;
        choose(tool);
      }
      return tool;
    }

    // Keep the route still under the finger as the ground changes. Check again
    // after planting because a new field can obstruct a proposed stroke.
    if (id !== next || fields !== game.farms.length) {
      id = next;
      fields = game.farms.length;
      const home = game.homes[id];
      trace = traces[id];
      routes = home.loss ? undefined : suggest(home, trace, game, ground);
      revision = -1;
      // Prefer the player's tool. If only one stroke works, borrow it for this visit.
      const other = tool === "dig" ? "fill" : "dig";
      choose(routes && tool !== "plant" && !routes[tool].length && routes[other].length ? other : tool);
      explain = true;
    }
    const line = active !== "plant" && game.earth.limit - game.earth.used >= 1 ? routes?.[active] : undefined;
    if (stroke !== line) {
      stroke = line;
      revision = -1;
    }
    return active;
  }

  // Run after rendering so the lines follow the final camera, including manual orbit.
  function paint(edits: number) {
    if (id === undefined) return;
    if (explain) {
      const season = trace && SEASONS[Math.ceil(trace.at / SEASON_SECONDS) - 1];
      const label = stroke?.length ? (active === "dig" ? "Dig a drain" : "Fill a bank") : "";
      let note = "";
      if (routes && !label) {
        if (!routes.dig.length && !routes.fill.length) note = "No clear route";
        else if (active === "plant") note = "Choose Dig or Fill";
        else if (!stroke) note = "Earth depleted";
        else note = active === "dig" ? "No dry outlet · Try Fill" : "No clear bank · Try Dig";
      }
      hud.guideHint(season, label, note);
      explain = false;
    }
    if (revision === edits && view.equals(camera.matrixWorld) && projection.equals(camera.projectionMatrix)) return;
    revision = edits;
    view.copy(camera.matrixWorld);
    projection.copy(camera.projectionMatrix);
    paths.innerHTML = (trace ? draw.flow(trace.path) : "") + (stroke ? draw.stroke(stroke) : "");
  }

  return {
    select, choose, paint, paths,
    get detail() { return !!routes; },
    get suggestion() { return id === undefined ? undefined : stroke; },
  };
}
