# Basin 006 · dry cliff study

The local experiment lives in `$LAB/runs/basin-006`. Open its index.html. The earlier studies remain separate. The source-controlled basin-006.json stores the experiment plan, both recipes, decisions, AI ballots, visual scores, solver outcomes and a checksum of digests.json. The full study uses about 1.6 GB. Keep it with the previous runs and the reference images outside Git. Preserve failed training attempts under first/ and second/.

Run from watershed with Node 22.14 and the same data as basin-005. Verification rebuilds the terrain from the underlying seed for each arm at each depth. Report generation checks existing evidence hashes before writing any presentation files. Use a working copy for a new study.

```sh
T=film/scene/world/tail
R="$LAB/runs/basin-006"
node --no-warnings --experimental-strip-types "$T/verify.mjs" "$R"
node "$T/report.mjs" "$R"
node "$T/routes.mjs" "$R"
```

## How to read it

- The depth brief is the controlled input. The seed determines relief, joints, initial drainage and erosion. Lower and upper ledges vary with regional relief. Strong members displace dry slopes laterally. The first search made spikes against protected channels. A six-cell transition solved most of that problem. The second search hardly changed the silhouette. The third added stronger lateral displacement. The same dry geometry goes to all three renderers. This experiment does not add a new material response to the bedding.
- The previous 64 worlds are regression data. Both groups of seven earlier lows contributed to development. Compare those diagnoses with the fresh 64 and four randomly selected controls. Keep all 128 out of future validation. The final reserve stays separate.
- Screen marks are independent of structural scores but come from the same AI reviewer as the comparisons. One anonymous across view per fresh candidate on a 320 × 180 contact sheet. A mark of 1 means severe distortion or repetition, 2 visible flaws, 3 promising but artificial, 4 convincing and 5 exceptional. Select seven per depth by mark and randomized order. There were 14 high and six moderate marks of 1. Each A/B pair includes across, rim and reverse in one judgment. Match scores to left and right using key.json. The five groups overlap. Eight reversed controls are excluded from win totals. Individual cases can be recognizable from earlier steps.
- The structural score saturates once all thresholds pass. High mean scores were 99.78 for both the worst and most promising visual categories. Wall groove fractions were 15.27% and 15.41%. These proxies miss the visible difference. Neither calibrated realism nor temporal stability is established.
- The prior low in each depth is the prespecified lighting sample. Each solver test uses the same legal fill at (127,205). A separate flag checks whether planting at (158,230) was possible. Moderate 1256138550 blocked that location on both beds, while 1344750106 gained it. Available sites remained elsewhere. Recompute home locations and water per bed. Equality is required between each export and its own worker, and between each replay and its original. Surviving-home counts alone cannot detect relocation.
- Screen and lit tests measure different things. A full WebGPU frame includes real-time shaders. Blender uses exported maps and a reconstructed material under the shared camera and lighting. Times are single-machine diagnostics.

## Repeating the experiment

For a clean replication use a sibling copy of the lab with an empty basin-006 directory. Use the archived source revision b372b32 for measured engine runs and the review scripts from this folder. The lighting script enforces the build saved by study.mjs. Keep the headless browser, Blender and gameplay benchmarks serialized. The following stages are manual boundaries.

1. Run study.mjs with the run directory and train, then serialize.py with the directory and training/high training/moderate. Run jury.mjs with the directory and training. Judge the three anonymous proposals before opening training/key.json. Reproduction uses the saved lock from basin-006.json under run.locked. Save it as lock.json before running study.mjs with the directory and test. Use Node with type stripping for all scripts importing game code.
2. Generate both depth galleries via serialize.py, then jury.mjs with validation. Write votes.json as ordered triples of left mark, right mark and visual evidence. Run screen.mjs prepare, serialize.py for screen, then screen.mjs sheets. Write 128 marks to screen/marks.json in numbered order. Run screen.mjs select, serialize.py for extra/high and extra/moderate, then jury.mjs for the extra directory with validation. Use fresh judgments for a new shuffled order.
3. Run trace.mjs with the path to ripples.json. For each depth run games.mjs and light.py with the directory and depth. The lighting step needs the local still environment from the parent study. Verify before publishing the local report. Never treat a failed or invalid seed as a replacement draw.

## Decision

Retain both as diagnostics only. Test interrupted resistant beds on steep walls and a separate dry-lowland runoff ablation. Keep the failure on moderate 2805221339 and the earlier seed 1259. Retest settlement fairness and tail quality before proposing a default change.
