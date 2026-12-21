import { createValleyPicker, valleyName } from "./valley.ts";
import { formatResult, homesVsLeftAlone, type Result } from "../daily.ts";
import { icon } from "./icons.ts";
import { MAX_FARMS } from "../farms.ts";
import type { Loss, YearState } from "../contract.ts";
import { phaseAt, RUN_SECONDS, SEASON_SECONDS, SEASONS, WEATHER, type Phase } from "../weather.ts";
import { YEAR_BASE, YEAR_HEIGHT, YEAR_WIDTH, yearPaths } from "./year.ts";

export type Tool = "dig" | "fill" | "plant";
const TOOLS: [Tool, string][] = [["dig", "Dig"], ["fill", "Fill"], ["plant", "Plant a field"]];

const hints = {
  dig: "Drag to lower the ground and guide water.",
  fill: "Drag to raise the ground and hold water back.",
  plant: "Tap dry ground to preview a crop, then confirm with Plant.",
};

export interface HudOptions {
  day: string;
  hasProgress(): boolean;
  onChoose(): void;
  practice: boolean;
  debug: boolean;
  canEdit(): boolean;
  onStart(): void;
  onHomes(): void;
  onTool(tool: Tool): void;
}

export function createHud(root: HTMLElement, { day, practice, debug, onTool, onStart, onHomes, canEdit, hasProgress, onChoose }: HudOptions) {
  root.innerHTML = `
    <div class="top">
      <div class="when">
        <button class="day" data-valley aria-haspopup="dialog" aria-label="Choose a valley, ${valleyName}">${valleyName} ${icon("down")}</button>
        <div class="season" id="season"></div>
        <div class="supply">${icon("sandbags")}<span id="sandbags" role="status"></span></div>
        <button id="start">Start spring</button>
      </div>
      <div class="harvest">
        <button class="homes" aria-haspopup="dialog" aria-controls="home-map" title="Show homes on the map">
          <span>${icon("home")}<span id="homes"></span>${icon("down")}</span>
          <span id="floods" hidden></span>
        </button>
        <span id="yield" hidden><b id="harvest">0</b> harvest</span>
      </div>
    </div>
    <div class="bank" id="bank">
      <div class="controls">
        <div class="tools" role="group" aria-label="Tools">
          ${TOOLS.map(([tool, label], k) => `<button class="tool" data-tool="${tool}" aria-pressed="false" aria-label="${label}" aria-keyshortcuts="${k + 1}" data-tip="${label} · ${hints[tool]}">${icon(tool)}</button>`).join("")}
        </div>
        <button class="earth" data-tip="Digging, filling and levelling fields use earth. This supply lasts all year.">Earth left
          <b class="earth-value" aria-hidden="true"><span></span><span></span><span></span>%</b>
        </button>
      </div>
      <div class="notice" id="notice" role="status"></div>
      <details id="losses" hidden><summary></summary><ol></ol></details>
      <div class="result" id="result">
        <div class="sum">
          <div id="result-title"></div>
          <button id="result-line" aria-haspopup="dialog" aria-controls="home-map" title="Show water paths"><span></span>${icon("arrow")}</button>
          <div id="comparison" aria-live="polite" hidden></div>
          <div id="result-score"></div>
          <div class="acts">
            <button class="go" id="copy">Copy result</button>
            <button class="quiet" id="again">Play again</button>
            <button class="quiet" data-valley aria-haspopup="dialog">Choose a valley</button>
          </div>
          <textarea id="share" hidden readonly aria-label="Select and copy your result"></textarea>
        </div>
        <div class="recap">
          <ul id="saved-homes"></ul>
          <details id="year-losses">
            <summary></summary>
            <ol id="history"></ol>
          </details>
        </div>
      </div>
      <div class="year" id="year" role="button" tabindex="0" data-tip="Blue shows rain. Gold shows drying. The vertical line marks your place in the year." aria-label="The year's weather: rain above the line, drying below it">
        <div class="names" aria-hidden="true">${SEASONS.map(s => `<span>${s}</span>`).join("")}</div>
        <svg viewBox="0 0 ${YEAR_WIDTH} ${YEAR_HEIGHT}" preserveAspectRatio="none">
          <path id="wet"/><path id="dry"/><rect class="line" x="0" y="${YEAR_BASE - 0.4}" width="${YEAR_WIDTH}" height="0.8"/>
        </svg>
        <div class="past" id="past"></div>
        <div class="now" id="now"></div>
      </div>
    </div>
    <div id="hint" role="tooltip" hidden></div>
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

  // Keep all glyphs rasterized. The first edit changes 100% to 99%
  // while the same frame also refreshes the terrain and its shadows.
  const earth = root.querySelector<HTMLButtonElement>(".earth")!;
  const digits = [...earth.querySelectorAll<HTMLElement>(".earth-value span")];
  const glyphs = "0123456789< ";
  for (const digit of digits) digit.textContent = [...glyphs].join("\n");
  let previousAmount = "";
  function showEarth(fraction: number) {
    const amount = fraction > 0 && fraction < .01 ? "<1" : String(Math.floor(fraction * 100));
    if (amount === previousAmount) return;
    previousAmount = amount;
    earth.setAttribute("aria-label", "Earth left " + amount + "%");
    const text = amount.padStart(3);
    for (let i = 0; i < digits.length; i++)
      digits[i].style.transform = "translateY(-" + glyphs.indexOf(text[i]) * 1.5 + "em)";
  }

  let yearWidth = 0;
  const measure = () => { yearWidth = year.clientWidth; };
  new ResizeObserver(measure).observe(year);
  measure();

  const controls = root.querySelector<HTMLElement>(".controls")!;
  const losses = root.querySelector<HTMLDetailsElement>("#losses")!;
  const start = root.querySelector<HTMLButtonElement>("#start")!;
  const homes = $("homes");
  const bags = $("sandbags");
  const locate = root.querySelector<HTMLButtonElement>(".homes")!;
  locate.onclick = () => { dismiss(); onHomes(); };
  const picker = createValleyPicker(root, day, hasProgress, onChoose);
  // A tap selects a tool immediately. Its explanation never requires a second tap.
  const hint = $("hint");
  let hideTimer = 0;
  let hovering: HTMLElement | undefined;
  function dismiss() {
    clearTimeout(hideTimer);
    hint.hidden = true;
    hovering = undefined;
  }
  function positionHint(el: HTMLElement, temporary: boolean) {
    hint.hidden = false;
    const box = el.getBoundingClientRect();
    const centre = box.left + box.width / 2;
    hint.style.left = Math.max(12, Math.min(innerWidth - hint.offsetWidth - 12, centre - hint.offsetWidth / 2)) + "px";
    if (temporary) hideTimer = window.setTimeout(dismiss, 2800);
  }
  function explain(el: HTMLElement, temporary = false) {
    dismiss();
    hint.textContent = el.dataset.tip!;
    positionHint(el, temporary);
  }
  for (const el of root.querySelectorAll<HTMLElement>("[data-tip]")) {
    el.setAttribute("aria-description", el.dataset.tip!);
    // A layout transition under a stationary cursor can fire pointerenter.
    el.addEventListener("pointermove", e => {
      if (e.pointerType === "mouse" && hovering !== el) {
        explain(el);
        hovering = el;
      }
    });
    el.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") dismiss(); });
    el.addEventListener("focus", () => { if (el.matches(":focus-visible")) explain(el); });
    el.addEventListener("blur", dismiss);
    el.addEventListener("click", () => explain(el, true));
  }
  year.onkeydown = e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); year.click(); }
  };
  addEventListener("pointerdown", dismiss, true);
  addEventListener("resize", dismiss);
  start.onclick = () => { if (canEdit()) { start.disabled = true; onStart(); } };
  for (const b of toolButtons) b.onclick = () => { if (canEdit() && b.ariaDisabled !== "true") onTool(b.dataset.tool as Tool); };
  addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") dismiss();
    if (picker.open || !canEdit() || toolButtons[Number(e.key) - 1]?.ariaDisabled === "true") return;
    const tool = TOOLS[Number(e.key) - 1];
    if (tool && !e.metaKey && !e.ctrlKey) onTool(tool[0]);
  });

  $("result-line").onclick = onHomes;
  $("again").onclick = () => location.reload();
  function finish(game: YearState, result: Result, saved: Loss[]) {
    // A practice seed can also be a valid calendar date.
    const score = practice ? { ...result, day: "practice", year: 0 } : result;
    const text = formatResult(score);
    write($("result-title"), practice ? "Practice year" : `Watershed, Year ${score.year}`);
    write($("result-line").querySelector("span")!, `${score.homesSaved} of 5 homes safe`);
    const comparison = $("comparison");
    comparison.hidden = score.leftAlone === undefined;
    if (score.leftAlone !== undefined) write(comparison, homesVsLeftAlone(score.homesSaved, score.leftAlone));
    write($("result-score"), `${Number(score.harvest.toFixed(2))} harvest · ${Number(score.earthUsed.toFixed(2))} earth moved`);
    root.style.setProperty("--saved-count", String(saved.length));
    $("saved-homes").replaceChildren(...saved.map(loss => {
      const item = document.createElement("li");
      const match = /^The (.+ home) flooded(.*)$/.exec(loss.reason);
      item.textContent = match ? `You saved the ${match[1]}. Left alone, it flooded${match[2]}`
        : `You saved a home. Left alone, ${loss.reason.replace(/^The /, "the ")}`;
      return item;
    }));
    const yearLosses = $("year-losses") as HTMLDetailsElement;
    if (!yearLosses.querySelector("summary")!.textContent) yearLosses.open = innerWidth > 760;
    yearLosses.hidden = !game.losses.length;
    write(yearLosses.querySelector("summary")!, game.losses.length === 1 ? "1 loss this year" : `${game.losses.length} losses this year`);
    $("history").replaceChildren(...game.losses.map(loss => {
      const item = document.createElement("li");
      item.textContent = loss.reason;
      return item;
    }));
    const copy = $("copy");
    const field = root.querySelector<HTMLTextAreaElement>("#share")!;
    field.value = text;
    if (!field.hidden) field.select();
    write(copy, "Copy result");
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        write(copy, "Copied");
        window.setTimeout(() => write(copy, "Copy result"), 2000);
      } catch {
        field.hidden = false;
        field.focus();
        field.select();
      }
    };
  }

  let noticeTimer = 0;
  let previous: YearState | undefined;
  let phases: Phase[] = [];
  return {
    finish,
    /** Visible height of the lower controls. */
    bankHeight: () => $("bank").offsetHeight,
    setTool(tool: Tool) {
      for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
    },
    guideHint(season: string | undefined, stroke: string, note: string) {
      dismiss();
      hint.replaceChildren();
      if (season) {
        const water = document.createElement("span");
        water.className = "flow-key";
        water.textContent = season + " flow";
        hint.append(water);
      }
      if (note) hint.append(note);
      if (stroke) {
        const line = document.createElement("span");
        line.className = "stroke-key";
        line.textContent = stroke;
        hint.append(line);
      }
      if (hint.childNodes.length) positionHint(toolButtons[1], true);
    },
    setYear(p: Phase[]) {
      phases = p;
      const { wet, dry } = yearPaths(p);
      $("wet").setAttribute("d", wet);
      $("dry").setAttribute("d", dry);
    },
    /** time is run seconds, eased between the rules' updates so the playhead glides. */
    update(time: number, game: YearState) {
      if (!phases.length) return;
      const t = time / RUN_SECONDS;
      now.style.transform = `translateX(${(t * yearWidth).toFixed(1)}px)`;
      past.style.transform = `scaleX(${t.toFixed(4)})`; // what has happened fades; what is coming stays clear
      const season = SEASONS[game.season];
      const weather = phases[phaseAt(phases, time)].kind;
      root.classList.toggle("storm", weather === "storm" && !game.ended);
      if (previous !== game) {
        if (previous?.mode !== game.mode) {
          dismiss();
          root.dataset.screen = game.mode === "over" ? "result" : game.mode;
          controls.inert = game.mode !== "planning";
          $("result").inert = !game.ended;
          start.disabled = controls.inert;
          write(start, `Start ${season.toLowerCase()}`);
          losses.open = false;
          locate.disabled = controls.inert;
          // The boundary tick belongs to the season that just finished.
          const recent = controls.inert ? [] : game.losses.filter(l => l.atSec > (game.season - 1) * SEASON_SECONDS);
          const fields = recent.filter(l => l.kind === "field");
          const floods = recent.length - fields.length;
          $("floods").hidden = !floods;
          if (floods) write($("floods"), `${floods} flooded in ${SEASONS[game.season - 1].toLowerCase()}`);
          losses.hidden = !fields.length;
          if (!losses.hidden) {
            const count = fields.length;
            losses.querySelector("summary")!.textContent = count === 1 ? "1 field lost" : `${count} fields lost`;
            losses.querySelector("ol")!.replaceChildren(...fields.map(loss => {
              const item = document.createElement("li");
              item.textContent = loss.reason;
              return item;
            }));
            losses.open = count === 1;
          }
          notice.classList.remove("show");
        }
        const saved = game.homes.filter(h => !h.loss).length;
        write(homes, `${saved} ${saved === 1 ? "home" : "homes"} safe`);
        if (game.mode === "playing") {
          write(bags, `${game.sandbags} ${game.sandbags === 1 ? "sandbag" : "sandbags"}`);
          if (previous && game.sandbags < previous.sandbags) notice.classList.remove("show");
        }
        showEarth(1 - game.earth.used / game.earth.limit);
        $("yield").hidden = game.harvest < 1;
        const left = MAX_FARMS - game.farms.length;
        const plant = toolButtons[2];
        plant.setAttribute("aria-disabled", String(!left));
        plant.dataset.tip = left ? `Plant a field · ${hints.plant} ${left} left.` : "No fields left to plant this year.";
        plant.setAttribute("aria-description", plant.dataset.tip);
        previous = game;
      }
      write($("season"), game.ended ? "Year's end" : `${season} ${WEATHER[weather].label.toLowerCase()}`);
      write($("harvest"), String(Math.floor(game.harvest)));
    },
    /** One line above the controls, for a move the rules refused. */
    notice(text: string) {
      dismiss();
      losses.open = false;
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
