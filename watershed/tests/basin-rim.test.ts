import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolve } from "../src/reach/calendar.ts";
import { kernel } from "../src/reach/kernel.ts";
import { outfalls } from "../src/reach/outfalls.ts";
import { prepare } from "../src/reach/season.ts";
import { basinRim, surveyRim } from "../src/view/basinRim.ts";
import { rangeNoise } from "../src/view/horizon.ts";
import { secureRim } from "../src/view/rimSafety.ts";

const hash = (data: Float32Array) => createHash("sha256").update(data).digest("hex");

test("Basin D uses the settled survey for the descent and final rim without moving outlets", () => {
  const key = 7668520166;
  const match = resolve(key, true);
  assert.equal(match.level.seed, key);
  const wasm = new WebAssembly.Module(readFileSync(new URL("../src/reach/pipes.wasm", import.meta.url)));
  const { sim } = prepare(match, { live: kernel(wasm), survey: kernel(wasm, true) });
  const { n, terrain } = sim;
  const bed = hash(terrain);
  const noise = rangeNoise(key);
  const signals = surveyRim(terrain, n, 1, noise);
  // Frozen ridge-030 wide D. In particular a half-cell tie at a sector
  // boundary must select the same bed cell in the browser and on CPU.
  assert.equal(bed, "1f45894839c8c84ad22a5c05fc472a935ddc1b0404949a2177ac8871dc372a41");
  assert.deepEqual(signals.map(hash), [
    "701b9e8dec6a28ba8ec2a5d5881f363729c51eab022e518c2271aed49ed4de0d",
    "a0d4391bd22ef78e688597087257a520a28cb7488fd162f9838165c045559b30",
    "75b40788ca037b5908df8443716b77443896b6fe803fc535de98ba7579ae8eed",
  ]);
  const outlets = outfalls(sim.reach);
  const half = (n - 1) / 2;
  const rim = { signals, outlets };
  const final = basinRim(half, noise, 0, rim);
  const preview = basinRim(half, rangeNoise(key), 0, structuredClone(rim));
  assert.ok(outlets.length);
  for (const o of outlets) {
    const u = (o.first + o.last) / 2 - half, v = (half + 120) * (o.side % 2 ? 1 : -1);
    assert.equal(final(o.side < 2 ? v : u, o.side < 2 ? u : v, 30, 0), 30);
  }
  let changed = 0;
  for (let x = -400; x <= 400; x += 20) {
    assert.equal(final(x, -375, 30, 1), 30);
    assert.equal(final(x, -375, 4, 0), 4);
    assert.equal(final(half + 64, x / 4, 30, 0), 30);
    const y = final(x, -375, 30, 0);
    assert.ok(Number.isFinite(y));
    assert.equal(y, preview(x, -375, 30, 0));
    if (Math.abs(y - 30) > 5) changed++;
  }
  assert.ok(changed > 0);
  assert.equal(hash(terrain), bed);
});

test("Basin rim projects a folded triangle back onto the safe side with its other vertices fixed", () => {
  const reference = Float32Array.of(0, 0, 0, 1, 2, 0, 0, 0, 1);
  const proposed = reference.slice();
  proposed[4] = -8;
  for (const _ of secureRim(reference, proposed, Uint32Array.of(0, 1, 2))) { /* finish all slices */ }
  // Ratio of the two area normals' dot product to the original squared area.
  assert.ok((1 + 2 * proposed[4]) / 5 > 0.18);
  assert.ok(proposed[4] < reference[4]);
  proposed[4] = reference[4];
  assert.deepEqual(proposed, reference);
});
