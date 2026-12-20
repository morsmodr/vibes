import { Matrix4, Vector3, type Camera } from "three/webgpu";
import type { Proposal } from "../planting.ts";
import type { ToWorker, FromWorker } from "../sim.worker.ts";
import { crops, layout } from "../view/plot.ts";
import { icon } from "./icons.ts";

type Cell = { x: number; y: number };
type Answer = Extract<FromWorker, { type: "quoted" }>;

function cell({ x, y }: Cell) {
  return { x: Math.round(x), y: Math.round(y) };
}

// Hover inspects a site. A press pins the result so moving to the button
// can't change the price. Touch starts with the same pinned proposal.
export function createPlanting(root: HTMLElement, camera: Camera, half: number, height: (x: number, y: number) => number,
  send: (request: ToWorker) => void, canEdit: () => boolean, prepare: (field: Proposal) => void) {
  const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  overlay.id = "field-outline";
  overlay.setAttribute("aria-hidden", "true");
  overlay.innerHTML = '<path/><path/><path/>';
  const [shadow, outline, rows] = Array.from(overlay.querySelectorAll("path"));
  const card = document.createElement("section");
  card.id = "planting";
  card.innerHTML = '<div role="status"><strong></strong><div></div><small></small></div>' +
    '<button class="plant-confirm">Plant</button><button aria-label="Cancel planting">' + icon("close") + '</button>';
  const [confirm, cancel] = Array.from(card.querySelectorAll("button"));
  const [title, terms, outlook] = Array.from(card.firstElementChild!.children);
  const preview = document.createElement("div");
  preview.id = "plant-preview";
  preview.inert = true;
  preview.append(overlay, card);
  root.append(preview);
  let id = 0, pinned = false, dirty = false;
  let site: Cell | undefined, answer: Answer | undefined;
  const headers = Array.from(root.querySelectorAll(".when, .harvest"));
  const bank = root.querySelector("#bank")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let cooldown = 0, side = -1;
  let center: Cell | undefined;
  let angle = 0;
  let sending = false, plantedTime = 0;
  const resize = new ResizeObserver(() => { dirty = true; });
  for (const element of [card, bank, ...headers]) resize.observe(element);
  const view = new Matrix4(), lens = new Matrix4(), screen = new Vector3();

  function clear() {
    if (site) id--;
    site = answer = undefined;
    sending = pinned = false;
    plantedTime = 0;
    center = undefined;
    cooldown = 0;
    side = -1;
    preview.inert = true;
  }
  cancel.onclick = clear;
  window.addEventListener("keydown", e => { if (e.key === "Escape") clear(); });
  confirm.onclick = () => {
    if (sending || plantedTime || !pinned || !site || answer?.id !== id || typeof answer.cost !== "number" || !canEdit()) return;
    sending = true;
    confirm.disabled = cancel.disabled = true;
    confirm.setAttribute("aria-busy", "true");
    send({ type: "action", action: { type: "plant", ...site } });
  };

  function show() {
    const field = answer?.field;
    if (!answer || !field) return;
    const crop = crops[field.plot.crop];
    const cost = answer.cost;
    const valid = typeof cost === "number";
    if (valid && pinned) {
      // Let the card paint before preparing a possible field. A new pin,
      // dismissal or quick confirmation supersedes this idle task.
      const warm = () => {
        if (answer?.field === field && pinned && !sending && !plantedTime) prepare(field);
      };
      if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 150 });
      else setTimeout(warm, 32);
    }
    preview.classList.remove("planted");
    confirm.removeAttribute("aria-busy");
    confirm.disabled = cancel.disabled = false;
    card.classList.toggle("pinned", pinned);
    card.classList.toggle("invalid", !valid);
    confirm.hidden = !valid || !pinned;
    cancel.hidden = !pinned;
    title.textContent = crop.name + (valid ? " · " + Number(cost.toFixed(1)) + " earth" : " · Cannot plant");
    const bonus = Number(((field.fertility - 1) * 100).toFixed(1));
    terms.textContent = valid ? (field.watered ? "Water in reach" : "Beyond water reach") + " · +" + bonus + "% yield when damp" : cost;
    outlook.textContent = valid ? field.outlook : "";
    overlay.style.color = valid ? crop.color : "#ff907c";
    overlay.classList.toggle("invalid", !valid);
    dirty = true;
  }
  // Keep the last preview painted while a new quote travels to the worker.
  // Coalesce fast sweeps so intermediate prices and crop types don't flash by.
  function inspect({ x, y }: Cell, pin: boolean) {
    pinned = pin;
    if (site?.x === x && site.y === y) {
      if (pin && answer?.id === id) show();
      return;
    }
    if (!pin && site && (answer?.id !== id || cooldown > 0)) return;
    site = { x, y };
    confirm.disabled = true;
    cooldown = .08;
    // A pin bypasses the hover queue and invalidates any earlier reply.
    send({ type: "quote", id: --id, strokes: [{ type: "plant", x, y }] });
  }

  // Prefer a short gap below the outline. Keep the same side until it
  // stops fitting, including when a row of text wraps or the camera pans.
  function position(left: number, top: number, right: number, bottom: number) {
    const { width, height } = card.getBoundingClientRect();
    const gap = 10, pad = 10;
    const floor = bank.getBoundingClientRect().top - pad - height;
    const obstacles = headers.map(h => h.getBoundingClientRect());
    const cx = (left + right - width) / 2, cy = (top + bottom - height) / 2;
    const choices = [[cx, bottom + gap], [cx, top - gap - height],
      [right + gap, cy], [left - gap - width, cy]];
    let best = Infinity, next = side, transform = "";
    for (const [i, [x, y]] of choices.entries()) {
      const px = Math.max(pad, Math.min(innerWidth - width - pad, x));
      let ceiling = pad;
      for (const r of obstacles) {
        if (px < r.right + pad && px + width > r.left - pad) ceiling = Math.max(ceiling, r.bottom + pad);
      }
      const py = Math.max(ceiling, Math.min(floor, y));
      const clearance = Math.max(px - right, left - px - width, py - bottom, top - py - height);
      // Prioritize clearing the HUD, then the field, then proximity.
      const score = Math.max(0, gap - clearance) * 10 + Math.max(0, py - floor) * 20 +
        Math.hypot(x - px, y - py) + (i === side ? 0 : 32);
      if (score < best) {
        best = score;
        next = i;
        transform = `translate3d(${Math.round(px)}px,${Math.round(py)}px,0)`;
      }
    }
    side = next;
    card.style.transform = transform;
  }

  function draw(target: Cell, dt: number) {
    const field = answer?.field;
    if (!field) return;
    if (pinned) target = field; // Keep the last quote at its own site until the new pin resolves.
    if (!center) {
      center = target;
      angle = field.plot.angle;
    }
    const dx = target.x - center.x, dy = target.y - center.y;
    // Rows run in either direction. Take the shorter turn across a contour.
    const turn = Math.atan(Math.tan(field.plot.angle - angle));
    if (dx || dy || angle !== field.plot.angle) {
      const blend = pinned || reduced.matches ? 1 : 1 - Math.exp(-dt / .032);
      center = Math.hypot(dx, dy) < .01 || blend === 1 ? target
        : { x: center.x + dx * blend, y: center.y + dy * blend };
      angle = Math.abs(turn) < .01 || blend === 1 ? field.plot.angle : angle + turn * blend;
      dirty = true;
    }
    if (!dirty && view.equals(camera.matrixWorld) && lens.equals(camera.projectionMatrix)) return;
    dirty = false;
    view.copy(camera.matrixWorld);
    lens.copy(camera.projectionMatrix);
    const shape = layout({ ...field.plot, angle });
    const origin = center;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    function project(u: number, v: number) {
      const local = shape.point(u, v);
      const x = origin.x + local.x, y = origin.y + local.y;
      screen.set(x-half, height(x,y)+.08, y-half).project(camera);
      const px = (screen.x + 1) * innerWidth / 2, py = (1 - screen.y) * innerHeight / 2;
      left = Math.min(left, px);
      right = Math.max(right, px);
      top = Math.min(top, py);
      bottom = Math.max(bottom, py);
      return px.toFixed(1) + " " + py.toFixed(1);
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
    position(left, top, right, bottom);
    if (preview.inert) preview.inert = false;
  }
  return {
    pin(at: Cell) {
      if (sending) return;
      if (plantedTime) clear();
      inspect(cell(at), true);
    },
    terrainChanged() {
      if (!sending) clear();
    },
    rejected() {
      if (sending) clear();
    },
    planted(at: Cell) {
      if (!sending || !site || site.x !== at.x || site.y !== at.y || !answer?.field) return;
      sending = false;
      plantedTime = .9;
      preview.classList.add("planted");
      title.innerHTML = icon("check");
      title.append(crops[answer.field.plot.crop].name + " planted");
      terms.textContent = outlook.textContent = "";
      confirm.hidden = cancel.hidden = true;
      dirty = true;
    },
    quoted(msg: Answer) {
      if (msg.id !== id || !site) return;
      if (!msg.field) { clear(); return; }
      answer = msg;
      show();
    },
    update(active: boolean, hover: Cell | null, dt: number) {
      // Count displayed frames so a slow first draw cannot eat the receipt.
      if (plantedTime > 0) {
        plantedTime -= dt;
        if (plantedTime <= 0) { clear(); return; }
      }
      if (!active || (!pinned && !hover)) { if (site) clear(); return; }
      cooldown -= dt;
      const target = !pinned && hover ? cell(hover) : site;
      if (!target) return;
      if (!pinned) inspect(target, false);
      draw(target, dt);
    },
    clear,
  };
}
