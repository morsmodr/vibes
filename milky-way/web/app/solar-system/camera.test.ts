import { Vector3 } from "three";
import { expect, it } from "vitest";
import {
  cameraMove, eclipticNorth, HOME_ELEVATION, homePosition, levelCamera, levelError, lookDrag, rollCamera,
} from "./camera";

const near = (a: Vector3, b: Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-9);

it("opens level: ecliptic north is up and the camera sits above the ecliptic plane", () => {
  const north = eclipticNorth();
  const position = homePosition(160);
  expect(position.length()).toBeCloseTo(160);
  expect(position.dot(north) / 160).toBeCloseTo(Math.sin(HOME_ELEVATION));
  expect(levelError(north.clone(), position, new Vector3(), north)).toBeCloseTo(0);
});

it("rolls about the sight line without moving the view or changing the up length", () => {
  const position = new Vector3(0, 0, 10);
  const target = new Vector3();
  const up = new Vector3(0, 1, 0);
  rollCamera(up, position, target, Math.PI / 6);
  expect(up.length()).toBeCloseTo(1);
  expect(up.dot(new Vector3(0, 0, 1))).toBeCloseTo(0);
  expect(Math.acos(up.y)).toBeCloseTo(Math.PI / 6);
  expect(position.toArray()).toEqual([0, 0, 10]);
  expect(target.toArray()).toEqual([0, 0, 0]);
});

it("banks right for positive roll: up tilts toward screen right", () => {
  // Camera on +z looking at the origin: screen right is +x.
  const up = new Vector3(0, 1, 0);
  rollCamera(up, new Vector3(0, 0, 10), new Vector3(), 0.2);
  expect(up.x).toBeGreaterThan(0);
});

it("levels from any roll, restoring ecliptic north as up and keeping the view", () => {
  const north = eclipticNorth();
  const position = homePosition(160);
  const target = new Vector3();
  const up = north.clone();
  rollCamera(up, position, target, 2.2);
  expect(Math.abs(levelError(up, position, target, north))).toBeGreaterThan(2);
  const before = [position.clone(), target.clone()];
  levelCamera(up, position, target, north);
  near(position, before[0]);
  near(target, before[1]);
  expect(levelError(up, position, target, north)).toBeCloseTo(0);
  // Rolling by the reported error also levels.
  const tilted = north.clone();
  rollCamera(tilted, position, target, -1.1);
  rollCamera(tilted, position, target, levelError(tilted, position, target, north));
  expect(levelError(tilted, position, target, north)).toBeCloseTo(0);
});

it("keeps the current roll when looking straight along ecliptic north", () => {
  const north = new Vector3(0, 1, 0);
  const position = new Vector3(0, 10, 0);
  const up = new Vector3(1, 0, 0);
  levelCamera(up, position, new Vector3(), north);
  expect(up.toArray()).toEqual([1, 0, 0]);
  expect(levelError(up, position, new Vector3(), north)).toBe(0);
});

it("looks left and right about a rolled camera's own up axis", () => {
  const position = new Vector3();
  const target = new Vector3(0, 0, -10);
  const up = new Vector3(1, 0, 0); // Rolled a quarter turn.
  lookDrag(position, target, up, 1000)(100, 0);
  expect(target.x).toBeCloseTo(0);
  expect(Math.hypot(target.y, target.z)).toBeCloseTo(10);
  expect(Math.abs(target.y)).toBeGreaterThan(0.5);
  expect(position.toArray()).toEqual([0, 0, 0]);
});

it("turns left and right from a fixed viewpoint without drifting in pitch", () => {
  const position = new Vector3(5, 2, 10);
  const target = new Vector3(5, 4, 0);
  const distance = position.distanceTo(target);
  const turn = lookDrag(position, target, new Vector3(0, 1, 0), 1000);
  turn(2, 3);
  expect(target.toArray()).toEqual([5, 4, 0]);
  turn(10, 4);
  turn(100, 80);
  expect(target.x).toBeGreaterThan(position.x);
  expect(target.y).toBeCloseTo(4);
  turn(-100, -25);
  expect(target.x).toBeLessThan(position.x);
  expect(target.y).toBeCloseTo(4);
  expect(position.distanceTo(target)).toBeCloseTo(distance);
  expect(position.toArray()).toEqual([5, 2, 10]);
});

it("allows a fresh vertical or diagonal gesture and stops short of the poles", () => {
  const position = new Vector3();
  const target = new Vector3(0, 0, -1);
  const vertical = lookDrag(position, target, new Vector3(0, 1, 0), 1000);
  vertical(6, -100);
  expect(target.x).toBeCloseTo(0);
  expect(target.y).toBeGreaterThan(0);
  lookDrag(position, target, new Vector3(0, 1, 0), 1000)(150, 150);
  expect(target.x).toBeGreaterThan(0);
  expect(target.y).toBeLessThan(0);
  lookDrag(position, target, new Vector3(0, 1, 0), 1000)(0, 5000);
  expect(target.y).toBeCloseTo(-1);
  expect(target.y).toBeGreaterThan(-1);
});

it("finishes a one-shot focus at the moving body's current position", () => {
  const position = new Vector3(0, 0, 50);
  const target = new Vector3();
  const move = cameraMove(position, target, 5, "focus");
  expect(move(new Vector3(2, 1, 0), 0.6)).toBe(true);
  const body = new Vector3(4, 2, 0);
  expect(move(body, 0.6)).toBe(false);
  body.x += 10;
  expect(target.toArray()).toEqual([4, 2, 0]);
  expect(position.toArray()).toEqual([4, 2, 5]);
});

it("follows orbital motion while preserving manual orbit and zoom", () => {
  const position = new Vector3(0, 0, 50);
  const target = new Vector3();
  const move = cameraMove(position, target, 5, "follow");
  expect(move(new Vector3(1, 0, 0), 2)).toBe(true);
  position.set(4, 0, 0);
  expect(move(new Vector3(2, 1, 0), 0.1)).toBe(true);
  expect(target.toArray()).toEqual([2, 1, 0]);
  expect(position.toArray()).toEqual([5, 1, 0]);
});

it.each(["focus", "follow"] as const)("stops %s on pan without applying another frame of orbital motion", (mode) => {
  const position = new Vector3(0, 0, 50);
  const target = new Vector3();
  const move = cameraMove(position, target, 5, mode);
  expect(move(new Vector3(1, 0, 0), mode === "focus" ? 0.3 : 2)).toBe(true);
  position.x += 3;
  target.x += 3;
  const panned = [position.clone(), target.clone()];
  expect(move(new Vector3(12, 0, 0), 0.1)).toBe(false);
  expect([position, target]).toEqual(panned);
});
