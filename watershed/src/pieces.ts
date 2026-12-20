// Pieces: the prebuilt structures a player places in fixed slots around each home, instead of
// digging and filling freehand. This file is the shared description the rules, the interface
// and the view all read. See "Watershed: building with pieces instead of freehand earth".
//
// A piece is a fixed change to the ground, so the water simulation, the record and the replay
// work as they do for any other edit.

import type { Home } from "./houses.ts";

export type PieceKind = "wall" | "ditch" | "pond";

/** Where round its home a slot sits, which says which pieces it takes. */
export type SlotSide = "uphill" | "riverside" | "downhill";

/** How a home floods when the valley is left alone: what the player should answer. */
export type FloodsBy = "runoff" | "river" | "hollow";

/** Pieces in the hand at the start of each year. */
export const HAND: Readonly<Record<PieceKind, number>> = { wall: 2, ditch: 2, pond: 1 };

export interface Slot {
  id: number; // unique in the valley; home id × 10 + side index
  home: number; // the home's id
  side: SlotSide;
  x: number; // cell where the piece is anchored
  y: number;
  angle: number; // radians in cell space (x right, y down): the direction from the home out through the slot
  takes: PieceKind[];
}

/**
 * What a piece does to the ground, for the rules to apply and the view to draw: a path of cells
 * along its middle, how wide it is, and how far it raises (+) or lowers (−) the ground there.
 */
export interface Footprint {
  piece: PieceKind;
  path: { x: number; y: number }[]; // cell coordinates; a wall's two ends, a ditch's course, a pond's centre
  width: number; // cells across
  height: number; // ground units: + raises (wall), − lowers (ditch, pond)
}

export interface Placed {
  slot: number;
  piece: PieceKind;
}

/** The pieces part of the year's state, as game.pieces. */
export interface PiecesState {
  slots: Slot[];
  placed: Placed[];
  hand: Record<PieceKind, number>; // pieces still to place
  floodsBy: Record<number, FloodsBy>; // by home id, only for homes that flood when left alone
}

/** The new actions, allowed while planning. Clearing returns the piece to the hand. */
export type PieceAction = { type: "build"; slot: number; piece: PieceKind } | { type: "clear"; slot: number };

const SIDES: SlotSide[] = ["uphill", "riverside", "downhill"];
const TAKES: Record<SlotSide, PieceKind[]> = { uphill: ["wall", "pond"], riverside: ["wall"], downhill: ["ditch"] };
const OUT: Record<SlotSide, number> = { uphill: 8, riverside: 6, downhill: 4 }; // cells from the home to the slot
const WALL = { length: 12, width: 3, height: 2 };
const DITCH = { length: 30, width: 3, depth: 1 };
const POND = { radius: 5, depth: 2, out: 4 }; // a pond sits this many cells beyond the uphill slot
const REACH = 40;

/** Angle up the mean slope of the ground within r cells. */
function upslope(n: number, terrain: Float32Array, x: number, y: number, r: number): number {
  const at = (xx: number, yy: number) => terrain[Math.min(n - 1, Math.max(0, yy)) * n + Math.min(n - 1, Math.max(0, xx))];
  return Math.atan2(at(x, y + r) - at(x, y - r), at(x + r, y) - at(x - r, y));
}

/** Angle from (x, y) toward the nearest water cell within REACH, or null if none. */
function towardWater(n: number, depth: Float32Array, x: number, y: number): number | null {
  let best = Infinity, angle: number | null = null;
  for (let yy = Math.max(0, y - REACH); yy <= Math.min(n - 1, y + REACH); yy++)
    for (let xx = Math.max(0, x - REACH); xx <= Math.min(n - 1, x + REACH); xx++) {
      if (depth[yy * n + xx] < 0.3) continue;
      const d = Math.hypot(xx - x, yy - y);
      if (d < best) { best = d; angle = Math.atan2(yy - y, xx - x); }
    }
  return angle;
}

/**
 * The slots round each home, from the ground as the year begins: uphill across the slope runoff
 * comes down, riverside toward the nearest water, downhill where a ditch can lead water away. A
 * slot is left out if it falls off the map; the rules also refuse a piece whose footprint is
 * illegal when it is built.
 */
export function slotsFor(n: number, terrain: Float32Array, depth: Float32Array, homes: Home[]): Slot[] {
  const slots: Slot[] = [];
  for (const h of homes) {
    const up = upslope(n, terrain, h.x, h.y, 12);
    const water = towardWater(n, depth, h.x, h.y);
    const angles: Record<SlotSide, number | null> = { uphill: up, riverside: water, downhill: up + Math.PI };
    SIDES.forEach((side, k) => {
      const a = angles[side];
      if (a === null) return;
      const x = Math.round(h.x + Math.cos(a) * OUT[side]), y = Math.round(h.y + Math.sin(a) * OUT[side]);
      if (x < 2 || y < 2 || x > n - 3 || y > n - 3) return;
      slots.push({ id: h.id * 10 + k, home: h.id, side, x, y, angle: a, takes: TAKES[side] });
    });
  }
  return slots;
}

/** Where a piece in a slot changes the ground. A ditch follows the steepest way down to water. */
export function footprint(n: number, terrain: Float32Array, depth: Float32Array, slot: Slot, piece: PieceKind): Footprint {
  if (piece === "wall") {
    const across = slot.angle + Math.PI / 2, half = WALL.length / 2;
    return {
      piece,
      path: [
        { x: slot.x + Math.cos(across) * half, y: slot.y + Math.sin(across) * half },
        { x: slot.x - Math.cos(across) * half, y: slot.y - Math.sin(across) * half },
      ],
      width: WALL.width,
      height: WALL.height,
    };
  }
  if (piece === "pond") {
    return { piece, path: [{ x: slot.x + Math.cos(slot.angle) * POND.out, y: slot.y + Math.sin(slot.angle) * POND.out }], width: POND.radius * 2, height: -POND.depth };
  }
  const path = [{ x: slot.x, y: slot.y }];
  let x = slot.x, y = slot.y;
  for (let k = 0; k < DITCH.length; k++) {
    let bx = x, by = y;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx > 0 && yy > 0 && xx < n - 1 && yy < n - 1 && terrain[yy * n + xx] < terrain[by * n + bx]) { bx = xx; by = yy; }
    }
    if (bx === x && by === y) { bx = x + Math.round(Math.cos(slot.angle)); by = y + Math.round(Math.sin(slot.angle)); } // a hollow: keep going out
    x = bx; y = by;
    path.push({ x, y });
    if (depth[y * n + x] >= 0.3) break; // reached the water
  }
  return { piece, path, width: DITCH.width, height: -DITCH.depth };
}

