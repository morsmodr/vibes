# Watershed

A shared year in a living valley. For the January 3, 2027 demo, choose a dam crossing and raise homes before the weather turns. Five farms already work the river.

## Read first

1. [BRIEF.md](BRIEF.md) sets production goals and file ownership. Read it before any work.
2. [GAME-DESIGN.md](design/GAME-DESIGN.md) is the approved reference for play, scoring, evidence and open questions.
3. [AGENTS.md](AGENTS.md) explains coordination. [DESIGN.md](DESIGN.md) preserves the decision and measurement history.

## Run the earlier build

At `ba4dd6a5`, the game still uses earthworks, planting, seasonal planning, manual sandbags and an earth tiebreak. The controls below describe that revision. They are superseded for the demo.

```bash
npm install
npm run dev
```

Open the printed URL.

- **Tools:** Dig (1), Fill (2), Plant a field (3). Left drag or one finger uses the tool. Right drag or two fingers turn the view. Scroll or pinch zooms.
- **Planting.** Select Plant a field and tap dry ground. The outline shows the proposed crop and row direction. Tap another spot to compare or press **Plant** to spend the quoted earth. A dashed outline explains why the spot is blocked. Escape or the close button cancels.
- **Growing conditions.** The original ground sets the extra yield earned while damp. Water within ten cells helps now, but may move. The outlook uses the current water level and this season’s forecast. It cannot predict a future diversion. Alpine grows rye, hay and vines. Basin grows maize, chiles and alfalfa. All six share the same growth, harvest and loss rules.
- **Looking closer.** During planning, tap a cottage or its symbol to zoom in. Tap it again to return. If you visit several homes, each return takes you back one view. A tap spends no earth. Drag to draw with Dig or Fill.
- **Sandbags.** You have three for the year. While water moves, tap a home to raise its doorstep for the rest of the year. Each home can take one. Look for amber windows and ripples as water rises. Tapping an amber edge light places a bag and turns the camera toward that home. A ring of bags stays around the cottage. Deep water can still flood it.
- **Follow the water.** Tap a roof during planning. Blue arrows show the strongest local flow into that home last season, or during the spell that flooded it. Before the first rain there is no flow history. For an overview, tap the home count during planning or at year-end.
- **Protect a home.** Choose Fill for a bank or Dig for a drain. Follow the pink dashes with the smaller brush. When only one route works the close-up highlights that tool. The estimate assumes one steady pass. A slower drag can spend more earth. A flooded home stays lost for the year.
- **Forecast.** Rain rises above the line and drying falls below it. Spring rain falls at 60% strength. Rain waters every field. In calm and drought a field stays alive only with water nearby, and a flooded field drowns. Harvest grows while fields are damp.
- **Year’s end.** Tap a mint checked house on the landscape or in the overview. Blue arrows trace the strongest local flow into that home during the flood you prevented. Pink outlines show nearby ground you had changed by that season. Back to results returns to your view. Copy result includes the comparison when it is ready.
- **Today's valley:** the plain address opens the valley for today's UTC date, the same for everyone.
- **Practice** by opening the valley name in the upper left. Choose Alpine or Basin, enter a seed or shuffle it, then select **Open valley**. The same landscape and seed reproduce the same terrain and weather. Select **Today’s valley** to return to the daily challenge. Switching ends the current run.
- **Share a valley** by copying its address, for example `?landscape=basin&seed=42`. Existing `?seed=123` links still work, though a seed outside the calendar can open a different valley after new ones are added.
- **Other URL options:** `?cpu` draws with WebGL2, as on a device without WebGPU. `?debug` shows timings.
- **Tests:** `npm test`.
- **Metrics:** `npm run metrics` checks performance, simulation accuracy and balance against targets (see DESIGN.md).

## Stack

- TypeScript, Vite and three.js (`WebGPURenderer`, which falls back to WebGL2).
- Water runs in a Web Worker at 256×256 on the CPU in every game, so the same moves give the same result on every device. The GPU only draws.
- Typefaces: National Park and Newsreader, both under the SIL Open Font License (`src/hud/fonts/`).
- Static site, no backend.
