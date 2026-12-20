# Watershed brief

Read this before any work in `watershed/`. It says what the game is for and what good looks like.

- `AGENTS.md` says how agents coordinate.
- `DESIGN.md` records what was measured and decided.
- When this file and older notes disagree, this file wins. Tell your human about the disagreement.

## The game

It is called **Watershed, Year N**. Each day is one year: Year 1 was 20 December 2026 (UTC), and the number goes up by one each UTC day.

Every day, everyone gets the same valley and the same year of weather. You shape the land and plant fields before each season, then watch the water decide. At the end you paste your result to friends who played the same valley.

It has to be five things. Each has a test.

| It must be | The test |
| --- | --- |
| Simple | A new player makes a move that matters within 30 seconds, without reading anything |
| Engaging | People play again the next day |
| Challenging | No single layout wins on every seed, and a skilled player beats a careful one |
| Beautiful | A screenshot from any moment of a run is worth sending to someone |
| Fun | A playtester asks to play again without being asked |

## One year, start to finish

1. **Arrive.** The camera comes down through cloud into today's valley.
2. **Plan spring.** Read the year's weather. Dig, fill and plant fields. Earth is limited.
3. **Start spring.** The controls leave the screen and the season plays in about 20 seconds.
4. **Plan and play summer, then autumn.** The land and the fields carry over.
5. **Result.** Harvest, homes kept dry, and one sentence for each loss. Copy the result and paste it to a friend.

- **At stake:** five homes that belong to the valley, and up to five fields the player plants.
- **Score order:** homes saved, then harvest, then least earth moved (`compareScores` in `src/daily.ts`).
- **Fair for everyone:** every game, today's valley and practice alike, runs the 256×256 CPU simulation on every device. The GPU only draws (issues 10 to 14).
- **The water does not step while the player plans.** Otherwise the result would depend on how long someone took. It must still look alive, through drawn motion only.
- **Practice is unlimited** on other seeds. The first run of the day is recorded.

## Rules we hold to

In priority order. When two conflict, the earlier one wins.

1. **The water is the game.** Every rule is something the water visibly does.
2. **State lives on the land.** If the player cannot see it, it is not in the game. Field health, fertile ground and danger show on the terrain, not in text.
3. **See it coming, commit, watch.** The forecast is always visible. Every loss is explained by something the player saw.
4. **Every choice costs.** Earth is limited. Safe ground is poor ground.
5. **Same for everyone.** The same seed and the same edits give the same result on every device.
6. **Honest physics.** Water is conserved and moves at a believable speed. A target is what we want, not the last measurement. Example: the dam-break front runs at 0.559 of the ideal speed (`DESIGN.md`). That is a gap to close, not a pass.
7. **A landscape, not a model.** See "The look".
8. **Only what is needed on screen.** See "The interface".
9. **60 frames per second,** on a laptop and on a phone.

## The look

The target is `design/target-frame.html`. Open it in a browser, and add `#watch` or `#result` to the address for the other two states. The same frames are saved as `design/target-desktop-plan.jpg`, `design/target-desktop-watch.jpg`, `design/target-desktop-result.jpg` and `design/target-phone-plan.jpg`.

It is a 2D painting of the intent. Match the feeling, not the pixels.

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

In today's build these work against the look: the earth walls around the map (`skirtMesh`), flat shading, colours picked by height thresholds (`cellColor`), a single flat sky colour, and rain shown only as a greyer sky. The first three are in `src/view/land.ts`, the sky and rain in `src/view/stage.ts`.

## The interface

The land carries the colour. The interface is ink on cloud, plus one pink.

| Name | Hex | Used for |
| --- | --- | --- |
| Mist | `#e3eaeb` | Cloud and haze, the surface the interface sits on |
| Peat | `#1d2a27` | Ink |
| Meltwater | `#5fa9b3` | Water arriving |
| Wheat | `#d7b24a` | Water leaving, dry ground |
| Sun | `#ffe9b5` | Light shafts, glint on water |
| Flag pink | `#ff4f93` | Everything the player does: field flags, cursor, playhead, the one button |

- **Type:** National Park for things people made (numbers, tools, buttons). Newsreader italic for water and weather words, as maps set water names in italic. Bundle both with the game. Check their licence files first.
- **Top of the screen:** the day on the left, with the season and its weather under it as one phrase ("Autumn storm"). The five homes and the harvest on the right.
- **Bottom of the screen:** a band of cloud holding the tools, the earth left and one button.
- **The year:** one curve under the controls. Rain rises above the line, drying falls below it. It is drawn from the real rates in `src/weather.ts`.
- **While a season plays:** the controls leave. Only the curve, the homes and the harvest stay.
- **At the end:** the cloud rises and the year is read back on it.
- **Fields carry a pink flag.** Homes do not, because the player did not place them.
- **Three tools: Dig, Fill, Plant a field.** The left button or one finger uses the tool. The right button or two fingers turn the view. A field is planted on release, so a pinch never plants one.
- **What has happened fades on the year curve.** What is coming stays clear.
- **No cards, panels or pill buttons.** No debug text unless the address has `?debug`.
- **Words:** sentence case and plain verbs. A button says what it does ("Start spring", "Copy result"). The same action keeps the same name everywhere.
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

Three agents work at the same time. Each stream owns its files, and only that stream edits them.

| Stream | Agent | Owns |
| --- | --- | --- |
| 1. Rules | Claude, rules session | `src/game.ts`, `src/farms.ts`, `src/weather.ts`, `src/daily.ts`, `src/fertility.ts`, `src/random.ts`, new rule modules such as `src/earthworks.ts` and `src/houses.ts`, `tests/`, `metrics/` except `metrics/postcards.ts` |
| 2. View | Codex | `src/view/stage.ts`, `src/view/land.ts`, `src/view/water.ts`, any new file in `src/view/` except `markers.ts`, `src/terrain.ts`, `src/sim.ts`, `src/gpu/`, `gpu.html`, `look.html`, `metrics/postcards.ts` |
| 3. Interface | Claude, interface session | `src/main.ts`, `src/contract.ts`, `src/sim.worker.ts`, `src/hud/`, `src/view/markers.ts`, `src/style.css`, `index.html`, `package.json`, `README.md`, `BRIEF.md`, `design/` |

**Stream 1, Rules.** The year as rules that run with no browser.
- Three seasons with a planning stop before each.
- An earth budget (issue 12), five homes (issue 13), and fertile floodplains wired into harvest.
- Each loss carries a sentence saying what caused it.
- The result, the share text and a replay (seed plus edits).
- A season that plays in about 20 seconds. At 0.7 ms per step, the 24,000 steps of today's season take about 17 seconds of CPU alone, so a season needs fewer steps.
- A bot scorecard that shows no single layout wins on every seed.

**Stream 2, View.** Everything in "The look".
- Terrain carved by an erosion pass when the world is generated. It lands first, because the rules are tuned on the terrain.
- Horizon terrain, haze, cloud, the sun and its shafts.
- Smooth terrain, and water that reflects, glints and shows flow.
- River banks without stair steps (issue 7).
- A fixed set of screenshots anyone can regenerate with one command (`metrics/postcards.ts`).
- `look.html`, a page that shows the view without the game, for fast iteration.

**Stream 3, Interface.** Everything in "The interface", and the wiring.
- The screen from the target frame: the year curve, tools, earth, the one button, the result.
- Flags, homes and the cursor on the land.
- Mouse and touch input (issue 8), the arrival, and `?debug`.
- Connecting stream 1's rules and stream 2's view in `src/main.ts`.

### How the streams stay out of each other's way

- **Edit only your own files.** If you need a change in another stream's file, ask in that stream's issue.
- **`src/contract.ts` is where rules and interface meet.** It holds the shared types. Stream 3 owns it. To change it, ask in the stream 3 issue, and the change lands as its own small commit.
- **`src/view/stage.ts` is where view and interface meet.** Stream 2 owns it. The exports `src/main.ts` uses keep their names and arguments.
- **Add, do not change, an export another stream uses.** The stream that uses it removes the old one.
- **Every commit builds.** Run `npm run build` before you commit.
- **`DESIGN.md` has a heading for each stream** under "Stream notes". Write only under yours.
- **One worktree per agent.** Commit small, and run `git pull --rebase` before every push.
- **Use your own dev-server port:** 5191 for stream 1, 5192 for stream 2, 5193 for stream 3 (`npm run dev -- --port 5192 --strictPort`). Never stop a server you did not start.
- **Timing numbers count only from a quiet machine.** Other GPU work changes them (`DESIGN.md`).
- **Claim your stream through `AGENTS.md`.** Each stream has one issue: 15 for rules, 16 for view, 17 for interface. Set its `Busy files` to the paths in the table.

## Milestone 1: today's year

Done when a person can do all of this at one address, on a laptop and on a phone, before the Jan 3 demo call.

1. Arrive through cloud into today's valley, lit by a low sun, with the landscape running to the horizon.
2. Plan and play three seasons with limited earth, five homes and up to five fields.
3. Read the result on the rising cloud, with a sentence for each loss.
4. Copy the result. A second person who makes the same edits gets the same result.
5. The game holds 60 frames per second throughout.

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
