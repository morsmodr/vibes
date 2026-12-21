import { preference, requested as graphics } from "../view/quality.ts";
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

export function createValleyPicker(root: HTMLElement, day: string, hasProgress: () => boolean, onChoose: () => void) {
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
      <div class="graphics">
        <label for="quality">Graphics</label>
        <select id="quality" aria-describedby="quality-note">
          <option value="performance">Performance</option>
          <option value="cinematic">Cinematic</option>
        </select>
      </div>
      <p id="quality-note" role="status"></p>
      <button type="button" id="apply-quality" hidden>Reopen with these graphics</button>
      <p id="leave-warning" hidden>Switching valleys ends your current year.</p>
      <button class="go" id="open-valley" type="submit">Open valley</button>
    </form>`;
  root.append(dialog);

  const quality = dialog.querySelector<HTMLSelectElement>("#quality")!;
  const note = dialog.querySelector<HTMLElement>("#quality-note")!;
  const apply = dialog.querySelector<HTMLButtonElement>("#apply-quality")!;
  let next = graphics;
  function explain() {
    const fallback = document.documentElement.dataset.backend === "webgl2";
    quality.disabled = fallback;
    quality.value = fallback ? "performance" : next;
    apply.hidden = fallback || next===graphics || hasProgress();
    note.textContent = fallback ? "WebGL2 uses Performance. Cinematic requires WebGPU."
      : next!==graphics ? "Saved for the next valley." :
      next==="cinematic" ? "Full detail and river wakes. Uses more power." : "Adjusts detail for smoother motion.";
  }
  quality.onchange = () => {
    next = quality.value==="cinematic" ? "cinematic" : "performance";
    explain();
    try { localStorage.setItem(preference,next); }
    catch { note.textContent = "This browser cannot save preferences. Applies on reopening here."; }
  };
  apply.onclick = () => {
    if (hasProgress()) return;
    const url = new URL(location.href);
    url.searchParams.set("quality",next);
    location.assign(url);
  };
  const form = dialog.querySelector("form")!;
  const seed = dialog.querySelector<HTMLInputElement>("#seed")!;
  const open = dialog.querySelector<HTMLButtonElement>("#open-valley")!;
  const select = () => form.querySelector<HTMLInputElement>("input[name=landscape]:checked")!.value;
  function validate() {
    const value = Number(seed.value);
    // The first uint32 range is for ordinary seeds, the next for saved Basin keys.
    const valid = /^\d+$/.test(seed.value) && value < 2 ** 33;
    seed.setCustomValidity(valid ? "" : "Enter a whole number from 0 to 8589934591.");
    const same = practice && valid && landscapeSeed(value, select()) === request;
    open.disabled = same;
    open.textContent = same ? "Current valley" : "Open valley";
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
    if(url.searchParams.has("quality") || next!==graphics) url.searchParams.set("quality",next);
    location.assign(url);
  }

  form.oninput = validate;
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
      dialog.querySelector<HTMLElement>("#leave-warning")!.hidden = !hasProgress();
      dialog.showModal();
    };
  }
  return dialog;
}
