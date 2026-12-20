// The screen: one line of ink on the sky, and a bank of cloud along the bottom that holds the
// tools and the year. Markup and state only; the look is in style.css (see design/target-frame.html).

import { MAX_FARMS } from "../farms.ts";
import type { GameState } from "../game.ts";
import { phaseAt, RUN_SECONDS, SEASON_SECONDS, SEASONS, WEATHER, type Phase } from "../weather.ts";
import { YEAR_BASE, YEAR_HEIGHT, YEAR_WIDTH, yearPaths } from "./year.ts";

export type Tool = "dig" | "fill" | "plant";
const TOOLS: [Tool, string][] = [["dig", "Dig"], ["fill", "Fill"], ["plant", "Plant a field"]];

const CLOUD_EDGE = Array.from({ length: 9 }, (_, k) =>
  `<ellipse cx="${(k * 200 + 40 * Math.sin(k * 2.1)).toFixed(0)}" cy="${(96 + 10 * Math.sin(k * 1.3)).toFixed(0)}" rx="190" ry="${(30 + 12 * Math.sin(k * 3.7)).toFixed(0)}"/>`).join("");

export interface HudOptions {
  title: string; // the day, or the practice valley
  practice: boolean;
  debug: boolean;
  onTool(tool: Tool): void;
}

export function createHud(root: HTMLElement, { title, practice, debug, onTool }: HudOptions) {
  root.innerHTML = `
    <div class="top">
      <div class="when"><div class="day">${title}</div><div class="season" id="season"></div></div>
      <div class="harvest"><b id="harvest">0</b><span>harvest</span></div>
    </div>
    <div class="bank" id="bank">
      <svg class="bank-edge" viewBox="0 0 1600 120" preserveAspectRatio="none" aria-hidden="true">
        <filter id="soft" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="16"/></filter>
        <g filter="url(#soft)">${CLOUD_EDGE}</g>
      </svg>
      <div class="controls">
        <div class="tools" role="group" aria-label="Tools">
          ${TOOLS.map(([tool, label], k) => `<button class="tool" data-tool="${tool}" aria-pressed="false" title="${label} (${k + 1})">${label}${tool === "plant" ? ` <span id="fields-left">${MAX_FARMS}</span>` : ""}</button>`).join("")}
        </div>
        <div class="notice" id="notice" role="status"></div>
      </div>
      <div class="result" id="result">
        <div class="sum"><b id="result-harvest"></b><span id="result-line"></span></div>
        <div class="acts">
          <button class="go" id="again">Play again</button>
          <button class="quiet" id="new">New valley</button>
          ${practice ? `<button class="quiet" id="today">Today's valley</button>` : ""}
        </div>
      </div>
      <div class="year" id="year" role="img" aria-label="The year's weather: rain above the line, drying below it">
        <div class="names">${SEASONS.map((s, k) => `<span style="left:${((k * SEASON_SECONDS) / RUN_SECONDS) * 100}%">${s}</span>`).join("")}</div>
        <svg viewBox="0 0 ${YEAR_WIDTH} ${YEAR_HEIGHT}" preserveAspectRatio="none">
          <path id="wet"/><path id="dry"/><rect class="line" x="0" y="${YEAR_BASE - 0.4}" width="${YEAR_WIDTH}" height="0.8"/>
        </svg>
        <div class="past" id="past"></div>
        <div class="now" id="now"></div>
      </div>
    </div>
    ${debug ? `<div class="debug" id="debug"></div>` : ""}`;

  const $ = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  const year = $("year"), now = $("now"), past = $("past"), notice = $("notice");
  const toolButtons = [...root.querySelectorAll<HTMLButtonElement>(".tool")];

  // Write to the page only when the words change.
  const shown = new Map<HTMLElement, string>();
  function write(el: HTMLElement, text: string) {
    if (shown.get(el) === text) return;
    shown.set(el, text);
    el.textContent = text;
  }

  let yearWidth = 0;
  const measure = () => { yearWidth = year.clientWidth; };
  addEventListener("resize", measure);
  measure();

  for (const b of toolButtons) b.onclick = () => onTool(b.dataset.tool as Tool);
  addEventListener("keydown", (e: KeyboardEvent) => {
    const tool = TOOLS[Number(e.key) - 1];
    if (tool && !e.metaKey && !e.ctrlKey) onTool(tool[0]);
  });

  const go = (seed: number | null) => {
    const params = new URLSearchParams(location.search);
    if (seed === null) params.delete("seed");
    else params.set("seed", String(seed));
    location.search = params.toString();
  };
  $("again").onclick = () => location.reload();
  $("new").onclick = () => go(Math.floor(Math.random() * 1e6));
  if (practice) $("today").onclick = () => go(null);

  let noticeTimer = 0;
  let phases: Phase[] = [];
  return {
    /** Height in pixels of the cloud bank while the player has the tools. */
    bankHeight: () => $("bank").offsetHeight,
    setTool(tool: Tool) {
      for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
    },
    setYear(p: Phase[]) {
      phases = p;
      const { wet, dry } = yearPaths(p);
      $("wet").setAttribute("d", wet);
      $("dry").setAttribute("d", dry);
    },
    /** time is run seconds, eased between the rules' updates so the playhead glides. */
    update(time: number, game: GameState) {
      if (!phases.length) return;
      const t = time / RUN_SECONDS;
      now.style.transform = `translateX(${(t * yearWidth).toFixed(1)}px)`;
      past.style.transform = `scaleX(${t.toFixed(4)})`; // what has happened fades; what is coming stays clear
      const season = SEASONS[Math.min(SEASONS.length - 1, Math.floor(time / SEASON_SECONDS))];
      write($("season"), game.ended ? "Year's end" : `${season} ${WEATHER[phases[phaseAt(phases, time)].kind].label.toLowerCase()}`);
      write($("harvest"), String(Math.floor(game.harvest)));
      const left = MAX_FARMS - game.farms.length;
      write($("fields-left"), String(left));
      toolButtons[2].classList.toggle("spent", left === 0);
      if (game.ended && root.dataset.screen !== "result") {
        const alive = game.farms.filter((f) => f.state !== "dead").length;
        write($("result-harvest"), String(Math.floor(game.harvest)));
        write($("result-line"), game.farms.length ? `harvest, with ${alive} of ${game.farms.length} fields alive` : "harvest. No fields were planted.");
        root.dataset.screen = "result";
      }
    },
    /** One line on the cloud, for a move the rules refused. */
    notice(text: string) {
      notice.textContent = text;
      notice.classList.add("show");
      clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => notice.classList.remove("show"), 2200);
    },
    debug(text: string) {
      if (debug) write($("debug"), text);
    },
  };
}

export type Hud = ReturnType<typeof createHud>;
