# Watershed, Year N

Five homes and five working farms share a river. Read the valley, choose one crossing for a dam and decide whose floors to raise. Then watch a year of weather test your plan. Tomorrow everyone meets in a new valley.

**Approved for the January 3, 2027 demo.** This is the reference for play. The [brief](../BRIEF.md) sets production requirements. The [README](../README.md) describes the earlier playable build.

## Two questions

**Which doorways will the water reach?** The lowest house may drain quickly. A hollow uphill can hold rain long enough to flood a home. Look for a stain across the door and signs that the water lingered. Raising a floor can keep a household safe even as the yard disappears. It leaves the river where it was.

**Where will holding water help the crops?** A pool can feed thirsty roots, drown the next field and leave too little water downstream. In the study, moving the dam seldom changed how many homes survived. Look to the farms to see why the crossing matters. Neither choice guarantees a rescue.

## One year

### Arrive and plan

Descend through cloud until all five homes, five farms and the crossings are in view. Read the slopes, the old flood marks and the year's rain and dry spells. Take as long as you like. The river glints, but the simulation clock stands still.

Tap either crossing to build the dam. Tap the other to move it. Usually there are two viable sites. Show three only when **every pair** offers a consequential choice. Preview where water might collect, which reach might run short and which homes and fields look exposed. Moving the dam gives up the previous pool.

Tap a home to lift it onto a foundation. Tap again to lower it and recover the foundation. The valley allows one or two raises, at most one per home. Show what remains. Spending the last one leaves another doorway at its original height. Choose homes or dam first and change either freely.

### Start year

One dam is required. Unused foundations earn nothing. **Start year** commits the plan without another confirmation. Spring, summer and autumn follow continuously. The player can look around but makes no more interventions.

The dam holds through spring and summer. Water can spill over the crest or find a route around either end. At the start of autumn the gate opens automatically. Let the player see the gate lift and follow the current through the opening. The same water physics govern filling and release. Never refill a pool by script or stage a breach.

A home is lost for the year when water reaches its effective doorstep for long enough. A raised home can still flood. Damp, healthy crops earn grain according to soil fertility. Drought and prolonged inundation hurt them. Living plants can recover. A dead field stops earning, and **grain already earned stays in the harvest**.

### An illustrative choice

Suppose you have one foundation. The low cottage beside a fast channel has a faint stain below its step. Across the valley a higher cottage has a dark band halfway up its door. You lift the higher cottage and choose the upper crossing to keep water near a terrace.

In spring the hollow fills. The new steps vanish under water while the windows stay lit. The terrace greens up, but by late summer the rows below the dam have curled and died. Autumn water reaches them too late. On replay, leave the foundation in place and try the lower crossing. Can you keep the terrace growing and get water to those rows sooner?

### Take stock and try again

Stay over the valley. Show homes kept out of five and grain harvested. More homes always wins. At equal homes compare **unrounded grain**. Round only for display. Equal scores tie. No other tiebreak applies.

Let the player revisit each loss. Give one factual sentence tied to the place, such as “Water stayed above the cottage step during the spring rain.” Show how the same valley fared left alone when that comparison is available. Only attribute a change to the dam when a matched run isolates that choice.

**Copy result** shares “Watershed, Year N”, homes and grain without giving away the plan. Preserve the first scored run in daily history. Label retries separately and offer unlimited practice on other seeds. A better retry never replaces the first attempt.

Year 1 was December 20, 2026 UTC. Advance once per UTC day. Everyone gets the same version, terrain, weather, settlement, crossings and allowance for that date. Record enough to reproduce the challenge and final choices exactly. Planning time, tap order, camera, device and frame rate must have no effect. Practice follows the same rules.

## What must read on a phone

At 390 px wide, judge the valley from the ordinary playing view. A player should be able to point to a risk before the rain, recognize what happened and name a change worth trying. Use that test for every proposed addition.

- **Before rain**, keep buildings large enough to compare a wall stain with a doorstep. Show lingering water with a weathered band. Use banks, shadows and moving glints to reveal slope and current. Keep old stains, tentative pool outlines and actual reflective water visually distinct. Show every clue that a playing bot can use, without ranking the choices for the player.
- **On selection**, seat the dam against both banks. Raise the whole house with its porch, steps, contact shadow and solid base. Make the change easy to see and reverse.
- **In motion**, distinguish rising danger, a flooded yard and a lost home through water height, windows and the building itself. Show stiff healthy rows, drooping stems, submerged tips and collapsed crops. Pair colour with shape, texture or motion. Keep the autumn opening legible through rain and camera movement.
- **Afterward**, leave dark banks, wet steps and damaged rows visible beneath the result. Keep the long view, quiet weather and changing light. If a clue needs a tutorial over the river or a separate diagram, improve the view.

## Why stop here

One crossing rules out another. One raised floor leaves another exposed. With farms fixed, a second run can test a single idea about water and crops. Adding a third foundation often made every home safe in the study. Adding more tasks makes it harder to tell which decision mattered.

Retire freehand digging and filling, player planting, earth budgets and earth scoring, seasonal building stops, manual sandbags, storm taps and gate timing from normal play. Defer field relocation. Any automatic protection that ships must be visible, deterministic and require no input.

## Provisional tuning

These values start the next experiment. Keep each configuration reproducible.

- Run an independent past shower on a copy of the valley. Use peak depth and the longest spell at doorway height for the stains. Start with one foundation. Add a second when at least two homes have marks reaching **0.30 m**, the ordinary threshold.
- A foundation adds **1.00 m** to that threshold. Keep the existing wetness rule. At or above the threshold, add elapsed simulation time. Below it, subtract time at the same rate down to zero. At **three accumulated seconds** the home is lost.
- Replicate the study's **three automatic sandbags** per year, each adding **0.15 m** to one doorway, at most one per home. The study responded to bright window warnings in a fixed order. Reproduce warning checks on the simulation clock. Show any deployment at the house. Test removal separately.
- Show the year's weather forecast. For crossing warnings, test each dam on a separate copy under the same sample dry and wet spells. Keep these estimates independent of the historic shower and the scored outcome. Neither preview advances the player's river.

### Screen valleys offline

For experiments only, a meaningful advantage means more homes or, with homes equal, **over 5% more grain than the other plan**. Reverse the comparison for a loss. Everything else, including a tie, is close. This tolerance never affects player scores.

Generate up to three legal crossings in stable order, serving different farms and separated by at least 24 cells on the original 256×256 grid. Use the valley's allowance and simulate the fixed farms. Check each pair.

1. At each site, trying different sets of homes with the full allowance must change the number kept.
2. Compare each site's best full-allowance plan by homes then grain. One must have a meaningful advantage.
3. At least two individual farms must change yield by more than 5% of the larger of their two yields. Two zeros never qualify.

Use the first passing pair in A/B, A/C, B/C order. Offer all three only if every pair passes. Skip candidates without a pair. Screen for consequences **without ever selecting for a bot win**. Only the offline screen may inspect outcomes in advance.

## Historical evidence

The headless study at `a365fd04` evaluated **6,968 fixed-field plans across 113 distinct dates**. The first 100 consecutive dates and the earlier 20 screened for a one-foundation puzzle overlap by seven. The clue bot used visible historic marks, duration, relative height and home and farm preview warnings. The simple bot took the first offered crossing and the lowest houses. Both had identical weather, protection budgets, automatic bags and autumn release.

| Consecutive 100, up to two sites | Meaningful wins | Close | Losses |
| --- | ---: | ---: | ---: |
| One raise | 31 | 65 | 4 |
| Two raises | 39 | 57 | 4 |
| Three raises | 23 | 73 | 4 |
| One or two by historic marks | 41 | 56 | 3 |

The variable allowance gained only two wins over a fixed two. That small edge needs replication. The 100 included dates with fewer than two sites.

**Earlier screened 20.** With the same two homes raised, changing the dam meaningfully changed harvest in 11 valleys. With farms removed, switching those sites never changed the home count for any matched set of up to three raises. Against fixed fields, one optional move increased aggregate grain by 4.3%. Allowing multiple higher-plot choices added 6.0% over fixed. These were constrained alternatives to existing farms.

**Later exploratory screen.** The filter was developed after seeing initial results. Searching a third crossing for useful pairs yielded 23 suitable dates in 100, up from 16 with the first pair alone. Only two warranted all three. On the first 20 qualifiers in date order the clue bot had 15 wins, five close and zero losses. This is a different selection from the earlier screened 20.

## What still needs proving

**Simulation.** The production solver has changed. Lock the version, settings, screening rules, bots and date sequence before testing 100 consecutive unseen dates. Report how many qualify in 100. Continue in order if needed to reach 20 qualifiers. Target at least 12 meaningful clue-bot wins in the first 20. Report close results and losses too. Recheck the allowance advantage, the effects of automatic protection and whether each crossing still matters.

**People.** Observe first-time players without coaching. Can they make a consequential move unaided within 30 seconds, explain a loss and spontaneously try a different plan? Ask what would bring them back tomorrow and check whether they return.

**Devices.** Aim for about 20 seconds per season and 60 fps on laptop and phone. Measure both, verify identical replay results and check that a player can see the decisive moment on a real phone. Headless scores establish none of these goals.
