import { Vector3, type Camera } from "three/webgpu";
import { centre, forecast, outlook, type Level, type Plan, type Cell } from "../reach/plan.ts";
import type { State } from "../reach/season.ts";
import { icon } from "./icons.ts";

type Kind = "site" | "home" | "field";
type Target = {
  kind: Kind;
  id: number;
  cell: Cell;
  button: HTMLButtonElement;
  line: HTMLElement;
  position: Vector3;
  x: number;
  y: number;
  gx: number;
  gy: number;
  ox: number;
  oy: number;
  placed: boolean;
  px: number;
  py: number;
};
export function createTargets(
  valley: HTMLElement,
  camera: Camera,
  level: Level,
  pick: (kind: Kind, id: number) => void,
  altitude: (cell: Cell) => number,
  roof: (id: number) => Vector3,
  inspect: (x: number, y: number) => void,
  readMark: (id: number) => void,
) {
  const targets: Target[] = [];
  let planning = true;
  const layer = document.createElement("div");
  layer.id = "targets";
  valley.append(layer);
  layer.inert = true;
  function add(kind: Kind, id: number, cell: Cell) {
    const button = document.createElement("button");
    button.className = "target " + kind;
    button.dataset.kind = kind;
    button.dataset.key = String(id);
    button.onclick = (e) => {
      if (!e.detail) pick(kind, id);
    };
    button.onfocus = () => {
      if (kind === "home" && button.matches(":focus-visible")) readMark(id);
    };
    const position = new Vector3(cell.x - 127.5, 0, cell.y - 127.5);
    // Keep every leader behind all markers, including nearby crossings.
    const line = document.createElement("i");
    targets.push({ kind, id, cell, button, line, position, x: 0, y: 0, gx: 0, gy: 0, ox: 0, oy: -28, placed: false, px: 0, py: 0 });
    layer.append(line, button);
  }
  for (const s of level.sites) add("site", s.id, centre(s));
  for (const h of level.homes) add("home", h.id, h);
  level.farms.forEach((f, i) => add("field", i, f));
  function refresh(plan: Plan, g: State) {
    planning = g.mode === "planning";
    const chosen = level.sites.find((s) => s.id === plan.site);
    for (const { kind, id, button, line } of targets) {
      const selected = kind === "home" ? plan.raised.includes(id) : kind === "site" && id === plan.site;
      line.hidden = button.hidden = !planning;
      if (button.hidden) continue;
      let label = "",
        inside = "";
      if (kind === "home") {
        const h = level.homes[id],
          state = outlook(level, plan, kind, id);
        // Four 7.5 cm survey bands reach the ordinary 30 cm doorway.
        // The historic waves stay visible even when the foundation is raised.
        const reached = h.mark >= 4;
        const glyph = reached ? "flood" : h.mark ? "lowWater" : "home";
        const mark = (h.mark * 0.075).toFixed(3) + (h.mark === 6 ? "+" : "") + " m";
        const history = reached
          ? "Past water reached the door"
          : h.mark ? "Past water below the door" : "No high-water mark";
        label = [
          (selected ? "Lower " : "Raise ") + g.homes[id].name + " home",
          h.mark ? history + " (" + mark + ")" : history,
          h.standing ? 3 * h.standing + "+ seconds standing" : "",
          h.above + " m above water",
          ["", "At risk of flooding", "Likely to flood"][state],
        ].filter(Boolean).join(" · ");
        const duration = h.standing && !selected
          ? `<span class="duration" style="width:${Math.min(24, h.standing * 3)}px"></span>`
          : "";
        inside = `<span class="house-sign${["", " at-risk", " high-water"][state]}">${icon(glyph)}${duration}</span>` +
          (state === 2 || (selected && state) ? `<b class="flood-warning${state === 1 ? " at-risk" : ""}">${icon("warning")}</b>` : "") + (selected ? `<b>${icon("lift")}</b>` : "");
      } else if (kind === "site") {
        const site = level.sites.find((s) => s.id === id)!;
        const action = selected ? "Remove dam" : chosen ? "Move dam here" : "Build dam here";
        label = action + " · Near the " + g.farms[site.field].name + " field";
        const badge = selected ? "check" : chosen ? "move" : "plus";
        inside = `<span class="crossing">${icon("dam")}</span><span class="site-action">${icon(badge)}</span>`;
      } else {
        label = g.farms[id].name + " field";
        inside = `<span class="farm-sign${["", " at-risk", " doomed"][outlook(level, plan, "field", id)]}">${icon("plant")}</span>`;
        const { dry, flood } = forecast(level, plan).fields[id];
        label += " · " + ["No", "Some", "High"][dry] + " drying risk";
        label += " · " + ["No", "Some", "High"][flood] + " flood risk";
        if (dry) inside += `<span class="risk dry">${icon("sun")}</span>`;
        if (flood) inside += `<span class="risk flood">${icon("waves")}</span>`;
      }
      // Leave unchanged markers in place so their motion survives a second choice.
      if (button.title === label) continue;
      // A home or field moves when its outlook does, so the eye finds what this dam changed.
      const changed = kind === "site" ? selected : button.title !== "";
      button.title = label;
      button.setAttribute("aria-label", label);
      if (kind !== "field") button.setAttribute("aria-pressed", String(selected));
      button.innerHTML = inside;
      if (changed) button.firstElementChild!.classList.add("chosen");
    }
  }
  const projected = new Vector3();
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
  function project(dt = 0) {
    const used: Target[] = [];
    const w = innerWidth,
      h = innerHeight;
    const minY = h < 490 ? 62 : 96,
      maxY = h - (h < 490 ? 90 : 148);
    const smooth = dt > 0 && !still.matches ? 1 - Math.exp(-dt * 14) : 1;
    for (const t of targets) {
      if (t.button.hidden) continue;
      if (t.kind === "home") t.position.copy(roof(t.id));
      else
        t.position.y =
          t.kind === "site" ? level.sites.find((s) => s.id === t.id)!.crest + 0.4 : altitude(t.cell) + 0.6;
      const p = projected.copy(t.position).project(camera);
      t.px = ((p.x + 1) * w) / 2;
      t.py = ((1 - p.y) * h) / 2;
      const away = Math.abs(p.z) > 1 || t.px < 0 || t.px > w || t.py < 0 || t.py > h;
      t.line.style.visibility = t.button.style.visibility = away ? "hidden" : "";
      if (away) {
        t.placed = false;
        continue;
      }
      // Find the nearest free label position. Keep a leader to the actual
      // crossing when a cottage or field would otherwise cover it.
      const r = 24;
      let goalX = clamp(t.px, r + 3, w - r - 3),
        goalY = clamp(t.py - 28, minY, maxY);
      for (let k = 0; k < 120; k++) {
        const d = Math.sqrt(k) * 12;
        goalX = clamp(t.px + d * Math.sin(k * 2.4), r + 3, w - r - 3);
        goalY = clamp(t.py - 28 + d * Math.cos(k * 2.4), minY, maxY);
        if (used.every((a) => Math.hypot(goalX - a.gx, goalY - a.gy) > r + 24)) break;
      }
      t.gx = goalX;
      t.gy = goalY;
      // Smoothly damp collision offsets relative to the anchor so pins glide
      // smoothly during camera descent/orbit instead of teleporting across each other.
      const targetOx = goalX - t.px,
        targetOy = goalY - t.py;
      if (!t.placed || smooth >= 1) {
        t.ox = targetOx;
        t.oy = targetOy;
        t.placed = true;
      } else {
        t.ox += (targetOx - t.ox) * smooth;
        t.oy += (targetOy - t.oy) * smooth;
      }
      t.x = clamp(t.px + t.ox, r + 3, w - r - 3);
      t.y = clamp(t.py + t.oy, minY, maxY);
      used.push(t);
      t.button.style.transform = "translate(" + (t.x - 24) + "px," + (t.y - 24) + "px)";
      const { line } = t;
      line.style.height = Math.hypot(t.px - t.x, t.py - t.y) + "px";
      line.style.transform = `translate(${t.x}px,${t.y}px) rotate(${Math.atan2(t.x - t.px, t.py - t.y)}rad)`;
    }
  }
  function nearest(x: number, y: number) {
    let found: Target | undefined,
      distance = 25;
    for (const t of targets) {
      if (t.button.hidden || t.button.style.visibility === "hidden") continue;
      // The build badge sits in the corner of the 48px target.
      if (t.kind === "site" && Math.hypot(x - t.x - 15, y - t.y + 15) <= 9) return t;
      const d = Math.min(Math.hypot(t.x - x, t.y - y), Math.hypot(t.px - x, t.py - y) + 6);
      if (d < distance) {
        distance = d;
        found = t;
      }
    }
    return found;
  }
  valley.addEventListener("contextmenu", (event) => event.preventDefault());
  const down = new Set<number>();
  let tap: { id: number; x: number; y: number; target?: Target } | undefined;
  valley.addEventListener(
    "pointerdown",
    (e) => {
      down.add(e.pointerId);
      const press =
        down.size === 1 && e.button === 0
          ? { id: e.pointerId, x: e.clientX, y: e.clientY, target: nearest(e.clientX, e.clientY) }
          : undefined;
      tap = press;
      if (press?.target?.kind === "home") {
        const id = press.target.id;
        window.setTimeout(() => {
          if (tap !== press || !planning) return;
          tap = undefined;
          readMark(id);
        }, 500);
      }
    },
    true,
  );
  function moved(e: PointerEvent) {
    if (tap && Math.hypot(tap.x - e.clientX, tap.y - e.clientY) > 9) tap = undefined;
  }
  valley.addEventListener("pointermove", moved, true);
  valley.addEventListener(
    "pointerup",
    (e) => {
      moved(e);
      down.delete(e.pointerId);
      if (!planning && tap?.id === e.pointerId && !tap.target) inspect(tap.x, tap.y);
      const t = tap?.id === e.pointerId ? tap.target : undefined;
      tap = undefined;
      if (t && planning) pick(t.kind, t.id);
    },
    true,
  );
  for (const event of ["pointercancel", "lostpointercapture"])
    valley.addEventListener(
      event,
      (e) => {
        if (down.delete((e as PointerEvent).pointerId)) tap = undefined;
      },
      true,
    );
  window.addEventListener("blur", () => {
    tap = undefined;
    down.clear();
  });
  valley.addEventListener(
    "wheel",
    () => {
      tap = undefined;
    },
    { passive: true },
  );
  return {
    layer,
    refresh,
    project,
    enable() {
      layer.inert = false;
    },
  };
}
