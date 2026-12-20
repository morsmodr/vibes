import { Matrix4, Vector3, type Camera } from "three/webgpu";
import type { ToWorker, FromWorker } from "../sim.worker.ts";
import type { Proposal } from "../planting.ts";
import { crops, layout } from "../view/plot.ts";
import { icon } from "./icons.ts";

type Cell = { x: number; y: number };
type Answer = Extract<FromWorker, { type: "quoted" }>;

// Hover inspects a site. A press pins the result so moving to the button
// can't change the price. Touch starts with the same pinned proposal.
export function createPlanting(root: HTMLElement, camera: Camera, half: number, height: (x: number, y: number) => number,
  send: (request: ToWorker) => void, canEdit: () => boolean) {
  const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  overlay.id = "field-outline";
  overlay.setAttribute("aria-hidden", "true");
  overlay.innerHTML = '<path/><path/><path/>';
  const [shadow, outline, rows] = Array.from(overlay.querySelectorAll("path"));
  const card = document.createElement("section");
  card.id = "planting";
  card.hidden = true;
  card.innerHTML = '<div role="status"><strong></strong><div></div><small></small></div>' +
    '<button class="plant-confirm">Plant</button><button aria-label="Cancel planting">' + icon("close") + '</button>';
  const [confirm, cancel] = Array.from(card.querySelectorAll("button"));
  const [title, terms, outlook] = Array.from(card.firstElementChild!.children);
  root.append(overlay, card);
  let id = 0, pinned = false, dirty = false;
  let site: Cell | undefined, answer: Answer | undefined;
  const view = new Matrix4(), lens = new Matrix4(), screen = new Vector3();

  function clear() {
    if (site) id--;
    site = answer = undefined;
    pinned = false;
    card.hidden = true;
    overlay.style.display = "none";
  }
  cancel.onclick = clear;
  window.addEventListener("keydown", e => { if (e.key === "Escape") clear(); });
  confirm.onclick = () => {
    if (!pinned || !site || typeof answer?.cost !== "number" || !canEdit()) return;
    send({ type: "action", action: { type: "plant", ...site } });
    clear();
  };

  function show() {
    const field = answer?.field;
    if (!answer || !field) return;
    const crop = crops[field.plot.crop];
    const cost = answer.cost;
    const valid = typeof cost === "number";
    card.hidden = false;
    card.classList.toggle("pinned", pinned);
    card.classList.toggle("invalid", !valid);
    confirm.hidden = !valid || !pinned;
    cancel.hidden = !pinned;
    title.textContent = crop.name + (valid ? " · " + Number(cost.toFixed(1)) + " earth" : " · Cannot plant");
    const bonus = Number(((field.fertility - 1) * 100).toFixed(1));
    terms.textContent = valid ? (field.watered ? "Water in reach" : "Beyond water reach") + " · +" + bonus + "% yield when damp" : cost;
    outlook.textContent = valid ? field.outlook : "Choose another spot";
    overlay.style.color = valid ? crop.color : "#ff907c";
    overlay.classList.toggle("invalid", !valid);
    overlay.style.display = "";
    dirty = true;
  }
  function inspect(at: Cell, pin: boolean) {
    const x = Math.round(at.x), y = Math.round(at.y);
    pinned = pin;
    if (site?.x === x && site.y === y) {
      if (pin) show();
      return;
    }
    site = { x, y };
    answer = undefined;
    card.hidden = true;
    overlay.style.display = "none";
    // Negative request IDs keep delayed field replies separate from stroke prices.
    send({ type: "quote", id: --id, strokes: [{ type: "plant", x, y }] });
  }

  function draw(field: Proposal) {
    if (!dirty && view.equals(camera.matrixWorld) && lens.equals(camera.projectionMatrix)) return;
    dirty = false;
    view.copy(camera.matrixWorld);
    lens.copy(camera.projectionMatrix);
    const shape = layout(field.plot);
    function project(u: number, v: number) {
      const local = shape.point(u, v);
      const x = field.x + local.x, y = field.y + local.y;
      screen.set(x-half, height(x,y)+.08, y-half).project(camera);
      return ((screen.x+1)*innerWidth/2).toFixed(1) + " " + ((1-screen.y)*innerHeight/2).toFixed(1);
    }
    let path = "M";
    for (const s of [-1, 1]) {
      for (let j = 0; j < 12; j++) path += project(s*(1-j/6), s) + " ";
      for (let j = 0; j < 12; j++) path += project(-s, s*(1-j/6)) + " ";
    }
    shadow.setAttribute("d", path+"Z");
    outline.setAttribute("d", path+"Z");
    path = "";
    for (let i = 0; i < shape.rows; i++) {
      path += "M";
      for (let j = -5; j <= 5; j++) path += project(j*.176, shape.row(i)) + " ";
    }
    rows.setAttribute("d", path);
    project(0,0);
    card.classList.toggle("above", screen.y < -.34);
  }
  return {
    pin(at: Cell) { inspect(at, true); },
    quoted(msg: Answer) {
      if (msg.id !== id || !site) return;
      answer = msg;
      show();
    },
    update(active: boolean, hover: Cell | null) {
      if (!active || (!pinned && !hover)) { if (site) clear(); return; }
      if (!pinned && hover) inspect(hover, false);
      if (answer?.field) draw(answer.field);
    },
    clear,
  };
}
