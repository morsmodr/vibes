// Where the rules (stream 1) and the interface (stream 3) meet. Types only, no code.
// Stream 3 owns this file. To change it, ask in the stream 3 issue.

import type { GameState, World } from "./game.ts";
import type { Result } from "./daily.ts";
import type { Rect } from "./terrain.ts";

/** Something the player lost, with the sentence the result shows for it. */
export interface Loss {
  atSec: number; // run seconds, not counting planning stops
  kind: "field" | "home";
  x: number; // cell
  y: number;
  reason: string; // one sentence, for example "The riverside field drowned in the first spring rain."
}

/** Shape and plant in planning. Sandbag a home while the season plays. */
export type Action =
  | { type: "dig" | "fill"; x: number; y: number; radius: number; amount: number }
  | { type: "plant"; x: number; y: number }
  | { type: "sandbag"; home: number }
  | { type: "start" }; // play the season being planned

/** The year as the interface reads it. The rules grow GameState into this. */
export interface YearState extends GameState {
  /** planning: the water is still and the player edits. playing: a season runs. over: the year has ended. */
  mode: "planning" | "playing" | "over";
  season: 0 | 1 | 2; // the season being planned or played
  earth: { limit: number; used: number }; // world volume the player may move this year (issue 12)
  sandbags: number; // left for the whole year
  homes: { id: number; x: number; y: number; sandbag?: number; loss: { atSec: number; reason: string } | null }[]; // issue 13
  losses: Loss[]; // in the order they happened
  result: Result | null; // set once mode is "over"
}

/** A year in progress: the world of game.ts, with game grown into YearState. */
export interface Year extends World {
  game: YearState;
}

/** What an action did: the terrain cells it changed (null if none), or why it was refused. */
export type Outcome = { rect: Rect | null } | { problem: string };

// Stream 1 exports these from src/year.ts, and stream 3 calls them:
//   createYear(seed: number): Year                  256×256 CPU world, warmed up, mode "planning", season 0
//   act(year: Year, action: Action): Outcome        applies one action, or refuses it with a reason
//   advanceYear(year: Year, count: number): void    steps only while mode is "playing"; at the season's end
//                                                   sets mode to "planning" for the next season, or to "over"
