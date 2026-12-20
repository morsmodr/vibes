import type { FromWorker, ToWorker } from "../sim.worker.ts";
import { DETAIL_RADIUS } from "./earthwork.ts";
import type { Tool } from "./hud.ts";
import type { Cell } from "./runoff.ts";

export const BRUSH_RATE = 14; // height units per second at the brush centre
// Both guides put brush centres about one cell apart. Estimate a single pass
// at 20 cells per second. The actual drag still uses its real elapsed time.
const PASS_RATE = 20;

type Guide = { paths: SVGElement; suggestion: Cell[] | undefined };

export function createPrice(send: (request: ToWorker) => void) {
  const label = document.createElement("output");
  label.className = "stroke-price";
  label.hidden = true;
  let line: Cell[] | undefined, drawn: Element | null = null;
  let id = 0, revision = -1;
  let ready = false;

  function update(guide: Guide, tool: Tool, edits: number, drawing: boolean) {
    const cells = guide.suggestion;
    const next = !drawing && cells?.length && tool !== "plant" ? cells : undefined;
    if (next !== line || revision !== edits) {
      line = next;
      revision = edits;
      id++;
      ready = false;
      label.hidden = true;
      drawn = null;
      if (line && tool !== "plant") {
        guide.paths.after(label);
        send({ type: "quote", id, strokes: line.map(({ x, y }) => ({
          type: tool, x, y, radius: DETAIL_RADIUS, amount: BRUSH_RATE / PASS_RATE,
        })) });
      }
    }
    if (!ready) return;
    const mark = guide.paths.querySelector(".suggestion");
    if (!mark) { label.hidden = true; return; }
    if (drawn === mark) return;
    drawn = mark;
    label.hidden = false;
    const box = mark.getBoundingClientRect();
    const flow = guide.paths.querySelector(".inflow")?.getBoundingClientRect();
    const height = label.offsetHeight;
    const margin = label.offsetWidth / 2 + 8;
    const fit = (x: number) => Math.max(margin, Math.min(innerWidth - margin, x));
    let x = fit(box.left + box.width / 2);
    const above = box.top - height - 14, below = box.bottom + 14;
    let y = box.top + box.height / 2 < innerHeight * .44 ? above : below;
    if (y < 64) y = below;
    if (y + height > innerHeight - 110) y = above;
    // Keep both the measured inflow and the suggested stroke readable.
    if (flow && flow.top < y + height && flow.bottom > y && flow.left < x + margin && flow.right > x - margin) {
      if (flow.left >= 2 * margin) x = flow.left - margin;
      else if (flow.right <= innerWidth - 2 * margin) x = flow.right + margin;
      else if (flow.bottom < below) y = below;
      else if (flow.top > above + height) y = above;
    }
    label.style.left = x + "px";
    label.style.top = y + "px";
  }

  function quoted(msg: Extract<FromWorker, { type: "quoted" }>) {
    if (msg.id !== id || !line) return;
    label.value = typeof msg.cost === "string" ? msg.cost
      : `≈ ${Math.ceil(msg.cost)} earth of ${Math.floor(msg.left)} left`;
    ready = true;
  }
  return { update, quoted };
}
