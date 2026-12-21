# Basin formation study

A local, still-only experiment at the input to the simulation. The normal app, scored seed mapping and replay format are unchanged. The Node loader and the optional still-server plugin redirect only the initial terrain import in game.ts. The adapter runs the standard seeded erosion, then the experimental generator. The game carves rivers, warms the water, places homes and applies actions to the resulting terrain. Store the recipe and source revision with any research replay. Such replays are incompatible with normal play.

## Reproduce

Run from watershed with Node 22.14, installed repo dependencies, local Chrome WebGPU, and Blender 5.2 with Metal. Set REFS to the existing study directory with the six targets and its previous material search.json. PRIOR contains the previous complete tuned-ledge, tuned-rim and tuned-bend packages. Keep work and results outside the repo. Run the GPU steps serially on an idle device, away from gameplay measurements.

```sh
P=film/scene/basin
PY=/Applications/Blender.app/Contents/Resources/5.2/python/bin/python3.13
WORK="$(mktemp -d "$TMPDIR/basin.XXXXXXXX")"
node --experimental-strip-types "$P/search.mjs" "$WORK"
node "$P/clay.mjs" "$WORK" "$WORK/clay" train
# Inspect the training views and lock the model before opening validation.
node --experimental-strip-types "$P/search.mjs" "$WORK" validate
node "$P/clay.mjs" "$WORK" "$WORK/clay" validate
node --experimental-strip-types "$P/solver.mjs" "$WORK"
node --experimental-strip-types "$P/sample.mjs" "$WORK" "$REFS/search.json"
"$PY" "$P/compare.py" "$WORK" "$PRIOR" "$REFS" "$WORK/lit"
```

The final recipe controls bed strength including fault blocks, additional joint cutting, debris redistribution and drainage setback, in that order. The first drainage pass locates an optional wash setback. The selected model uses only the first control. Its height changes depend on the seed and initial relief, never on the live water mask, camera or light. A tilted and gently warped section defines unequal bed thicknesses. Within it, low-frequency variation in resistance modulates each cliff. Two families of seeded joints and patches of unequal retreat interrupt the shoulders. The low plains and outer seam taper to the old ground before carving. Changes to routing can still change those areas later.

## Evaluation

Development seeds are 777, 183 and 642. The four additional seeds are 319, 1259, 2063 and 4817. The generator reruns river carving for every proposal. A shoulder above elevation 14 needs slope below 1.1, a drop over 5 in three cells and a change under 1.6 in two cells behind it. Count cells in eight-connected shoulder groups of at least eight members, allowing up to 1.5 vertical units per link. Scores combine log changes in connected area, total shoulder cells and largest component, with penalties for spikes and changed slope distributions. Reject large losses of flat lowland or extreme impoundment. This is a screen. Uniform stairs can win it. Use clay and cross sections to reject those proposals. Inspect both sides with hidden labels. For a fresh generalization test choose new seeds before tuning again.

The neutral clay diagnostic draws the exact carved 256 × 256 grid before player actions. It excludes the outer ranges, water, additional render subdivisions, props and materials. Three cameras reproduce the study poses. Two more look across the valley and back toward the plain. The spring check verifies those ground arrays byte for byte, tests five homes, counts accepted planting quotes on an eight-cell grid and replays the first spring. If a fixed fill is blocked on either world, both receive the first nearby common legal fill. The film seed always plants at (158,230). The wet-path diagnostic counts springs connected to the downstream edge through eight-neighbor cells over 0.06 depth. It is sensitive to shallow water and cannot establish full hydraulic or gameplay equivalence.

Only the locked finalist goes through Blender. Compare against unmodified terrain with the same earlier material recipe. Reproduce the actual spring worker samples and interpolation independently in Node. Reject unmatched terrain, depth or current bytes, camera drift, weather changes or missing geometry. Different worlds may have different channels, homes and vegetation. Reuse already checked packages locally for lighting studies. Changing the code revision or recipe requires a fresh work directory.
