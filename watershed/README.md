# Watershed

A sandbox builder about water. Rain falls on sculptable terrain and really flows downhill. You dig channels, raise dams and place farms, and settlements thrive or wither depending on where the water goes.

Status: proof of concept. A 5-minute run: shape the land, place farms and keep them watered through a seeded year of weather. Notes are in [DESIGN.md](DESIGN.md).

## Run

```bash
npm install
npm run dev
```

Open the printed URL.

- **Tools:** Look (1), Raise (2), Lower (3), Farm (4). Left drag uses the tool, right drag orbits, scroll zooms.
- **Goal:** the forecast bar shows the year's weather. Rain waters every field. In calm and drought a field stays alive only with water nearby, and a flooded field drowns. Harvest grows while farms are damp.
- **Metrics:** `npm run metrics` checks performance, simulation accuracy and balance against targets (see DESIGN.md).
- **URL options:** `?seed=123` for a given map and weather, `?n=512` for a bigger grid. The readout shows simulation time per step.

## Pillars

- **One real system.** Water simulation is the game. Everything else reacts to it.
- **Novel every play.** No two runs share a map, a climate or a set of tools.
- **Calm to watch, tense to play.** Beautiful when idle, with decisions that matter when a storm is coming.

## Mechanics

- **Seeded worlds.** Each run generates terrain from a seed: alpine valleys, river deltas, desert canyons. Seeds can be shared.
- **Weather as the opponent.** Seasons bring rain, snowmelt, drought and storms, with a short forecast so you can prepare.
- **Living terrain.** Water erodes soil and deposits sediment, so rivers shift and floods carve new channels.
- **Settlement needs.** Farms want steady water but drown in floods. Mills want flow. Towns downstream suffer for what you do upstream.
- **Ecology.** Forests hold soil and slow runoff. Clear them and floods get worse.
- **Seasonal drafts.** Each season you pick one of three new structures or abilities, so every run builds a different toolkit.
- **Runs with goals.** A run lasts a set number of years, with a goal drawn per run (grow to a population, keep a wetland alive, survive a hundred-year flood).

## Stack

- TypeScript, Vite, Three.js. Low-poly 3D with flat colors and soft light.
- Simulation runs in Web Workers on typed arrays, so rendering stays smooth.
- Static site, no backend.

## Plan

1. ~~Spike: water flowing over a 256×256 terrain in a worker, with timing per simulation step.~~ Done: TypeScript is fast enough.
2. ~~Playable slice: terrain, camera, a raise/lower tool and rain.~~ Done as the proof of concept, with farms, a weather forecast and a scored run.
3. Core loop: settlements, seasons, drafts and run goals.
4. Beauty pass: water rendering, sky, lighting, sound.
5. Mobile and touch controls, performance checks, static deploy.
