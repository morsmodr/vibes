import { preference, requested as graphics, type Quality } from "../view/quality.ts";
import { basin, request, practice, requested } from "../view/place.ts";
import { landscapeSeed } from "../view/landscape.ts";
import { icon } from "./icons.ts";

// Keep the human seed in practice links. The renderer and worker already share
// the resolved key from place.ts, including its encoded basin weather.
if (practice && requested !== request) {
  const url = new URL(location.href);
  url.searchParams.set("seed", String(requested));
  history.replaceState(history.state, "", url);
}

export const valleyName = practice ? (basin ? "Sandstone basin" : "Alpine valley") : "Today’s valley";

// Small horizon drawings distinguish the two choices even without colour.
const alpine = `<svg viewBox="0 0 140 56" aria-hidden="true">
  <circle cx="98" cy="17" r="10" fill="#ffdeb0"/>
  <path fill="#758e90" d="M0 35l24-17 11 6 18-13 22 20 16-8 8 1 8-5 33 17V56H0Z"/>
  <path fill="#a8c9cb" d="M13 45l22-15 5 2L67 5l19 20 5-1 24 22Z"/>
  <path fill="#f4f4e9" d="M49 23L67 5l17 18-11-5-4 6-5-9-7 8 1-5Z"/>
  <path fill="#517676" d="M0 29l24 4 17 7 8-3 25 7 20-9 16-2 30-11v34H0Z"/>
  <path fill="#294e4a" d="M0 36q33 13 67 10t73-14v24H0Z"/>
  <path fill="#bddada" d="M72 44q-16 3 0 4t-3 8H54q28-6 14-7t4-5"/>
</svg>`;
const basinArt = `<svg viewBox="0 0 140 56" aria-hidden="true">
  <circle cx="64" cy="20" r="12" fill="#ffdb96"/>
  <path fill="#b48568" d="M0 29l34-4 6-6h6l3 10 21 3 11-4 4-5 12-1 7 6 36-2v30H0Z"/>
  <path fill="#edb074" d="M0 14l16-1 2 6 6 2 2 11 13 4 24 5 31-7 3-7 6-2 2-13 24-1 2 6 9 1v38H0Z"/>
  <path fill="#ac6040" d="M0 14l10 1 3 16 14 6 18 5 46-3 9-6 8-3 3-12 15-1 3-5 11-1v45H0Z"/>
  <path fill="#67443a" d="M0 31q31 19 78 13t62-20v32H0Z"/>
  <path fill="#efc48e" d="M76 42q-25 3-7 5t-11 9H42q39-6 24-8t10-6"/>
</svg>`;

export interface ValleyPickerOptions {
  onSwitchGraphics?: (next: Quality, saved: boolean) => void;
  getActiveQuality?: () => Quality;
}

export function createValleyPicker(
  root: HTMLElement,
  day: string,
  hasProgress: () => boolean,
  onChoose: () => void,
  options: ValleyPickerOptions = {},
) {
  const dialog = document.createElement("dialog");
  dialog.id = "valley-picker";
  dialog.setAttribute("aria-labelledby", "picker-title");
  dialog.innerHTML = `
    <form>
      <header>
        <h2 id="picker-title">Choose a valley</h2>
        <button type="button" id="close-valley" aria-label="Close" autofocus>${icon("close")}</button>
      </header>
      <button id="daily" type="button" ${practice ? "" : "disabled"}>
        Today’s valley <span>${day}</span>${practice ? icon("arrow") : icon("check")}
      </button>
      <fieldset>
        <legend>Practice</legend>
        <div class="landscapes">
          <label>
            <input type="radio" name="landscape" value="alpine" ${basin ? "" : "checked"}>
            ${alpine}<span>Alpine</span>
          </label>
          <label>
            <input type="radio" name="landscape" value="basin" ${basin ? "checked" : ""}>
            ${basinArt}<span>Basin</span>
          </label>
        </div>
        <div class="seed-line">
          <label for="seed">Seed</label>
          <input id="seed" name="seed" type="text" inputmode="numeric" required autocomplete="off"
            aria-describedby="seed-help" value="${practice ? requested : 42}">
          <button id="shuffle" type="button" title="Random seed" aria-label="Random seed">${icon("shuffle")}</button>
        </div>
        <p id="seed-help">Seeds open a tested valley in this landscape. Some share the same terrain.</p>
      </fieldset>
      <div class="graphics-group">
        <p id="graphics-label" class="group-label">Graphics</p>
        <div class="mode-switch" role="radiogroup" aria-labelledby="graphics-label" aria-describedby="quality-note" data-selected="performance">
          <span class="mode-thumb" aria-hidden="true"></span>
          <label>
            <input type="radio" name="quality" value="performance">
            <span>Performance</span>
          </label>
          <label>
            <input type="radio" name="quality" value="cinematic">
            <span>Cinematic</span>
          </label>
        </div>
        <p id="quality-note" role="status"></p>
      </div>
      <p id="leave-warning" hidden>Switching valleys ends your current year.</p>
      <button class="go" id="open-valley" type="submit">Open valley</button>
    </form>`;
  root.append(dialog);

  const modeSwitch = dialog.querySelector<HTMLElement>(".mode-switch")!;
  const qualityRadios = [...dialog.querySelectorAll<HTMLInputElement>('input[name="quality"]')];
  const note = dialog.querySelector<HTMLElement>("#quality-note")!;
  const leaveWarning = dialog.querySelector<HTMLElement>("#leave-warning")!;
  let active: Quality = graphics;
  let storageBlocked = false;
  const form = dialog.querySelector("form")!;
  const seed = dialog.querySelector<HTMLInputElement>("#seed")!;
  const open = dialog.querySelector<HTMLButtonElement>("#open-valley")!;
  const select = () => form.querySelector<HTMLInputElement>("input[name=landscape]:checked")!.value;

  function explain() {
    if (options.getActiveQuality) active = options.getActiveQuality();
    const fallback = document.documentElement.dataset.backend === "webgl2";
    const forcedCpu = new URLSearchParams(location.search).has("cpu");
    const activeChoice: Quality = fallback ? "performance" : active;
    modeSwitch.dataset.selected = activeChoice;
    modeSwitch.dataset.disabled = String(fallback);
    modeSwitch.setAttribute("aria-disabled", String(fallback));
    for (const radio of qualityRadios) {
      radio.disabled = fallback;
      radio.checked = radio.value === activeChoice;
    }
    note.textContent = fallback
      ? (forcedCpu ? "Compatibility mode (?cpu). Cinematic needs WebGPU." : "Cinematic needs WebGPU, which is not available in this browser.")
      : storageBlocked
        ? "Active for this visit. This browser blocks saved preferences."
        : activeChoice === "cinematic"
          ? "Painterly gallery finish, contact shadows, sunlit halation, and full native detail. Press P to tune or H for clean print view."
          : "Crisp native 1080p+, smoother motion, and lighter battery use. Targets 60+ fps.";
  }

  function validate() {
    const value = Number(seed.value);
    const valid = /^\d+$/.test(seed.value) && value < 2 ** 33;
    const same = practice && valid && landscapeSeed(value, select()) === request;
    seed.setCustomValidity(valid ? "" : "Enter a whole number from 0 to 8589934591.");
    open.disabled = same;
    open.textContent = same ? "Current valley" : "Open valley";
    leaveWarning.hidden = !(hasProgress() && (!same || practice));
  }

  for (const radio of qualityRadios) {
    radio.onchange = () => {
      if (!radio.checked) return;
      const chosen: Quality = radio.value === "cinematic" ? "cinematic" : "performance";
      if (chosen === active) return;
      active = chosen;
      storageBlocked = false;
      try { localStorage.setItem(preference, active); }
      catch { storageBlocked = true; }
      options.onSwitchGraphics?.(chosen, !storageBlocked);
      explain();
    };
  }

  function applyUrlQuality(url: URL) {
    let persisted = false;
    try { persisted = localStorage.getItem(preference) === active; } catch { /* blocked */ }
    if (persisted) url.searchParams.delete("quality");
    else if (storageBlocked || url.searchParams.has("quality")) url.searchParams.set("quality", active);
  }

  function navigate(daily: boolean) {
    const url = new URL(location.href);
    if (daily) {
      url.searchParams.delete("landscape");
      url.searchParams.delete("seed");
    } else {
      url.searchParams.set("landscape", select());
      url.searchParams.set("seed", String(Number(seed.value)));
    }
    applyUrlQuality(url);
    location.assign(url);
  }

  form.oninput = (event) => {
    if ((event.target as HTMLElement | null)?.getAttribute("name") === "quality") return;
    validate();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!open.disabled) navigate(false);
  };
  dialog.querySelector<HTMLButtonElement>("#shuffle")!.onclick = () => {
    seed.value = String(Math.floor(Math.random() * 1_000_000));
    validate();
  };
  dialog.querySelector<HTMLButtonElement>("#daily")!.onclick = () => navigate(true);
  dialog.querySelector<HTMLButtonElement>("#close-valley")!.onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };

  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-valley]")) {
    button.onclick = () => {
      onChoose();
      form.reset();
      explain();
      validate();
      dialog.showModal();
    };
  }
  return dialog;
}
