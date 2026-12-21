# Basin 007 · Between the ledges

An opt-in experiment on the 256 × 256 Basin bed. The production game, daily generator, simulation code, film and shader settings stay unchanged. AI judgment happens during research. The actual terrain rule is local and deterministic.

## Reading the evidence

Open `$LAB/runs/basin-007/index.html`. Keep this directory alongside basin-006 and the generated Basin targets. Disk includes large evaluated scenes and EXRs. Retain these outside Git. The local history.json and hashes.json index the review. Retain the ballots, render logs, timing files, snapshots and rejected proposals. Never reroll a failed seed.

- **Selection.** Two rounds on five training seeds at each depth. Compare the previous terrain, larger fracture cells and smaller cells. Then compare the visual winner with two rules that vary setback along a regional contact. The same AI reviewer received unlabeled three-way panels with three angles each. All proposals retain hard geometry checks. The most frequently preferred rule advances, independent of structural scores. On a tie run another blinded comparison. These votes do not constitute human calibration.
- **Prior lows.** Keep all seven candidate lows from the previous visual review at each depth, including ties resolved by the original panel order. These are 14 seed and depth combinations, with some shared seeds. Collect a single preference across three clay views for each. Use the same 14 combinations for matched final lighting. Compare 006 against 007 in each engine. Do not count the three renderers as independent worlds.
- **Fresh screen.** A deterministic draw of 64 new seeds used at both depths. Each pair appeared side by side in random order. The reviewer marked each anonymous across thumbnail on a five-point scale from serious distortion through obvious issues, promising, convincing and exceptional. These are coarse ordered judgments. They are not calibrated probabilities. Keep all 128 cases. For the second three-angle review select seven low 007 ratings at each depth. Break ties by randomized display order. Conditioning on weak examples of one version can favor the other. Previous and new lows answer different questions.
- **Rules.** Joint spacing and orientation come from a seeded anisotropic cellular partition, with a second setback across the upper contact. Nearby blocks retreat by different amounts. The wash rule computes contributing area over the original carved bed, preserving the strongest drainage lines while softening weaker rills. It works after the existing runoff pass. It does not replace the upstream routing algorithm. Both rules use the original spring cuts, initially wet cells and a two-cell margin as a fixed exclusion. This study allows changes to previously dry lowlands. Compare the wash, fracture and combined results in the four-way view. Generated references give visual direction, not survey data.
- **Integrity.** Use each bed's own deterministic simulation with identical paired actions. An independent worker check covers the evaluated terrain, current and depth at the Rim shutter. Blender consumes the WebGPU export. The lighting script checks the same camera and projection, materials, sun, weather and clock before evaluating each pair. Cached runs must pass the same checks. GPU work serializes under the shared device lock. The gameplay benchmark guard takes priority. Do not use these warmed still times to claim live gameplay performance.
- **Water.** At 19 seconds count eight-connected patches of 1–32 cells deeper than 0.06, entirely above elevation 15 and with a peak depth above 0.15. This diagnostic counts the entire simulation grid, including areas outside the camera. It cannot establish that a given pixel is a puddle. Some pockets may be physically warranted. Use a time series before diagnosing persistence.
- **Interpretation.** A clay preference may reverse in full light. This study measures the whole world, including changes to placement, river levels and vegetation. Any scorer attributing those votes solely to geology will overstate the evidence. Ground materials still use the existing surface bake. No video or animation was generated.

## Replay and verification

From Watershed with Node 22.14, the existing dependencies and the local lab available, run the following checks. Report generation writes derived review files. The verification and route checks are read-only.

```sh
T=film/scene/world/fracture
R="$LAB/runs/basin-007"
node --no-warnings --experimental-strip-types "$T/verify.mjs" "$R"
node "$T/routes.mjs" "$R"
node --no-warnings --experimental-strip-types --test "$T/fracture.test.mjs" film/scene/world/rules.test.mjs
npm test
```

For a new reproduction use an empty scratch copy of the run with the previous experiments available as siblings. Restore plan.json, two.json and lock.json from the recorded study. Pin the engine revision in revision.txt. The renderer verifies the checkout against that revision. Review tools can be run separately from the engine checkout. A genuine new search must use a new run identifier and fresh validation seeds.

1. Run study.mjs with the folder followed by one, then two. Use the shared tail/serialize.py in gallery mode with the folder and both depth paths, such as one/high and one/moderate. Run jury.mjs with the folder and phase. Save votes.json as ordered pairs of preferred letter and visual evidence. Preserve the matching randomized key. Never copy votes onto a new ordering. The recorded lock is derived before inspecting either test cohort.
2. Repeat terrain generation for tail, fresh and check. Run the Basin solver with --resume on each tail and check depth directory. Render the tail and fresh clay galleries. Score the fresh panels as 128 ordered pairs of marks. Run select.mjs with the run folder. Generate hold from that locked selection, then obtain its three-angle votes. Run isolate.mjs and serialize both isolate galleries to separate the two new rules.
3. With the same Blender Python and linked Apple device as the parent study, run light.py with the run folder, first index inclusive and last index exclusive. Indices 0 through 6 each cover both depths. Run proof.mjs on the folder to build local anonymous sheets. Save lit/votes.json with a string of three preferences in WebGPU, EEVEE and Cycles order, followed by a written observation. T denotes a tie. The first high pair was seen during setup. Report the review as a single critic's evidence.
4. Run report.mjs on the folder. Use --seal only after all 14 pairs and votes exist. Re-run verify.mjs and routes.mjs. Use the run as a regression cohort only. Keep the final test reserve separate.
