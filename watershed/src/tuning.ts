// Every number the year is tuned by, in one place, so retuning after a terrain change is cheap.
// DESIGN.md ("Stream 1: rules") says what was measured to choose each one.

/**
 * Water steps in one season: 20 s at the worker's 240 steps per second. The weather's 100 run
 * seconds of a season play in this many steps, and its rain and evaporation rates are unchanged,
 * which keeps storms flooding about as much ground as they did in the five-minute run.
 */
export const SEASON_STEPS = 4800;

/** The rules (fields, homes, weather) update every this many steps, whatever batch size the caller uses. */
export const RULE_STEPS = 4;

/** Earth the player may move in a year: the sum of height changes over cells at 256². */
export const EARTH_LIMIT = 3000;
