import { describe, expect, it } from "vitest";

import {
  DEGREES,
  ECLIPTIC_TO_GALACTIC,
  ECLIPTIC_TO_SCENE,
  EQUATORIAL_TO_GALACTIC,
  GALACTIC_TO_SCENE,
  length,
  multiply,
  sunToGalacticCentre,
  toGalacticLonLat,
  type Mat3,
  type Vec3,
} from "./frames";

function transpose(m: Mat3): Mat3 {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

function determinant(m: Mat3): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

describe("reference frames", () => {
  it("places the Galactic centre at RA 266.40°, Dec −28.94°", () => {
    const equatorial = multiply(transpose(EQUATORIAL_TO_GALACTIC), [1, 0, 0]);
    const ra = (Math.atan2(equatorial[1], equatorial[0]) / DEGREES + 360) % 360;
    const dec = Math.asin(equatorial[2]) / DEGREES;
    expect(ra).toBeCloseTo(266.405, 2);
    expect(dec).toBeCloseTo(-28.936, 2);
  });

  it("matches Astropy for the north ecliptic pole in Galactic coordinates", () => {
    const pole = toGalacticLonLat(multiply(ECLIPTIC_TO_GALACTIC, [0, 0, 1]));
    expect(pole.l).toBeCloseTo(96.384, 2);
    expect(pole.b).toBeCloseTo(29.811, 2);
  });

  it("uses proper rotations, so the scene is never mirrored", () => {
    for (const m of [EQUATORIAL_TO_GALACTIC, GALACTIC_TO_SCENE, ECLIPTIC_TO_SCENE]) {
      expect(determinant(m)).toBeCloseTo(1, 9);
    }
    const v: Vec3 = [0.3, -1.2, 2.5];
    expect(length(multiply(ECLIPTIC_TO_SCENE, v))).toBeCloseTo(length(v), 9);
  });

  it("maps the Galactic centre to scene +x and the north Galactic pole to scene +y", () => {
    expect(multiply(GALACTIC_TO_SCENE, [1, 0, 0])).toEqual([1, 0, 0]);
    expect(multiply(GALACTIC_TO_SCENE, [0, 0, 1])).toEqual([0, 1, 0]);
  });

  it("anchors the Sun about 26,490 light-years from the Galactic centre", () => {
    const { distancePc, distanceLy, heightAboveMidplanePc } = sunToGalacticCentre([-8121.973, 0, 20.8]);
    expect(distancePc).toBeCloseTo(8_122, 0);
    expect(distanceLy).toBeGreaterThan(26_480);
    expect(distanceLy).toBeLessThan(26_500);
    expect(heightAboveMidplanePc).toBe(20.8);
  });
});
