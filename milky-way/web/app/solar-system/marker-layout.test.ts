import { describe, expect, it } from "vitest";

import { placeMarker, type MarkerBox } from "./marker-layout";

describe("compact scene markers", () => {
  it("keeps the selected label, flips a neighbour and hides a crowded one", () => {
    const placed: MarkerBox[] = [];
    expect(placeMarker(placed, 160, 200, 60, 320, true)).toBe("right");
    expect(placeMarker(placed, 125, 202, 70, 320, true)).toBe("left");
    expect(placeMarker(placed, 161, 210, 65, 320, true)).toBeNull();
    expect(placed).toHaveLength(2);
    expect(placeMarker(placed, 161, 243, 65, 320, true)).toBe("right");
  });

  it("keeps the ring anchored at the edge without clipping the label", () => {
    const placed: MarkerBox[] = [];
    expect(placeMarker(placed, 310, 120, 68, 320, true)).toBe("left");
    expect(placed[0]).toEqual({ left: 249, right: 317, y: 120 });
    expect(placeMarker(placed, -5, 200, 48, 320, true)).toBeNull();
    expect(placeMarker(placed, 310, 200, 160, 320, false)).toBeNull();
  });
});
