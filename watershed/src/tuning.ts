// Every number the year is tuned by, in one place, so retuning after a terrain change is cheap.
// DESIGN.md ("Stream 1: rules") says what was measured to choose each one.

/** Water steps in one season. The weather's 100 run seconds of a season play in this many steps. */
export const SEASON_STEPS = 24000;

/** The rules (fields, homes, weather) update every this many steps, whatever batch size the caller uses. */
export const RULE_STEPS = 4;
