import { Catchment, at, pad } from "./domain.ts";
import { createWorld, DT } from "../game.ts";
import { WEATHER } from "../weather.ts";
import { brush } from "../terrain.ts";
import type { WaterSim } from "../sim.ts";
import { displayDepth } from "../view/channel.ts";
import { packCurrent, waterFrame } from "../view/current.ts";

let domain: Catchment | undefined, sim: WaterSim;
let step = 0,
  x = 128,
  raised = false;
const send = (message: object, transfer: Transferable[]) => self.postMessage(message, { transfer });

self.onmessage = ({ data }) => {
  const start = performance.now();
  let change = false;
  if (data.seed !== undefined) {
    raised = data.mode === "raised";
    if (data.mode === "legacy") {
      sim = createWorld(256, data.seed).sim as WaterSim;
    } else {
      domain = new Catchment(data.seed);
      domain.warm();
      sim = domain.sim;
    }
    for (let i = 0; i < 256; i++) {
      const cell = (j: number) => (domain ? at(j, 170) : 170 * 256 + j);
      if (sim.depth[cell(i)] > sim.depth[cell(x)]) x = i;
    }
    change = true;
  }
  const run = performance.now();
  const begin = step;
  while (step < data.until) {
    const storm = step >= 400 && step < 880;
    const w = WEATHER[storm ? "storm" : step >= 880 && step < 2120 ? "drought" : "calm"];
    sim.rain = w.rain;
    sim.evaporation = w.evaporation;
    if (step === 2120 || step === 2360) {
      const amount = step === 2120 ? 2.5 : -3.4;
      if (domain) domain.edit(x, 170, amount);
      else brush(sim.terrain, 256, x, 170, 4, amount);
      change = true;
    }
    if (domain) {
      domain.gates[3] = raised && step >= 400 && step < 1520 ? 2.4 : 0;
      domain.run(1);
    } else sim.step(DT);
    step++;
  }
  const end = performance.now();
  const frame = waterFrame(sim.n ** 2, data.buffer ?? new ArrayBuffer(sim.n ** 2 * 10));
  // Optical thickness is copied only to the display. Keep physical levels
  // intact by sending the matching reference bed in the transfer buffer.
  const bed = new Float32Array(frame.depth.buffer, sim.n * sim.n * 6, sim.n * sim.n);
  for (let i = 0; i < bed.length; i++) {
    const d = sim.depth[i];
    const shown = d > 0.012 && d < 0.18 ? displayDepth(sim, i) : d;
    frame.depth[i] = shown;
    bed[i] = sim.terrain[i] - (shown - d);
  }
  packCurrent(sim, frame.current);
  const terrain = change ? sim.terrain.slice() : undefined;
  const transfers: Transferable[] = [frame.depth.buffer as ArrayBuffer];
  if (terrain) transfers.push(terrain.buffer);
  send(
    {
      step,
      count: step - begin,
      buffer: frame.depth.buffer,
      terrain,
      n: sim.n,
      x: x + (domain ? pad : 0),
      y: 170 + (domain ? pad : 0),
      setup: run - start,
      solve: end - run,
      pack: performance.now() - end,
      balance: step === 2680 ? domain?.balance() : undefined,
    },
    transfers,
  );
};
