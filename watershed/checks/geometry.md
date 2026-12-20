# Catchment study

Run `npm ci` once from watershed and start `npm run dev -- --host 127.0.0.1`.
Open `/look.html?landscape=basin&seed=42&detail=balanced&still&structure=D`
on the printed origin. Use `landscape=alpine` for the other valley.
Keep the same viewport, seed and camera between cases. Append `&clay`
to see the triangles under a fixed light, `&cpu` to try WebGL2, or
`&shot=close` for the stock inspection pose. The separate Basin 42
`&cliff` study takes precedence over these geometry variants.

| structure | Source | Dry surface |
| --- | --- | --- |
| A | 256² | Original adaptive mesh |
| B | 1024² | Existing weathering, finer shared edges |
| C | 256² | Revised geology on original topology |
| D | 1024² | Revised geology and finer shared edges |

B and D compute seeded relief and erosion again. Dense startup can take
several seconds. The new interior samples are a quarter or half a world unit
apart. Boundary, water, lowland and summit masks protect the original map.
Basin uses supported ledges broken at joints and recesses. Alpine connects
uphill spurs and relaxes lower shoulders. The first trial softened short
slopes too far. This revision keeps more local slope and seats vegetation
and debris on the revised triangles. Compare 42 with Basin 3 and Alpine 9
for unsupported tips, then Basin 20 and Alpine 22 for curvature.

## River study

Append `&drain` to the shaded D view. Press H once per stage and allow
the frame to settle. Reload to reset. The order after warm-up is calm
flow, storm, recession, fill and dig. The last two stages apply scripted
brush strokes and advance water. This uses the 256² CPU simulation.
Wet terrain follows the original triangular bed. The shallow ford fix
adjusts optical depth and the matching shader bed together at flowing
cells. Inspect Alpine 5 after the calm phase. In both 42 scenes follow
the river beyond the map. Exterior channels respond to boundary flux.
Their distant pools are visual and have no simulated storage. New exits
during flooding have only a short margin. Use a fresh page for each case.

Run the following from watershed with a Node version supporting type stripping.

```sh
node --experimental-strip-types checks/rock-seeds.mjs
node --experimental-strip-types checks/river-reaches.mjs
node --experimental-strip-types checks/river-reaches.mjs a5 b42 a42
```

The first screen ranks dry outliers before warm-up. The second checks ten
warmed maps and emits one JSON record per map. The third runs a subset.
Four-face wet connectivity and measured boundary discharge distinguish
an invisible reach from a physical interruption. Shared reaches can be
visited from multiple springs. Never sum these per-source discharges.
Storage can increase or decrease, including behind a player-made dam.

These are look-page experiments. They do not change scored play, picking
or replay. The dry surface can differ from brush and collision heights.
Validate those, live edits, moving shadows and frame cost before promotion.

## Weathered D

Use `structure=E` for the weathered version and `structure=D` for the
original. They share topology and the same eroded source. The first cut
study produced too many parallel grooves. Joint planes broke up the walls
but some cuts looked stepped. Branching helped, then smoothing the cut
field and limiting overlapping cuts reduced those steps. The last pass
preserves strict uphill and downhill routes even on nearly level Float32
edges. Run `node --experimental-strip-types checks/slope-support.mjs`.

On the twelve study maps the weathered meshes gained no new vertex
extrema or flipped faces and moved no initially wet samples. This does
not rule out every visually sharp ridge. The extra generation and
height sorting run once per mesh, with no extra render pass. The version
is still isolated from daily play.
