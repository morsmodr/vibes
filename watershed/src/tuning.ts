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
/** How far Fill can raise ground above where it started the year, so held strokes make banks, not spires. */
export const BANK_HEIGHT = 4;
export const EARTH_LIMIT = 3000;

/** Homes (src/houses.ts). Distances in cells at 256², heights and depths in world units. */
export const HOME = {
  margin: 12, // from the map's edge
  spacing: 24, // between homes
  minDistance: 4, // from the nearest visible water when the year starts
  maxDistance: 18,
  minHeight: 0.3, // above that water's surface: close enough for a flood to reach
  maxHeight: 3,
  maxRelief: 1.5, // ground height range within 2 cells: level enough to build on
  dryDepth: 0.05, // deepest water allowed within 2 cells
  floodDepth: 0.3, // mean depth on the home's 3×3 cells that counts as standing water
  floodSeconds: 3, // run seconds of standing water that lose the home
  riversideDistance: 7, // naming: within this of water is "riverside"
  hillsideHeight: 1.8, // naming: otherwise this high above water is "hillside", lower is "lowland"
};

/** Fields keep this far from a home's centre, so levelling one never moves a home's ground. */
export const FIELD_HOME_DISTANCE = 12;

/** Fields (src/farms.ts). Rates are per run second; distances in cells at 256². */
export const FIELD = {
  WET_RADIUS: 10, // water within this distance keeps the soil damp
  WET_DEPTH: 0.3, // about where water becomes visible
  FLOOD_DEPTH: 0.6, // mean depth over the field that drowns it
  GROW: 0.08, // health per second while damp
  WITHER: 0.025, // per second while dry, times the weather's dryness
  DROWN: 0.08, // per second while flooded: a short storm is survivable, a long one is not
};

/**
 * Sandbags: the one thing a player can do while a season plays. Each raises one home's doorstep,
 * so it holds back this much more water for the rest of the year. Tuned with bots across 10
 * valleys (50 homes): nobody acting keeps 27, sandbags alone 36, uphill levees 37, both 40.
 */
export const SANDBAGS = { count: 3, height: 0.15 };
