// One camera for the map. The player's orbit, zoom and brush stay where they were.
import * as THREE from "three/webgpu";
import type { YearState } from "../contract.ts";
import type { UntouchedLoss } from "../comparison.worker.ts";
import { SEASON_SECONDS, SEASONS } from "../weather.ts";
import { suggest, type Ground, type Stroke } from "./earthwork.ts";
import { drawing } from "./flow.ts";
import type { Cell, Traces } from "./runoff.ts";
import { icon } from "./icons.ts";

type Home = YearState["homes"][number];

// Fit the actual rooftops between the title and the explanation, including
// after rotation or a font load. A portrait screen may need a wider view
// than the normal orbit allows.
function frame(camera: THREE.PerspectiveCamera, roofs: THREE.Vector3[], area: DOMRect) {
  const w = innerWidth, h = innerHeight;
  const mid = new THREE.Box3().setFromPoints(roofs).getCenter(new THREE.Vector3());
  // On a phone widen the lens instead of pulling back into storm clouds.
  const portrait = THREE.MathUtils.smoothstep(h / w, 1, 2.1);
  camera.fov = 54 + 38 * portrait;
  const direction = new THREE.Vector3(.04, .91, .41 - .25 * portrait).normalize();
  const lift = 20; // centre the pins just above the roofs
  camera.setViewOffset(w, h, 0, (h - area.top - area.bottom) / 2 - lift, w, h);
  const points = roofs.map(() => new THREE.Vector3());
  for (let distance = 110; ; distance *= 1.04) {
    camera.position.copy(mid).addScaledVector(direction, distance);
    camera.lookAt(mid);
    camera.updateMatrixWorld();
    for (const [i, p] of points.entries()) {
      p.copy(roofs[i]).project(camera);
      p.set((1 + p.x) * w / 2, (1 - p.y) * h / 2 - lift, 0);
    }
    if (distance >= 1200 || points.every(p =>
      p.x >= 30 && p.x <= w - 30 && p.y >= area.top + 24 && p.y <= area.bottom - 28
    )) return points;
  }
}

export function createHomeMap(root: HTMLElement, view: THREE.PerspectiveCamera, ground: Ground, cancel: () => void,
  groundHistory: readonly Float32Array[]) {
  const camera = view.clone();
  const draw = drawing(camera, ground);
  const dialog = document.createElement("dialog");
  dialog.id = "home-map";
  dialog.setAttribute("aria-label", "Homes");
  dialog.innerHTML = `
    <header>
      <h2 id="home-title"></h2>
      <button id="all-homes" hidden>${icon("arrow")} All homes</button>
      <button id="back-valley" autofocus>Back to valley</button>
    </header>
    <div class="roofs"></div>
    <svg id="paths" aria-hidden="true"></svg>
    <footer>
      <div class="flood-note" aria-live="polite"></div>
      <button id="next-flood" aria-label="Show next flooded home"><span></span>${icon("arrow")}</button>
    </footer>
    <div id="home-tools" hidden>
      <button class="tool" data-stroke="dig" title="Dig a drain">${icon("dig")} Dig</button>
      <button class="tool" data-stroke="fill" title="Fill a bank">${icon("fill")} Fill</button>
      <span id="supply"></span>
    </div>
    <div id="map-key" role="status" hidden></div>
    <div id="map-notice" role="status" hidden></div>`;
  root.append(dialog);
  const area = dialog.querySelector<HTMLElement>(".roofs")!;
  const title = dialog.querySelector("h2")!;
  const paths = dialog.querySelector<SVGElement>("#paths")!;
  const footer = dialog.querySelector("footer")!;
  const next = footer.querySelector("button")!;
  const note = footer.querySelector<HTMLElement>(".flood-note")!;
  const back = dialog.querySelector<HTMLButtonElement>("#all-homes")!;
  const close = dialog.querySelector<HTMLButtonElement>("#back-valley")!;
  const tools = dialog.querySelector<HTMLElement>("#home-tools")!;
  const buttons = tools.querySelectorAll("button");
  const supply = tools.querySelector("span")!;
  const key = dialog.querySelector<HTMLElement>("#map-key")!;
  const notice = dialog.querySelector<HTMLElement>("#map-notice")!;
  let roofs: THREE.Vector3[] = [], homes: Home[] = [], flooded: Home[] = [];
  let rescued: ReadonlyMap<number, UntouchedLoss> = new Map();
  let traces: Traces = {};
  let game: YearState;
  let selected: Home | undefined;
  let detail: Home | undefined;
  let tool: Stroke = "fill";
  let guides: Record<Stroke, Cell[]> = { fill: [], dig: [] };
  let timer = 0;

  // Pin the proposed stroke while drawing. Reproject it on the changed
  // ground, but only choose a new route on the next visit to the home.
  function paint() {
    if (!dialog.open) return;
    if (detail) {
      const loss = rescued.get(detail.id);
      // A rescued home has two histories. Never substitute the player's
      // autumn flow for missing evidence from the untouched flood.
      const trace = loss ? loss.trace : traces[detail.id];
      const changed = loss && draw.earthworks(detail, groundHistory[0],
        groundHistory[Math.ceil(loss.atSec / SEASON_SECONDS)]);
      const guide = !tools.hidden && game.earth.limit - game.earth.used >= 1 ? guides[tool] : [];
      paths.innerHTML = (changed || "") + (trace ? draw.flow(trace.path) : "") + draw.stroke(guide);
      const season = trace && SEASONS[Math.ceil(trace.at / SEASON_SECONDS) - 1];
      const hint = tools.hidden ? "" : guide.length ? "<span class='guide'>Suggested stroke</span>"
        : game.earth.limit - game.earth.used < 1 ? "Earth depleted"
        : tool === "dig" ? "No dry outlet" : "No clear bank";
      const legend = loss
        ? (trace ? "<span>Flow if left alone</span>" : "") + (changed ? "<span class='works'>Your changes</span>" : "")
        : (season ? `<span>${season} flow</span>` : "") + hint;
      if (legend !== key.dataset.legend) {
        key.dataset.legend = legend;
        key.innerHTML = legend;
      }
      key.hidden = !legend;
    } else {
      paths.innerHTML = homes.map(h => traces[h.id] ? draw.flow(traces[h.id].path, true) : "").join("");
      key.hidden = true;
    }
  }

  function layout() {
    if (!dialog.open) return;
    const box = area.getBoundingClientRect();
    if (detail) draw.focus(detail, box);
    else {
      const points = frame(camera, roofs, box);
      for (const [i, p] of points.entries()) {
        const pin = area.children[i] as HTMLElement;
        pin.style.left = p.x + "px";
        pin.style.top = p.y + "px";
      }
    }
    paint();
  }
  new ResizeObserver(layout).observe(area);

  function explainRescue(home: Home) {
    const loss = rescued.get(home.id);
    note.textContent = loss ? loss.reason.replace(/^The .+? home flooded/, "Left alone, this home flooded") : "Home safe";
    paths.classList.toggle("untouched", !!loss);
  }

  function select(home: Home | undefined) {
    selected = home;
    const index = home ? flooded.indexOf(home) : -1;
    note.textContent = home?.loss?.reason ?? (game.ended ? "All homes safe" : "Choose a home to protect");
    next.hidden = flooded.length < 2 || !!detail;
    next.querySelector("span")!.textContent = `${index + 1} of ${flooded.length}`;
    for (const [i, h] of homes.entries()) {
      if (h.loss) area.children[i].setAttribute("aria-pressed", String(h === home));
    }
  }

  function zoom(home?: Home) {
    cancel();
    detail = home;
    paths.classList.remove("untouched");
    notice.hidden = true;
    back.hidden = !home;
    title.hidden = !!home;
    area.classList.toggle("close-up", !!home);
    tools.hidden = game.ended || !home || !!home.loss;
    footer.hidden = !tools.hidden;
    if (home?.loss) select(home);
    else if (home && game.ended) {
      next.hidden = true;
      explainRescue(home);
    } else if (home) {
      guides = suggest(home, traces[home.id], game, ground);
      choose(guides.fill.length || !guides.dig.length ? "fill" : "dig");
    } else select(selected);
    layout();
    if (home) back.focus({ preventScroll: true });
    else close.focus({ preventScroll: true });
  }

  function choose(stroke: Stroke) {
    cancel();
    tool = stroke;
    buttons.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.stroke === tool)));
    paint();
  }
  buttons.forEach(b => b.onclick = () => choose(b.dataset.stroke as Stroke));
  close.onclick = () => { cancel(); dialog.close(); };
  back.onclick = () => zoom();
  next.onclick = () => {
    select(flooded[(flooded.indexOf(selected!) + 1) % flooded.length]);
    layout();
  };
  dialog.oncancel = e => { if (detail) { e.preventDefault(); zoom(); } };
  dialog.onclose = cancel;
  dialog.onclick = e => { if (!detail && e.target === area) dialog.close(); };
  dialog.onkeydown = e => {
    if (tools.hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "1" || e.key === "2") choose(e.key === "1" ? "dig" : "fill");
  };
  function update(state: YearState) {
    game = state;
    const left = 100 * (1 - game.earth.used / game.earth.limit);
    supply.textContent = `Earth ${left > 0 && left < 1 ? "<1" : Math.floor(left)}%`;
    if (dialog.open && detail && !tools.hidden) paint();
  }

  function markRescues(saved: ReadonlyMap<number, UntouchedLoss>) {
    rescued = saved;
    // The comparison can finish while the player is inspecting the map.
    for (const [i, h] of homes.entries()) {
      if (!saved.has(h.id)) continue;
      const pin = area.children[i];
      pin.classList.add("saved");
      pin.innerHTML = `<span>${icon("saved")}</span>`;
      pin.setAttribute("aria-label", `You saved home ${h.id + 1}. Show flow if left alone.`);
      if (dialog.open && detail === h) {
        explainRescue(h);
        layout();
      }
    }
  }
  return {
    markRescues,
    get open() { return dialog.open; },
    get brush() { return dialog.open && !tools.hidden ? tool : null; },
    get suggestion() { return dialog.open && !tools.hidden && game.earth.limit - game.earth.used >= 1 ? guides[tool] : undefined; },
    paths,
    camera, area, update,
    notice(text: string) {
      notice.textContent = text;
      notice.hidden = false;
      clearTimeout(timer);
      timer = window.setTimeout(() => notice.hidden = true, 1700);
    },
    show(state: YearState, flow: Traces, roof: (id: number) => THREE.Vector3, id?: number) {
      detail = undefined;
      update(state);
      close.textContent = game.ended ? "Back to results" : "Back to valley";
      traces = flow;
      homes = game.homes;
      flooded = homes.filter(h => h.loss).sort((a, b) => b.loss!.atSec - a.loss!.atSec);
      selected = flooded[0];
      const safe = homes.length - flooded.length;
      title.textContent = `${safe} ${safe === 1 ? "home" : "homes"} safe`;
      roofs = homes.map(h => roof(h.id));
      area.replaceChildren(...homes.map(h => {
        const pin = document.createElement("button");
        pin.className = "home-pin" + (h.loss ? " flooded" : "");
        pin.innerHTML = `<span>${icon(h.loss ? "flood" : "home")}</span>`;
        pin.setAttribute("aria-label", h.loss?.reason ?? (game.ended ? "Inspect home " : "Protect home ") + (h.id + 1));
        pin.onclick = () => zoom(h);
        return pin;
      }));
      markRescues(rescued);
      dialog.showModal();
      zoom(homes.find(h => h.id === id));
    },
  };
}
