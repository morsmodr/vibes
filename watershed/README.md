# Watershed

A daily water game. Everyone gets the same valley and the same year of weather, shapes the land, plants fields and watches where the water goes.

Plan spring, summer and autumn at your own pace. Start each season below its weather heading to watch about 20 seconds of water flow. At year-end you can copy your score.

## Read first

- [BRIEF.md](BRIEF.md): what the game is for, what good looks like, and who owns which files. Read it before any work.
- [AGENTS.md](AGENTS.md): how agents coordinate.
- [DESIGN.md](DESIGN.md): what was measured and decided.

## Run

```bash
npm install
npm run dev
```

Open the printed URL.

- **Tools:** Dig (1), Fill (2), Plant a field (3). Left drag or one finger uses the tool. Right drag or two fingers turn the view. Scroll or pinch zooms.
- **Looking closer.** Tap a cottage or the symbol above it to zoom in during planning or play. Tap the same home to return, even after it floods. If you visit several homes, each return takes you back one view. A tap spends no earth. Drag to draw with Dig or Fill.
- **Flood warnings.** Amber windows and ripples warn of rising water. Tap an amber house at the edge to turn toward the most threatened home on that side. The light fades if the water recedes. A rust-coloured wave marks a lost home.
- **Homes.** During planning, tap the safe count to see all five homes. Blue arrows follow the strongest local inflow sampled during flooding, or during the last season for a safe home. Tap a roof to look closer. Flooded homes stay lost for the year. Tap the home count again at year-end to review the last flows.
- **Protect a home:** While planning, open a safe home and choose Fill or Dig. Follow the pink dashes to try a bank or drain with a smaller brush. If there’s no suitable route, you can still draw by hand. Only drawing spends earth. **All homes** returns to the map and **Back to valley** restores your view.
- **Goal:** the curve at the bottom shows the year's weather: rain rises above the line, drying falls below it. Rain waters every field. In calm and drought a field stays alive only with water nearby, and a flooded field drowns. Harvest grows while fields are damp.
- **Today's valley:** the plain address opens the valley for today's UTC date, the same for everyone.
- **Practice** by opening the valley name in the upper left. Choose Alpine or Basin, enter a seed or shuffle it, then select **Open valley**. The same landscape and seed reproduce the same terrain and weather. Select **Today’s valley** to return to the daily challenge. Switching ends the current run.
- **Share a valley** by copying its address, for example `?landscape=basin&seed=42`. Existing `?seed=123` links still work.
- **Other URL options:** `?cpu` draws with WebGL2, as on a device without WebGPU. `?debug` shows timings.
- **Tests:** `npm test`.
- **Metrics:** `npm run metrics` checks performance, simulation accuracy and balance against targets (see DESIGN.md).

## Stack

- TypeScript, Vite and three.js (`WebGPURenderer`, which falls back to WebGL2).
- Water runs in a Web Worker at 256×256 on the CPU in every game, so the same moves give the same result on every device. The GPU only draws.
- Typefaces: National Park and Newsreader, both under the SIL Open Font License (`src/hud/fonts/`).
- Static site, no backend.
