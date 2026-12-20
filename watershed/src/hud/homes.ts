// One camera for the map. The player's orbit, zoom and brush stay where they were.
import * as THREE from "three/webgpu";
import type { YearState } from "../contract.ts";
import { phaseAt, type Phase } from "../weather.ts";
import { icon } from "./icons.ts";

type Home = YearState["homes"][number];

function advice(game: YearState, phases: Phase[], at: number) {
  if (game.homes.every(h => h.loss)) return "Flooded homes stay lost this year. Next time, try a low bank uphill of each home.";
  if (game.earth.limit - game.earth.used < game.earth.limit * .01) return "Almost no earth remains. Next year, save some for banks uphill of the homes.";
  const weather = phases[phaseAt(phases, at)].kind;
  return weather === "storm" || weather === "rain"
    ? "Water pooled for too long. Use Fill to build a low bank uphill of the other homes. Leave the downhill side open."
    : "Water pooled for too long. If a bank traps water near another home, use Dig to open a path downhill.";
}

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

export function createHomeMap(root: HTMLElement, view: THREE.PerspectiveCamera) {
  const camera = view.clone();
  const dialog = document.createElement("dialog");
  dialog.id = "home-map";
  dialog.setAttribute("aria-labelledby", "home-title");
  dialog.innerHTML = `
    <header><h2 id="home-title"></h2><button autofocus>Back to valley</button></header>
    <div class="roofs"></div>
    <footer hidden>
      <div class="flood-note" aria-live="polite" aria-atomic="true"></div>
      <button aria-label="Show next flooded home"><span></span>${icon("arrow")}</button>
    </footer>`;
  root.append(dialog);
  const area = dialog.querySelector<HTMLElement>(".roofs")!;
  const footer = dialog.querySelector("footer")!;
  const next = footer.querySelector("button")!;
  const note = footer.querySelector<HTMLElement>(".flood-note")!;
  const close = dialog.querySelector<HTMLButtonElement>("header button")!;
  close.onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === area || e.target === dialog) dialog.close(); };

  let roofs: THREE.Vector3[] = [];
  function layout() {
    if (!dialog.open) return;
    const points = frame(camera, roofs, area.getBoundingClientRect());
    for (const [i, p] of points.entries()) {
      const pin = area.children[i] as HTMLElement;
      pin.style.left = p.x + "px";
      pin.style.top = p.y + "px";
    }
  }
  new ResizeObserver(layout).observe(area);

  return {
    get open() { return dialog.open; },
    camera,
    show(game: YearState, phases: Phase[], roof: (id: number) => THREE.Vector3) {
      const homes = game.homes;
      const flooded = homes.filter(h => h.loss).sort((a, b) => b.loss!.atSec - a.loss!.atSec);
      const safe = homes.length - flooded.length;
      dialog.querySelector("h2")!.textContent = `${safe} ${safe === 1 ? "home" : "homes"} safe`;
      roofs = homes.map(h => roof(h.id));
      footer.hidden = !flooded.length;
      next.hidden = flooded.length < 2;
      // Stack the sentences in the same grid cell so the camera stays put
      // even when the next reason wraps to another line.
      const reasons = flooded.map(h => {
        const line = document.createElement("div");
        const why = document.createElement("strong");
        why.textContent = h.loss!.reason;
        line.append(why, advice(game, phases, h.loss!.atSec));
        return line;
      });
      note.replaceChildren(...reasons);
      function select(home: Home) {
        const index = flooded.indexOf(home);
        reasons.forEach((line, i) => line.style.visibility = i === index ? "visible" : "hidden");
        pins.forEach((pin, i) => {
          if (homes[i].loss) pin.setAttribute("aria-pressed", String(homes[i] === home));
        });
        next.querySelector("span")!.textContent = `${index + 1} of ${flooded.length}`;
        next.onclick = () => select(flooded[(index + 1) % flooded.length]);
      }
      const pins = homes.map(home => {
        const pin = document.createElement(home.loss ? "button" : "span");
        pin.className = "home-pin";
        pin.innerHTML = `<span>${icon(home.loss ? "flood" : "home")}</span>`;
        if (home.loss) {
          pin.setAttribute("aria-label", home.loss.reason);
          pin.onclick = () => select(home);
        } else {
          pin.setAttribute("role", "img");
          pin.setAttribute("aria-label", "Safe home");
        }
        return pin;
      });
      area.replaceChildren(...pins);
      if (flooded.length) select(flooded[0]);
      dialog.showModal();
      layout();
    },
  };
}
