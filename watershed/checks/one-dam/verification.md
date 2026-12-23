# One-dam verification

Local branch `codex/watershed-one-dam` began at fetched `origin/main` `cc18cd491d500cb6563e8eb13d76d09477fb4bebda34fedd8a98b51c6e01daba`. All commands run inside `watershed/`. No original-machine simulation files are required.

## Reproduce

- `npm run check`, `npm test` and `npm run build` passed. The existing suite passed 41 tests. Vite warns about the Three WebGPU chunk above 500 kB.
- `npm run dam:test` runs the fixed solver fixture and rule tests. `FULL=1 npm run dam:test` passed 9 tests including independent replay and control. The two runs used different batch boundaries and matched the game state and final depth array.
- `node --experimental-strip-types checks/integrated.mjs a42 b42` passed the existing coupled water check for both landscapes. Maximum absolute budget residuals were 0.00163 and 0.00395.
- `npm run dam:batch -- --pool` surveys development seeds. `npm run dam:batch` runs the frozen series. Use `JOBS=2` for a smaller machine. Complete rows are written atomically in `.local/1-survey/` and reused on restart. Start a new version with a new cache directory if changing rules or survey settings. The holdout command also writes `.local/holdout.json`. `npm run dam:batch -- --publish` adds every surveyed valley whose clues help to the end of `src/reach/levels.json`, spreading Basin evenly, and keeps the published ones as they are. None of the scores or search traces enter the browser bundle.
- After building, run `npm run preview -- --host 127.0.0.1 --port 5196`. Run `npm run dam:play -- http://127.0.0.1:5196/ desktop first capture`, then replace `first` with `second` and `lower`. Use `phone second capture` for touch with a deliberately delayed comparison. Captures and performance samples go in `.local/`. These scripts use the project's local Chrome path and Playwright. The interactive game itself only needs the production build.
- `node --experimental-strip-types checks/one-dam/recovery.mjs` checks the demo clock, blocked storage, keyboard, cancellation, pan, pinch, orientation, restarts, duplicate commitment, stale messages, visibility, worker interruption and context loss. Faults are injected at the browser API boundary.
- `node --experimental-strip-types checks/one-dam/access.mjs` verifies the 390 × 844 touch layout. The first 18 and the last 6 surveys were exercised in two passes. All 50 site taps and 120 home lift and lower pairs succeeded. The test checks target separation in the first painted layout and confirms that preview time stays at zero.

## Survey and rules

The original 256 × 256 playable grid sits inside a 288 × 288 coupled reach. The survey, warmed flow, legal planted plots, outer drainage and seeded weather are shared by live play, replay and the left-alone control. A surveyed crest changes one row or column in both beds. At step 9,600 the complete section is restored from the planted bed. Stoplogs animate clear over 108 water steps, about 0.45 seconds of presentation time. The hydraulic opening happens at the boundary. Foundations add 1 m to the threshold without changing yard flow.

House and field rules sample every four water steps, 12 times per simulated second. The study's warning uses the square root of smoothstep from 0.25 to 1 times threshold, exponential approach factors 18/60 rising and 5/60 falling, and brightness at least 0.9. Every fifteenth tick except season ends places at most one 0.15 m bag at the first eligible surviving home in ID order, three total. Controls get the same policy with no dam or lifts. The no-bag variant removes bags from both bots. All lift combinations reuse measured depth histories because doorway height never changes flow.

Historical marks come from a separate 20-second shower and 10-second drain. The independent site preview runs fixed calm, drought, storm and recession phases. The bot uses the same mark and duration bands, relative elevation, threatened homes and crop warnings exposed by the landscape targets. Hold a home or focus it with the keyboard for the ground and mark readings. The scored future only enters admission checks and outcome measurement.

The raw 20270103 valley failed the effects check with three candidates. Year 15 uses validated Alpine 42 for terrain and weather while retaining January 3 for sharing and storage. Other unsurveyed or rejected keys resolve deterministically within the same landscape. The bank contains 84 Alpine and 27 Basin levels. From Year 6 each day takes the next one, so none repeats until all have had a day. Retry reloads the page. Legacy earthwork records keep their existing rules and separate storage. The active #15 reservations kept the old metrics bot and tests unchanged. The new production survey lives in `src/reach/siting.ts` and does not import metrics.

## Frozen holdout

The previous sample ended October 23, 2027. The new series starts January 1, 2028. No settings were tuned on this series. The first 100 dates produced 14 qualifiers and 9 wins, 4 close outcomes and 1 loss. Continuing chronologically through May 10 produced 20 of 131 (15.3%). Seventeen failed the crossing check and 94 failed the effects check. Eighteen qualifiers offered two crossings, two offered three. Eight granted one foundation, twelve granted two.

[Every date and its outcome](holdout.csv) is retained. The sites column counts surveyed candidates in rejected rows and offered crossings in accepted rows. A win (1) saves more homes or gains over 5% grain at equal homes. Losses (−1) use the reverse test. Zero covers exact ties and small differences. For individual fields the absolute change must exceed 5% of the larger yield on at least two fields. Admission precedes bot choice.

| Comparison over 20 | Wins | Close | Losses |
| --- | ---: | ---: | ---: |
| Visible clues vs first crossing and lowest homes | 12 | 7 | 1 |
| Only crossing changes, clue homes fixed | 9 | 9 | 2 |
| Only lifts change, clue crossing fixed | 5 | 15 | 0 |
| Visible clues vs simple, both without bags | 11 | 7 | 2 |

The simple bot saved 83 homes and grew 21,763.03 grain across the 20. The clue bot saved 88 and grew 23,096.63. Choosing the best legal plan in each valley saved 92 and grew 23,616.67. The clue bot matched that individual optimum in 13 valleys. This measures clue utility under fixed policies. Human comprehension remains untested.

## Matched browser runs

Practice 42 used identical weather, planted terrain and initial framing. With the near and second lowland homes lifted, crossing one saved 4 homes and grew 531.32 grain. Crossing two saved 4 and grew 740.27. At second 165 the two right-bank fields were visibly withered at the first crossing and green at the second. Their yields changed from 56.13 and 52.00 to 240.99 and 236.62. Leaving the second lowland home down at crossing one lost it at second 277.33, giving 3 homes and 531.32 grain. Left alone saved 1 and grew 369.84. The tests compare unrounded worker results against independent headless runs.

Desktop Chrome used WebGPU at 1280 × 800. Across three captures, time to input was 4.08–4.83 s, mean frame rate 58.92–59.85 fps and the 95th percentile frame interval 17.5 ms. Season lengths ranged from 19.98 to 20.18 s. Post-collection main-page JS heap in the restart check measured 20.40, 21.93 and 20.81 MB. These figures exclude GPU resources and do not establish long-term leak freedom.

Touch emulation used WebGL2 at 390 × 844. Time to input was 7.73 s, frame rate 59.33 fps, p95 interval 17.4 ms and seasons 19.98–20.00 s. The first home moved through ten sampled positions and returned to its original projected height on reversal. Holding back the comparison until after scoring preserved the score and updated the comparison text on arrival. Desktop and touch results, loss events and controls matched independent headless replay. No physical phone was tested.

The legacy `npm run metrics -- --quick` benchmark passed 3 of 4 targets. Baseline time was 1.009 ms per Node step. The repeats measured 1.518, 1.761 and finally 1.372 ms against a 1 ms target with host load averages 7.9, 15.0 and 7.5. The measured JS solver and benchmark are unchanged. Conservation drift was −2.81e−7%, dam-break speed 0.559 times Ritter and repeatability exact. The reserved history append was redirected locally. Legacy earthwork strategies are superseded for gameplay evaluation.

## Blind check

Hand over the phone without instructions. Observe the first 30 seconds and whether the player starts a year. At the result, ask what they would change and why.
