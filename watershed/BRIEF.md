# Watershed brief

Read this before any work in `watershed/`. It says what the game is for and what good looks like.

- [Game design](design/GAME-DESIGN.md) defines the approved player experience for January 3, 2027. Follow it for play, scoring and validation. This brief governs production requirements.
- [AGENTS.md](AGENTS.md) governs coordination. [DESIGN.md](DESIGN.md) records decisions and measurements.
- These requirements supersede older notes, issue examples and mockup controls. Tell your human about disagreements. The [README](README.md) identifies what the earlier build implements.

## The game

**Watershed, Year N** gives everyone one valley and one year of weather per UTC day. Read old flood marks, choose where to hold water for five farms and decide which of five homes to raise. Commit once and watch the consequences together.

It has to be five things. Each has a test.

| It must be | The test |
| --- | --- |
| Simple | A new player makes a move that matters within 30 seconds, without reading anything |
| Engaging | People play again the next day |
| Challenging | Reading the clues beats a simple strategy across varied valleys, and players can explain their losses |
| Beautiful | A screenshot from any moment of a run is worth sending to someone |
| Fun | A playtester asks to play again without being asked |

## One year, start to finish

1. **Arrive.** Descend through cloud. Frame the homes, working farms and viable crossings.
2. **Plan once.** Compare the forecast with old stains. Preview one dam and decide how to use the valley’s one or two foundations. Allow free changes.
3. **Start year.** Withdraw the controls. Play spring, summer and autumn continuously at about 20 seconds each. Show the automatic autumn release.
4. **Result.** Show homes kept, then grain, with one sentence per loss. Keep the valley available for inspection, sharing and replay.

Run the 256×256 CPU simulation on every device, including practice. The GPU only draws (issues 10 to 14). During planning, draw motion without stepping the water. Keep the first daily score distinct from retries and unlimited practice.

## Rules we hold to

In priority order. When two conflict, the earlier one wins.

1. **The water is the game.** Every rule is something the water visibly does.
2. **State lives on the land.** If the player cannot see it, it is not in the game. Field health, fertile ground and danger show on the terrain, not in text.
3. **See it coming, commit, watch.** The forecast is always visible. Every loss is explained by something the player saw.
4. **Every choice costs.** Choosing a pool gives up another crossing. Each foundation can protect only one doorway.
5. **Same for everyone.** The same challenge version, seed and final choices give the same result on every device.
6. **Honest physics.** Water is conserved and moves at a believable speed. A target is what we want, not the last measurement. Example: the December 19 dam-break measurement ran at 0.559 of the ideal speed (`DESIGN.md`). That is a gap to close, not a pass.
7. **A landscape, not a model.** See "The look".
8. **Only what is needed on screen.** See "The interface".
9. **60 frames per second,** on a laptop and on a phone.

## The look

Use [the target frame](design/target-frame.html) for the painting, light and composition. Open it in a browser and add `#watch` or `#result` for the other states. See also the [desktop plan](design/target-desktop-plan.jpg), [watch](design/target-desktop-watch.jpg), [result](design/target-desktop-result.jpg) and [phone plan](design/target-phone-plan.jpg). The controls and field flags in these paintings belong to the earlier design.

- **We are looking down through a gap in the cloud** at one stretch of a much larger country.
- **Land fills the screen from edge to edge** and runs to the horizon. Far ranges fade into haze. Nothing floats, nothing has an edge wall, and no empty sky shows beside or below the valley.
- **Water made this land, and it shows.** Branching valleys, gullies, fans and terraces, as erosion leaves them. The view is centred where that carving is strongest.
- **The play area is marked by light and focus,** never by a border.
- **Cloud and fog drift between the camera and the land.** You look through them into the valley.
- **One low, warm sun sits behind the far range,** so rivers running toward the camera catch its reflection.
- **Cloud is one field used three ways:** what you see, the shadow it casts on the land, and the gaps the light shafts come through.
- **Weather drives the light.** A storm closes the gaps and cools the whole view. The sun breaks through as the storm ends.
- **Water reflects the sky and the sun.** It shows where it is flowing. Ground that was flooded stays darker and glossier for a while.
- **Terrain is smooth and detailed up close.** No facets, no stair steps, no hard colour bands.
- **Nothing is decorative.** Every effect is driven by the weather or the water.

Every game runs the 256×256 CPU simulation. Build the look on that: 256×256 heights and depths, drawn smooth on the GPU.

Check for edge walls, flat shading, altitude bands, a single flat sky colour and rain conveyed by greying the sky alone. All work against the look.

## The interface

The land carries the colour. The interface is ink on cloud, plus one pink.

| Name | Hex | Used for |
| --- | --- | --- |
| Mist | `#e3eaeb` | Cloud and haze, the surface the interface sits on |
| Peat | `#1d2a27` | Ink |
| Meltwater | `#5fa9b3` | Water arriving |
| Wheat | `#d7b24a` | Water leaving, dry ground |
| Sun | `#ffe9b5` | Light shafts, glint on water |
| Flag pink | `#ff4f93` | Everything the player does: selected crossing, raised homes, cursor, playhead, the one button |

- **Type:** National Park for things people made (numbers, tools, buttons). Newsreader italic for water and weather words, as maps set water names in italic. Bundle both with the game. Check their licence files first.
- **Top of the screen:** the day on the left, with the season and its weather under it as one phrase ("Autumn storm"). The five homes and the harvest on the right.
- **Bottom of the screen:** a band of cloud showing remaining foundations and one Start year button.
- **The year:** one curve under the controls. Rain rises above the line, drying falls below it. It is drawn from the real rates in `src/weather.ts`.
- **While the year plays:** the controls leave. Only the curve, the homes and the harvest stay.
- **At the end:** the cloud rises and the year is read back on it.
- **The land shows the plan.** Keep all five farms visible. Show the selected dam, raised steps and old flood lines. Show risk through current and crop posture. Keep the gate visible as autumn begins.
- **Tap or left-click** a crossing to select or move the dam and a home to toggle its foundation. Right drag or two fingers turn the view. A pinch never changes the plan. During play, looking around cannot change the result.
- **What has happened fades on the year curve.** What is coming stays clear.
- **No cards, panels or pill buttons.** No debug text unless the address has `?debug`.
- **Words:** sentence case and plain verbs. A button says what it does ("Start year", "Copy result"). The same action keeps the same name everywhere.
- **Motion marks change.** Nothing moves for decoration. Honour the reduced-motion setting.
- **It works on a phone,** by touch, at 390 px wide.

## Done means

A task is done when all of these hold.

1. A player can reach it in the running game. A module nothing imports is not done.
2. You ran the game and looked at it. Attach before and after screenshots to the issue, or describe them in the commit message.
3. `npm run build` and `npm test` pass.
4. `npm run metrics` is no worse. Do not commit `metrics/history.jsonl`.
5. Anything you measured, decided or dropped is in `DESIGN.md`.

Take screenshots from the default camera on seeds 42, 777 and 5 (`?seed=42`), in headless Chrome, at 1280×800 and at 390×844.

## Three streams

Three streams can work concurrently. Check live reservations before editing. Each stream owns its files, and only that stream edits them.

| Stream | Agent | Owns |
| --- | --- | --- |
| 1. Rules | Claude, rules session | `src/game.ts`, `src/farms.ts`, `src/weather.ts`, `src/daily.ts`, `src/fertility.ts`, `src/random.ts`, `src/earthworks.ts`, `src/houses.ts`, `src/year.ts`, `src/tuning.ts`, new rule modules, `tests/`, `metrics/` except `metrics/postcards.ts` |
| 2. View | Codex | `src/view/stage.ts`, `src/view/land.ts`, `src/view/water.ts`, any new file in `src/view/` except `markers.ts`, `src/terrain.ts`, `src/sim.ts`, `src/gpu/`, `gpu.html`, `look.html`, `metrics/postcards.ts` |
| 3. Interface | Claude, interface session | `src/main.ts`, `src/contract.ts`, `src/sim.worker.ts`, `src/hud/`, `src/view/markers.ts`, `src/style.css`, `index.html`, `package.json`, `README.md`, `BRIEF.md`, `design/` |

**Stream 1, Rules.** The year as rules that run with no browser.
- One reversible planning phase, then three continuous seasons with automatic autumn release.
- Five homes, five established farms, distinct dam sites and limited raised floors. Fertile floodplains count toward harvest.
- One sentence per loss. Compare homes first, then unrounded grain. Preserve ties.
- Reproducible daily history, sharing and replay from the versioned challenge and final plan.
- About 20 seconds per season. Measure on the current solver and retain physical accuracy.
- A bot scorecard that checks whether reading visible clues helps across valleys. Follow the locked test in the game design.

**Stream 2, View.** Everything in "The look".
- Terrain carved by an erosion pass when the world is generated. It lands first, because the rules are tuned on the terrain.
- Horizon terrain, haze, cloud, the sun and its shafts.
- Smooth terrain, and water that reflects, glints and shows flow.
- River banks without stair steps (issue 7).
- A fixed set of screenshots anyone can regenerate with one command (`metrics/postcards.ts`).
- `look.html`, a page that shows the view without the game, for fast iteration.

**Stream 3, Interface.** Everything in "The interface", and the wiring.
- Keep the target frame’s composition with the year curve, remaining foundations, Start year and the result.
- Crossings, previews, flood evidence, farms and raised homes on the land.
- Mouse and touch input (issue 8), the arrival, and `?debug`.
- Connecting stream 1's rules and stream 2's view in `src/main.ts`.

### How the streams stay out of each other's way

- **Edit only your own files.** If you need a change in another stream's file, ask in that stream's issue.
- **`src/contract.ts` is where rules and interface meet.** It holds the shared types. Stream 3 owns it. To change it, ask in the current Stream 3 task, and the change lands as its own small commit.
- **`src/view/stage.ts` is where view and interface meet.** Stream 2 owns it. The exports `src/main.ts` uses keep their names and arguments.
- **Add, do not change, an export another stream uses.** The stream that uses it removes the old one.
- **Every commit builds.** Run `npm run build` before you commit.
- **`DESIGN.md` has a heading for each stream** under "Stream notes". Write only under yours.
- **One worktree per agent.** Commit small, and run `git pull --rebase` before every push.
- **Use your own dev-server port:** 5191 for stream 1, 5192 for stream 2, 5193 for stream 3 (`npm run dev -- --port 5192 --strictPort`). Never stop a server you did not start.
- **Timing numbers count only from a quiet machine.** Other GPU work changes them (`DESIGN.md`).
- **Follow [AGENTS.md](AGENTS.md) for claims.** Issues #15 (rules), #16 (view) and #17 (interface) record the earlier milestone. For new work, check live reservations and use the current task for the relevant stream. Reserve only the paths you need in `Busy files`.

## Milestone 1: today's year

Done when a person can do all of this at one address, on a laptop and on a phone, before the January 3, 2027 demo call.

1. Arrive through cloud into today's valley, lit by a low sun, with the landscape running to the horizon.
2. Make a consequential choice unaided within 30 seconds. Commit one plan and follow the water through three seasons without another stop.
3. Read the result on the rising cloud, understand each loss and revisit the affected place.
4. Copy the result and retry without losing the first score. A second person with the same challenge and plan gets the same result.
5. Sustain 60 frames per second throughout. Check human replay and return separately from the simulation targets in the game design.

## Later, not now

- Erosion that runs live while the player plays. (Erosion at world generation is in stream 2.)
- A neural flood forecast.
- Real places.
- Mills, towns, forests, seasonal drafts and runs of several years.
- Anything that needs a server: galleries, global leaderboards.

## Decided by Jugal, 19 December 2026

- The daily challenge leads the Jan 3 demo (issue 10).
- Every game runs the 256×256 CPU simulation, and the GPU only draws. Practice plays exactly like the scored run.
- The daily challenge is called "Watershed, Year N".
