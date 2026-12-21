// Historical HUD studies only. These messages are not live worker inputs.
import type { Action } from "../contract.ts";
import type { Proposal } from "../planting.ts";
export type ToWorker =
  | { type: "quote"; id: number; strokes: Action[] }
  | { type: "action"; action: Action };
export type FromWorker = { type: "quoted"; id: number; cost: number | string; left: number; field?: Proposal };
