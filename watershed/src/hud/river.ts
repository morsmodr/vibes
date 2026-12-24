import { preference, type Quality } from "../view/quality.ts";
import { createValleyPicker } from "./valley.ts";
import { icon } from "./icons.ts";
import { yearPaths } from "./year.ts";
import { phaseAt, SEASONS, type Phase } from "../weather.ts";
import { comparison, share } from "../reach/history.ts";
import { tally, type Fate, type Match, type Plan } from "../reach/plan.ts";
import type { State } from "../reach/season.ts";
import type { Comparison } from "../comparison.worker.ts";

export function riverHud(
  root: HTMLElement,
  m: Match,
  retry: boolean,
  begin: () => void,
  inspect: (x: number, y: number) => void,
  onSwitchGraphics?: (next: Quality, saved: boolean) => void,
  getActiveQuality?: () => Quality,
) {
  const title = m.daily ? "Year " + m.daily.year + (retry ? " · Retry" : "") : "Practice · " + m.level.seed;
  root.innerHTML = `
    <div class="top">
      <div class="when">
        <button class="day" data-valley aria-haspopup="dialog">${title}${icon("down")}</button>
        <div class="season" id="season">Spring calm</div>
      </div>
      <div id="score"><span>${icon("home")} <b id="safe">5</b> homes</span>
        <span>${icon("plant")} <b id="grain">0</b> grain</span></div>
    </div>
    <section class="bank" id="bank">

      <div id="commands">
        <div id="guide"><div id="prompt" role="status"></div><div id="tally" role="img"><span></span><span></span></div></div>
        <button id="begin" class="go" disabled>${icon("play")}Start year</button>
      </div>
      <div id="event" role="status" hidden></div>
      <div id="forecast" role="img">
        <div class="names"><i>Spring</i><i>Summer</i><i>Autumn</i></div>
        <svg viewBox="0 0 300 58" preserveAspectRatio="none">
          <path id="wet" fill="#83d0d3"/><path id="dry" fill="var(--drought)"/>
          <path d="M0 41H300" stroke="currentColor" stroke-width="1"/>
          <rect id="past" width="0" height="58" fill="#0c1e23" opacity=".64"/>
          <path id="now" d="M0 0V58" stroke="var(--flag-bright)" stroke-width="2" vector-effect="non-scaling-stroke"/>
        </svg>
      </div>
      <section id="recap" hidden>
        <div id="total"></div><div id="versus" role="status"></div>
        <details id="causes"><summary></summary><div></div></details>
        <div class="actions">
          <button id="copy" class="go">Copy result</button>
          <button id="again">Retry</button><button data-valley>Practice</button>
        </div>
        <textarea hidden readonly id="share" aria-label="Copy this result"></textarea>
      </section>
    </section>
    <div id="message" role="status" hidden></div>
    <div id="quality-toast" popover="manual" aria-hidden="true" data-mode="performance"><i aria-hidden="true"></i><span></span></div>
    <div id="debug" hidden></div>`;
  const el = (id: string) => root.querySelector<HTMLElement>("#" + id)!;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const set = (id: string, text: string) => {
    if (el(id).textContent !== text) el(id).textContent = text;
  };
  const start = button("begin");
  start.onclick = begin;
  button("again").onclick = () => {
    const url = new URL(location.href);
    try {
      const saved = localStorage.getItem(preference);
      if (saved && saved === url.searchParams.get("quality")) url.searchParams.delete("quality");
    } catch { /* private browsing */ }
    if (url.href !== location.href) location.assign(url);
    else location.reload();
  };
  let phases: Phase[] = [],
    active = false,
    playing = false,
    other: Comparison | null | undefined;
  let timer = 0,
    qualityTimer = 0,
    guide = "";
  const day = m.daily ? "Year " + m.daily.year : "UTC";
  createValleyPicker(
    root,
    day,
    () => active || playing,
    () => {},
    { onSwitchGraphics, getActiveQuality },
  );
  function showGuide() {
    if (guide) return set("prompt", guide);
    const choice = m.level.sites.length === 2 ? "either" : "one";
    el("prompt").innerHTML = `Tap ${choice} <span class="site-action" role="img" aria-label="plus">${icon("plus")}</span> to build a dam`;
  }
  function notice(text: string) {
    clearTimeout(timer);
    if (!el("commands").hidden) {
      set("prompt", text);
      timer = window.setTimeout(showGuide, 2800);
      return;
    }
    el("message").hidden = false;
    set("message", text);
    timer = window.setTimeout(() => (el("message").hidden = true), 3200);
  }
  let qualityHideTimer = 0;
  function qualityNotice(mode: Quality, saved: boolean) {
    const toast = el("quality-toast");
    clearTimeout(qualityTimer);
    clearTimeout(qualityHideTimer);
    const bankH = el("bank").offsetHeight;
    toast.style.setProperty("--toast-bottom", `${Math.max(18, bankH + 10)}px`);
    toast.dataset.mode = mode;
    toast.querySelector("span")!.textContent =
      (mode === "cinematic" ? "Cinematic graphics" : "Performance graphics") +
      (saved ? "" : " · This visit only");
    try {
      if (typeof toast.showPopover === "function" && !toast.matches(":popover-open")) toast.showPopover();
    } catch { /* fallback to fixed z-index */ }
    // Ensure a frame boundary before flipping data-show so fade-in animates cleanly after showPopover.
    requestAnimationFrame(() => {
      toast.dataset.show = "true";
    });
    qualityTimer = window.setTimeout(() => {
      delete toast.dataset.show;
      qualityHideTimer = window.setTimeout(() => {
        try {
          if (typeof toast.hidePopover === "function" && toast.matches(":popover-open")) toast.hidePopover();
        } catch { /* ignore */ }
      }, 220);
    }, 2200);
  }
  function plan(p: Plan, locked = false) {
    const left = m.level.allowance - p.raised.length;
    active = p.site !== null || left !== m.level.allowance;
    start.disabled = p.site === null || locked;
    const { homes, fields } = tally(m.level, p);
    // Icons stay in place, so only the ones this choice changed move.
    for (const [row, glyph, fates] of [[0, "home", homes], [1, "plant", fields]] as const) {
      const box = el("tally").children[row];
      if (!box.children.length) box.innerHTML = fates.map(() => `<i>${icon(glyph)}</i>`).join("");
      fates.forEach((fate, i) => {
        const dot = box.children[i] as HTMLElement, before = dot.dataset.fate;
        if (before === fate) return;
        dot.dataset.fate = fate;
        if (before) dot.animate({ scale: [1, 1.25, 1] }, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 280);
      });
    }
    const read = (what: string, fates: Fate[]) =>
      what + ": " + [...new Set(fates)].map((f) => fates.filter((x) => x === f).length + " " + f).join(", ");
    el("tally").title = read("Homes", homes) + ". " + read("Fields", fields);
    el("tally").setAttribute("aria-label", el("tally").title);
    clearTimeout(timer);
    guide = p.site === null ? "" : left ? `Raise ${p.raised.length ? "1 more" : left} home${left === 1 ? "" : "s"}` : "Ready to start";
    showGuide();
  }
  /** One row for each cause. The numbers match the ones on the map and lead there. */
  function losses(g: State) {
    const rows = new Map<string, HTMLElement>();
    const same = other?.losses ?? [];
    const anyway = g.losses.map(({ x, y }) => same.some((l) => l.x === x && l.y === y));
    const all = anyway.length > 1 && anyway.every(Boolean);
    // A late comparison regroups the rows, so give the focus back to the same loss.
    const held = document.activeElement?.getAttribute("aria-label");
    for (const [i, { kind, x, y, reason }] of g.losses.entries()) {
      const place = (kind === "home" ? g.homes : g.farms).find((p) => p.x === x && p.y === y)!;
      const fate = !other || all ? "" : anyway[i] ? "Also lost if left alone" : "Survives if left alone";
      let row = rows.get(reason + fate);
      if (!row) {
        rows.set(reason + fate, (row = document.createElement("p")));
        row.innerHTML = `<span>${reason}<small>${fate}</small></span>`;
      }
      const go = document.createElement("button");
      go.innerHTML = `<b>${i + 1}</b>`;
      go.setAttribute("aria-label", `Loss ${i + 1}, ${place.name} ${kind}: ${reason}. Show on the map`);
      go.onclick = () => {
        (el("causes") as HTMLDetailsElement).open = false;
        inspect(x, y);
      };
      row.append(go);
    }
    const note = document.createElement("small");
    note.textContent = other && all ? "All of these are also lost if left alone" : "";
    el("causes").querySelector("div")!.replaceChildren(note, ...rows.values());
    if (held) el("causes").querySelectorAll("button").forEach((b) => b.getAttribute("aria-label") === held && b.focus());
  }
  function finish(g: State, control?: Comparison | null) {
    active = playing = false;
    const score = g.result!;
    other = control;
    set("versus", comparison(score, other));
    losses(g);
    if (!el("recap").hidden) return;
    clearTimeout(timer);
    el("message").hidden = true;
    el("recap").hidden = false;
    el("event").hidden = el("forecast").hidden = el("commands").hidden = true;
    root.classList.add("over");
    set("total", score.homesSaved + "/5 homes · " + score.harvest.toFixed(2) + " grain");
    const causes = el("causes");
    causes.hidden = !g.losses.length;
    causes.querySelector("summary")!.textContent =
      g.losses.length + " " + (g.losses.length === 1 ? "loss" : "losses") + " · See where";
    button("copy").onclick = async () => {
      const text = share(m, score, other);
      try {
        await navigator.clipboard.writeText(text);
        notice("Result copied");
      } catch {
        const area = el("share") as HTMLTextAreaElement;
        area.hidden = false;
        area.value = text;
        area.focus();
        area.select();
      }
    };
  }
  return {
    plan,
    finish,
    notice,
    qualityNotice,
    setYear(p: Phase[]) {
      phases = p;
      const paths = yearPaths(p);
      for (const kind of ["wet", "dry"] as const) el(kind).setAttribute("d", paths[kind]);
      const text = "Rain above, drying below. " + p.map((q) => q.kind + " at " + Math.round(q.start)).join(", ");
      el("forecast").setAttribute("aria-label", text);
      el("forecast").title = text;
    },
    update(time: number, g: State, overflow: boolean) {
      const weather = phases[phaseAt(phases, time)].kind;
      const season = SEASONS[g.season];
      set("season", g.ended ? "Year’s end" : season + " " + weather);
      root.classList.toggle("storm", !g.ended && weather === "storm");
      set("grain", String(Math.floor(g.harvest)));
      set("safe", String(g.homes.filter((h) => !h.loss).length));
      playing = g.mode === "playing" && !g.ended;
      if (g.mode === "playing") {
        el("commands").hidden = true;
        const message =
          time >= 200 && time < 217
            ? "Gate open"
            : time > 182 && time < 200
              ? "Gate opens in autumn"
              : overflow
                ? "Dam full · Spare water spills over"
                : "";
        el("event").hidden = !message;
        set("event", message);
        el("past").setAttribute("width", String(time));
        el("now").setAttribute("transform", "translate(" + time + " 0)");
      }
    },
    debug(text: string) {
      el("debug").hidden = false;
      set("debug", text);
    },
  };
}
