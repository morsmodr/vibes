// Headless regression and diagnostic frame exporter for the optional domain.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { Catchment, width, at, face, sides, pad, spill } from "../src/reach/domain.ts";
import { landscapeSeed } from "../src/view/landscape.ts";
import { DT } from "../src/game.ts";
import { WaterSim } from "../src/sim.ts";

const stages = [
  ["calm", 400],
  ["storm", 480],
  ["drought", 640],
  ["release", 600],
  ["fill", 240],
  ["breach", 320],
];
const out = process.env.FRAMES;
if (out) mkdirSync(out, { recursive: true });
function testSpill() {
  const bed = new Float32Array(64);
  const sim = new WaterSim(8, bed, undefined, { span: 8, sealed: true });
  sim.evaporation = 0;
  sim.depth.fill(0.75);
  sim.step(DT, 100);
  assert.equal(sim.volume(), 48);
  assert.equal(spill(sim.depth[0] - 1, sim.depth[0], DT), 0);
  sim.depth.fill(1.25);
  let released = 0;
  for (let i = 0; i < 1200; i++) {
    sim.step(DT);
    for (let j = 0; j < 64; j++) {
      const v = spill(sim.depth[j] - 1, sim.depth[j], DT);
      sim.depth[j] -= v;
      released += v;
    }
  }
  assert(sim.volume() > 64 && sim.volume() < 64.1);
  assert(Math.abs(sim.volume() + released - 80) < 0.001);
}
// No imposed tailwater or rain. A full downstream cell must drive water
// back across the same face as a full upstream one, then dry completely.
function testReversal() {
  for (const source of [3, 4]) {
    const sim = new WaterSim(8, new Float32Array(64), undefined, { span: 8, sealed: true });
    sim.evaporation = 0;
    sim.depth[24 + source] = 1;
    sim.step(DT);
    const q = sim.inflow(3, 3, 1);
    assert(source === 3 ? q < 0 : q > 0);
    assert.equal(q, -sim.inflow(4, 3, 0));
    assert(Math.abs(sim.volume() - 1) < 1e-6);
    sim.evaporation = 0.1;
    sim.step(DT, 300);
    assert.equal(sim.volume(), 0);
    assert(Math.abs(sim.evaporationLoss - 1) < 1e-5);
  }
}
testSpill();
testReversal();
function run(id, gate) {
  const c = new Catchment(landscapeSeed(+id.slice(1), id[0] === "b" ? "basin" : "alpine"));
  const { sim } = c,
    { depth: d, terrain: bed } = sim;
  const path = out + "/" + id + "-" + gate;
  const interval = 20;
  let x = 0,
    step = 0,
    peak = 0,
    edit = 128;
  const rows = [];
  let lastQ = 0;
  const exits = new Set(),
    reverse = new Float64Array(4),
    forward = reverse.slice();
  let error = 0;
  function flow() {
    for (const side of sides)
      for (let j = 0; j < 256; j++) {
        const k = face(side, j),
          e = face(side, j, 1);
        const q = sim.inflow(k % width, Math.floor(k / width), side);
        const p = sim.inflow(e % width, Math.floor(e / width), side ^ 1);
        error = Math.max(error, Math.abs(p + q));
        if (q > 0) reverse[side] += q * DT;
        else forward[side] -= q * DT;
        if (q < -0.15) exits.add(side * 256 + j);
      }
  }
  function snap(name) {
    let inner = 0,
      outer = 0,
      area = 0,
      shore = 0,
      local = 0,
      hidden = 0;
    for (let i = 0; i < d.length; i++) {
      if (!(d[i] >= 0 && d[i] < 1000)) throw Error("unstable depth");
      const j = (i % width) - pad,
        z = ((i / width) | 0) - pad;
      if (j >= 0 && j < 256 && z >= 0 && z < 256) inner += d[i];
      else outer += d[i];
      if (z >= 216 && Math.abs(j - x) < 40) {
        local += d[i];
        if (d[i] > 0.12) area++;
        if (z >= 256) shore += d[i];
      }
      if (d[i] > 0 && d[i] <= 0.06) {
        let a = 0,
          b = 0;
        for (const s of sides) {
          const f = sim.inflow(j + pad, z + pad, s);
          a = Math.max(a, f);
          b = Math.max(b, -f);
        }
        if (Math.min(a, b) > 0.15) hidden++;
      }
    }
    const gauge = at(x, 253),
      q = c.out[3];
    const r = {
      name,
      t: step * DT,
      inner,
      outer,
      local,
      shore,
      area,
      hidden,
      level: bed[gauge] + d[gauge],
      depth: d[gauge],
      q: (q - lastQ) / (interval * DT),
      reverse: [...reverse],
      forward: [...forward],
      exits: exits.size,
      ...c.balance(),
    };
    rows.push(r);
    lastQ = q;
    if (out) {
      const frame = new Float32Array(width * 56);
      frame.set(d.subarray(at(-pad, 216)));
      if (!step) writeFileSync(path + ".raw", bed.subarray(at(-pad, 216)));
      appendFileSync(path + ".raw", frame);
    }
  }
  // Use the same hydrograph through warm-up, then select a gauge in the
  // main outflow. Fixed thereafter even if the flow migrates to a new exit.
  c.warm();
  for (let i = 0; i < 256; i++) {
    const f = -sim.inflow(i + pad, 255 + pad, 3);
    if (f > peak) {
      x = i;
      peak = f;
    }
    if (d[at(i, 170)] > d[at(edit, 170)]) edit = i;
  }
  if (!peak) for (let i = 0; i < 256; i++) if (d[at(i, 255)] > d[at(x, 255)]) x = i;
  lastQ = c.out[3];
  snap("warm");
  for (const [name, ticks] of stages) {
    c.weather(name === "storm" ? "storm" : name === "drought" || name === "release" ? "drought" : "calm");
    c.gates[3] = name === "storm" || name === "drought" ? gate : 0;
    if (name === "fill" || name === "breach") c.edit(edit, 170, name === "fill" ? 2.5 : -3.4);
    for (let i = 0; i < ticks; i++) {
      c.run(1);
      flow();
      step++;
      if (step % interval === 0) snap(name);
    }
  }
  assert.equal(error, 0);
  assert(Math.abs(rows.at(-1).residual) < 0.0001 * c.input);
  if (out) writeFileSync(path + ".json", JSON.stringify({ x, edit, id, gate, rows }));
  return { x, edit, rows };
}
for (const id of process.argv.slice(2)) {
  const a = run(id, 0),
    b = run(id, 2.4);
  assert.deepEqual(a.rows.slice(0, 21), b.rows.slice(0, 21));
  const delta = (k) => b.rows.map((r, i) => r[k] - a.rows[i][k]);
  const h = delta("level"),
    last = b.rows.at(-1);
  const report = {
    id,
    x: a.x,
    edit: a.edit,
    stageGain: Math.max(...h),
    remaining: h.at(-1),
    additionalArea: Math.max(...delta("area")),
    additionalStorage: Math.max(...delta("shore")),
    reverse: last.reverse,
    forward: last.forward,
    release: Math.max(...b.rows.filter((r) => r.name === "release").map((r) => r.q)),
    residual: last.residual,
    inputs: last.input,
    activated: last.exits,
  };
  if (id === "b42" || id === "a42") {
    assert(
      report.stageGain > 0.1 && report.additionalStorage > 1 && h.at(-1) < report.stageGain * 0.6,
      JSON.stringify(report),
    );
  }
  console.log(JSON.stringify(report));
}
