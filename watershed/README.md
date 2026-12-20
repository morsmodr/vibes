# Watershed

A daily water game. Everyone gets the same valley and the same year of weather, shapes the land, plants fields and watches where the water goes.

Status: proof of concept. Today's build is one 5-minute year with fields and a weather forecast, on the same valley for everyone each day. The rest of the daily challenge described in [BRIEF.md](BRIEF.md) is being built.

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
- **Goal:** the curve at the bottom shows the year's weather: rain rises above the line, drying falls below it. Rain waters every field. In calm and drought a field stays alive only with water nearby, and a flooded field drowns. Harvest grows while fields are damp.
- **Today's valley:** the plain address opens the valley for today's UTC date, the same for everyone, simulated at 256×256 on the CPU.
- **Practice:** `?seed=123` opens a practice valley, simulated on the GPU at 512×512 where WebGPU is available.
- **Other URL options:** `?cpu` runs as on a device without WebGPU, `?n=256` sets a practice valley's grid, `?debug` shows timings.
- **Tests:** `npm test`.
- **Metrics:** `npm run metrics` checks performance, simulation accuracy and balance against targets (see DESIGN.md).

## Stack

- TypeScript, Vite and three.js (`WebGPURenderer`, which falls back to WebGL2).
- Water runs in a Web Worker at 256×256 for today's valley, and on WebGPU compute at 512×512 for practice valleys.
- Typefaces: National Park and Newsreader, both under the SIL Open Font License (`src/hud/fonts/`).
- Static site, no backend.
