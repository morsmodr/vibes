# Watershed world lab

Local, offline research in the isolated still entry. The AI director inspects examples, proposes a geological cause and writes a testable rule or a plan. Node runs deterministic search. A separate review packet hides rules, scores and engine names. An operator judges the evidence and writes the decision. There is no model dependency in the simulation, automatic promotion, remote service or video output.

## Check the saved runs

Use Node 22.14 and the installed game dependencies from watershed. LAB is the world-lab directory inside Watershed-scene-study. Keep the study tree together. Its parent holds the six named target PNGs, synthetic brief, tuned search and original basin-form gallery. Both the library and earlier study are local files. No network fetch is needed.

```sh
P=film/scene/world
N="node --no-warnings --experimental-strip-types"
# Run these commands in bash.
$N --test "$P/rules.test.mjs"
$N "$P/platform.mjs" verify "$LAB"
$N "$P/platform.mjs" check "$LAB"
$N "$P/report.mjs" "$LAB/runs/basin-004" verify
$N "$P/publish-local.mjs" "$LAB/runs/basin-005" check
```

Verify regenerates seven game and seven pilot beds and checks reference and history hashes. Check reproduces the two locked 004 cohorts. The final command verifies all indexed 005 artifacts and regenerates four terrain versions per validation seed plus initial water. See pilot.json and history.json for compact versioned records. The pilot, generation, still-export and review tooling commits can differ. Both sides of each lit comparison used the same renderer revision. Use the recorded engine checkout for recreation. Never overwrite a sealed run.

## Start a new experiment

1. Run platform.mjs init against a new local library in a copy of the study tree to register the baseline, references, 256 development seeds and final reserve. The local final file is owner-readable and excluded by commitments. This is a workflow separation, not a security boundary. Never inspect or select from it during development.
2. Copy basin-004.json to a new plan, give it a fresh ID, parent, hypothesis, founders, RNG salt and cohorts. Keep 1259 as a regression. Include prior weaknesses. Use fresh validation seeds outside development, the final reserve and previously seen worlds. Store a new implementation as a versioned module. Include each dependency in the run code hashes. Keep old recipes executable in their source checkout.
3. Run the stages below with the plan as the last argument. Search reads the parent's decision and any compatible retained recipes. Rows include failures, scores, parents and per-seed metrics. The six archive bins preserve a mix of jointed, massive and mesa programs with different steep areas. Recombination, insertion, deletion, substitution and weight changes are seeded. Repeating search resumes by replaying the deterministic proposal order and loading existing rows. Validate only after selection. Solver checkpoints complete pairs. A source or plan change requires a different run.
4. Review the labeled clay only after blind judgments. Send only the packet directory to a critic. The sealed key stays outside it. Export a ballot after providing local evidence for every pair. Repeats check side bias. Keep human and AI ballots distinct. The 004 clay ballot was one AI review with reversed repeats. It is not human calibration.
5. Use the still stage only for a locked finalist. It uses local Chrome WebGPU and Blender 5.2 Metal and checks both independent spring workers. Avoid gameplay measurements. Write decision.json with id, status, reason, next and a reuse array of compatible archive row indices. A failure blocks promotion. Seal the report only after checks. No run changes gameplay.

```sh
for stage in search validate check solver clay; do
  $N "$P/platform.mjs" "$stage" "$LAB" "$PLAN" || exit 1
done
$N "$P/review.mjs" "$RUN" clay-study clay
$N "$P/review.mjs" "$RUN" clay-study ingest "$BALLOT"
$N "$P/platform.mjs" stills "$LAB" "$PLAN"
$N "$P/review.mjs" "$RUN" panel clay
$N "$P/review.mjs" "$RUN" lit-panel lit
$N "$P/report.mjs" "$RUN" seal
```

## Rules and scene contracts

A recipe uses at most twelve ordered [name, strength] pairs. Strength ranges from 0 to 1. rules.mjs exposes the registry and independent bedding, fault, joint and drainage fields. The pilot supplies a seeded bed column with material names, tilt, strength and joints. The real game carves channels and fills basins first. A static buffer protects these and low ground. Caprock concentrates relief on one local contact, fault shifts panels, joint and canyon cut fissures and concavities, erosion and retreat depend on exposure, cliff increases local relief, mesa and butte shape broad and isolated remnants, and sediment and talus move mass downhill. Operators return a 256 square Float32 grid in world units. The browser and headless game use the same adapter before the water warmup. The exported scene stores the seed and recipe and evaluated geometry. Appearance uses the existing shared material inputs. The proposed bed identities do not yet drive a new material shader.

## First brief experiment

The fixed basin-005 experiment consumes 004's selected recipe and decision. Its versioned brief.json supports two valley depths with the other scenario tags held fixed. The high and moderate profiles use the same cap and local peak erosion. No independent controls for meander, plants or settlements yet. The masked relief change happens above 12 units. The player gets the same spring network, though flow, build sites and home survival can change. Regional relief is P90 minus P10 over the first 180 rows. Openness is mean low-ground width. Shelf, spike and steep-cell definitions are shared with the pilot. The step proxy counts recurring flats separated by drops, including natural benches. Treat its limits as hypotheses.

For a fresh reproduction use an unsealed copy with 004 present and no 005 folder. Keep the original reserve and development manifest. Run population.mjs with LAB. It freezes the 16 development, 64 random validation and three diagnostic seeds before search. Eighteen trials optimize both pass rate and lower-tail score. The measured score saturates inside the bands. Every seed stays in the denominator. Outliers are reviewed separately. A new hypothesis needs a fresh run ID, implementation version and new validation cohort.

```sh
R="$LAB/runs/basin-005"
$N "$P/population.mjs" "$LAB"
$N film/scene/basin/solver.mjs "$R" --sample --resume
$N "$P/moderate.mjs" "$R"
node film/scene/basin/clay.mjs "$R" "$R/clay" gallery
$N "$P/review.mjs" "$R" panel clay
"$BLENDER_PYTHON" "$P/depth.py" "$R"
$N "$P/publish-local.mjs" "$R" seal
```

The first four random seeds are the gameplay sample. The first one is also the fixed lit sample. The film planting action was illegal there. The research worker uses the common fill from the spring test. The comparison concerns the two depth settings on this world. The 004 still comparisons use the original seed 777 film action. Neither dataset measures temporal stability.

## Storage

Keep CSV-sized JSON, checksums, rules and compact history in Git. Keep the local study outside the repo, including checkpoints, ballots, raw evaluated scenes, EXRs and PNGs. The two runs occupy about 2.9 GB. Back up the entire tree before moving it. The hashes exclude logs and dot caches. Retain failures and reference provenance. Deleting an indexed artifact breaks verification. Store subsequent ballots under new names outside a sealed index. The final seed reserve must never be packaged for reviewers.
