/**
 * Mutable simulation state shared by the scene and the controls. Kept outside
 * React state so the frame loop advances time without re-rendering.
 */
export type SimulationClock = {
  jd: number;
  daysPerSecond: number;
  paused: boolean;
  rangeJd: readonly [number, number];
};

export const SPEEDS = [
  { label: "1 day/s", daysPerSecond: 1 },
  { label: "1 week/s", daysPerSecond: 7 },
  { label: "1 month/s", daysPerSecond: 30.44 },
  { label: "1 year/s", daysPerSecond: 365.25 },
] as const;

/** Largest frame step, so a backgrounded tab doesn't jump months on return. */
const MAX_STEP_SECONDS = 0.1;

export function advance(clock: SimulationClock, deltaSeconds: number): void {
  if (clock.paused) return;
  const next = clock.jd + Math.min(deltaSeconds, MAX_STEP_SECONDS) * clock.daysPerSecond;
  const [start, end] = clock.rangeJd;
  if (next >= end) {
    clock.jd = end;
    clock.paused = true;
    return;
  }
  clock.jd = Math.max(start, next);
}

export function clampJd(clock: SimulationClock, jd: number): number {
  return Math.min(Math.max(jd, clock.rangeJd[0]), clock.rangeJd[1]);
}

export type CameraView = {
  selectedId: string;
  /** Focus and home are one-shot actions. Only follow tracks orbital motion. */
  mode: "free" | "focus" | "follow" | "home";
};

/** Roll and level commands from the page. Mutable so holding a key never re-renders. */
export type CameraInput = {
  /** -1 rolls left, 1 rolls right, 0 is idle. */
  roll: -1 | 0 | 1;
  /** Increment to ask for one animated level toward `north`. */
  level: number;
  /** Which pole a level turns to the top of the screen. */
  north: "ecliptic" | "galactic";
};
