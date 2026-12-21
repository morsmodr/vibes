import { Vector3, type Camera } from "three/webgpu";
import { centre, type Level, type Plan, type Cell } from "../reach/plan.ts";
import type { State } from "../reach/season.ts";
import { icon } from "./icons.ts";

type Kind = "site" | "home" | "field";
type Target = {
  kind: Kind;
  id: number;
  cell: Cell;
  button: HTMLButtonElement;
  position: Vector3;
  x: number;
  y: number;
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
    targets.push({ kind, id, cell, button, position, x: 0, y: 0, px: 0, py: 0 });
    layer.append(button);
  }
  for (const s of level.sites) add("site", s.id, centre(s));
  for (const h of level.homes) add("home", h.id, h);
  level.farms.forEach((f, i) => add("field", i, f));
  function refresh(plan: Plan, g: State) {
    planning = g.mode === "planning";
    const chosen = level.sites.find((s) => s.id === plan.site);
    for (const { kind, id, button } of targets) {
      const field = chosen?.fields[id];
      const selected = kind === "home" ? plan.raised.includes(id) : kind === "site" && id === plan.site;
      button.hidden = g.mode !== "planning" || (kind === "field" && !field);
      if (button.hidden) continue;
      let label = "",
        inside = "";
      if (kind === "home") {
        const h = level.homes[id],
          risk = chosen?.houses.includes(id);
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
          risk ? "Forecast flood risk" : "",
        ].filter(Boolean).join(" · ");
        const duration = h.standing
          ? `<span class="duration" style="width:${Math.min(24, h.standing * 3)}px"></span>`
          : "";
        inside = `<span class="house-sign${reached ? " high-water" : ""}">${icon(glyph)}${duration}</span>` +
          (risk ? "<b>!</b>" : selected ? "<b>↑</b>" : "");
      } else if (kind === "site") {
        label = selected ? "Clear the dam" : "Build here";
        inside = `<span class="crossing"><svg viewBox="0 0 32 32" aria-hidden="true" stroke="currentColor" stroke-width="2.4" fill="none">
          <path d="M6 6v16M26 6v16M6 10h20M6 15h20M6 20h20M2 25q4-4 8 0t8 0t8 0l4-2"/></svg></span>`;
      } else {
        const f = field!;
        label =
          g.farms[id].name +
          " field · " +
          ["No", "Some", "High"][f.dry] +
          " drying risk · " +
          ["No", "Some", "High"][f.flood] +
          " flood risk";
        const sun =
          '<svg width="14" height="14" viewBox="0 0 16 16" stroke="#ffe092" fill="none" stroke-width="1.6"><circle cx="8" cy="8" r="3.4"/><path d="M8 0v3m0 10v3M0 8h3m10 0h3M2 2l2 2m8 8 2 2M2 14l2-2m8-8 2-2"/></svg>';
        const wave =
          '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#abeaff" stroke-width="1.7"><path d="M0 5q4-4 8 0t8 0M0 10q4-4 8 0t8 0"/></svg>';
        inside = `<span class="risk">${f.dry ? `<em class="r${f.dry}">${sun}</em>` : ""}${f.flood ? `<em class="r${f.flood}">${wave}</em>` : ""}${!f.dry && !f.flood ? icon("plant") : ""}</span>`;
      }
      button.title = label;
      button.setAttribute("aria-label", label);
      if (kind !== "field") button.setAttribute("aria-pressed", String(selected));
      button.innerHTML = inside + "<i></i>";
    }
  }
  const projected = new Vector3();
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
  function project() {
    const used: Target[] = [];
    const w = innerWidth,
      h = innerHeight;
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
      t.button.style.visibility = away ? "hidden" : "";
      if (away) continue;
      // Find the nearest free label position. Keep a leader to the actual
      // crossing when a cottage or field would otherwise cover it.
      const r = 24;
      for (let k = 0; k < 120; k++) {
        const d = Math.sqrt(k) * 12;
        t.x = clamp(t.px + d * Math.sin(k * 2.4), r + 3, w - r - 3);
        t.y = clamp(t.py - 28 + d * Math.cos(k * 2.4), h < 490 ? 62 : 96, h - (h < 490 ? 90 : 148));
        if (used.every((a) => Math.hypot(t.x - a.x, t.y - a.y) > r + 24)) break;
      }
      used.push(t);
      t.button.style.transform = "translate(" + (t.x - 24) + "px," + (t.y - 24) + "px)";
      const line = t.button.querySelector("i")!;
      line.style.height = Math.hypot(t.px - t.x, t.py - t.y) + "px";
      line.style.transform = "rotate(" + Math.atan2(t.x - t.px, t.py - t.y) + "rad)";
    }
  }
  function nearest(x: number, y: number) {
    let found: Target | undefined,
      distance = 25;
    for (const t of targets) {
      if (t.button.hidden || t.button.style.visibility === "hidden") continue;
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
    refresh,
    project,
    enable() {
      layer.inert = false;
    },
  };
}
