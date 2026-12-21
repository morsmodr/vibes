# Watershed still lab

Two separate sources are allowed. All earlier spring sequences, scores, targets, storyboards and comparisons are historical research. The old commands are retired. No recording, animation export or publishing takes place here.

## Current one-dam gameplay

Use Node 22 with TypeScript stripping, Python 3, macOS with Metal and Blender 5.2.3 LTS with NumPy and OpenImageIO. Run inside film/scene. Set GAME to the director’s matching Year N game root, INPUT to a frozen scene/3 still from that build and ROOT to a new directory outside both trees.

```sh
mkdir -p "$ROOT/proofs"
node --no-warnings --experimental-strip-types replay.mjs "$GAME" "$ROOT/proofs" "$INPUT"
python3 year_still.py "$INPUT" "$ROOT/proofs" "$ROOT/reach" reach
python3 year_still.py "$INPUT" "$ROOT/proofs" "$ROOT/amber" amber
```

Use exact solver samples only. The verifier loads the challenge and solver from GAME. It validates a legal start, executes the plan on a fresh world and compares terrain, depth, extended bed and packed current bytes plus home count, gate fraction and time. Planning uses the initial water. The game establishes farms as part of scenario setup. The replay proof is scoped to this manifest and data file. It does not certify editorial causality, animation, missing mesh attributes or continuity. Recreate it after changing source or simulation. The relighter links read-only inputs into a new directory, hashes all files, checks drift, runs an isolated still under the shared lock and saves a linear master, developed PNG and timing. Check available space and coordinate with gameplay before starting jobs.

## Scenery only

These landscape views carry no plan, settlement, action history or game result. The playhead sets sky and ripple phase. Chrome with WebGPU and the local Vite dependencies are also needed.

```sh
node source-check.mjs
node --experimental-strip-types --test natural.test.mjs
python3 still.py valley "$ROOT/base" --engine eevee --recipe profiles/control.json
python3 still.py valley "$ROOT/relief" --engine eevee --recipe profiles/cirque.json
python3 compare_eevee.py "$ROOT/base" "$ROOT/relit" amber
```

The shared reader uses Y-up game coordinates, column-major transforms, linear sRGB and per-corner terrain charts. Water carries height, offset and signed flow. A common atmosphere and Neutral display transform follow lighting. The optional river shader approximates sky reflection and near-bank visibility, with EEVEE screen tracing and motion derived from the exported clock. Blender seconds include writing, exclude preparation and do not measure animation throughput. No changes here to playable terrain or simulation.
