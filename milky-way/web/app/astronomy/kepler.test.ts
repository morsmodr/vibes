import { describe, expect, it } from "vitest";

import { hostDisplayRadius, planetDisplayRadius, SCENE_UNITS_PER_AU, toSceneUnits } from "./display";
import { DEGREES, length } from "./frames";
import {
  dateFromJulian,
  eccentricAnomaly,
  J2000_JD,
  julianDate,
  orbitPath,
  positionAt,
  type OrbitalElements,
} from "./kepler";

// Offline propagation fixtures only. The viewer has no static catalogue fallback.
function orbit(a: number, e: number, longitude: number, perihelion: number, rate: number): OrbitalElements {
  const zero = {
    semiMajorAxisAu: 0, eccentricity: 0, inclinationDeg: 0, meanLongitudeDeg: 0,
    longitudeOfPerihelionDeg: 0, longitudeOfAscendingNodeDeg: 0,
  };
  return {
    epochJd: J2000_JD,
    at: { ...zero, semiMajorAxisAu: a, eccentricity: e, meanLongitudeDeg: longitude, longitudeOfPerihelionDeg: perihelion },
    ratePerCentury: { ...zero, meanLongitudeDeg: rate },
  };
}

const earth = orbit(1.00000261, 0.01671123, 100.46457166, 102.93768193, 35999.37244981);
const mars = orbit(1.52371034, 0.0933941, -4.55343205, -23.94362959, 19140.30268499);
const orbits = [earth, mars, orbit(30, 0.2, 30, 10, 218)];

describe("Kepler propagation", () => {
  it("solves Kepler's equation to high precision", () => {
    for (const e of [0, 0.0167, 0.2056, 0.9]) {
      for (const M of [-3, -1, 0.2, 2.5]) {
        const E = eccentricAnomaly(M, e);
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 10);
      }
    }
  });

  it("round-trips Julian dates", () => {
    expect(julianDate(new Date(Date.UTC(2000, 0, 1, 12)))).toBeCloseTo(J2000_JD, 9);
    expect(dateFromJulian(J2000_JD).toISOString()).toBe("2000-01-01T12:00:00.000Z");
  });

  it("matches Astropy for Earth at J2000: 0.98333 AU at ecliptic longitude 100.378°", () => {
    const [x, y, z] = positionAt(earth, J2000_JD);
    expect(length([x, y, z])).toBeCloseTo(0.98333, 3);
    const longitude = (Math.atan2(y, x) / DEGREES + 360) % 360;
    expect(longitude).toBeCloseTo(100.378, 1);
    expect(Math.abs(z)).toBeLessThan(1e-4);
  });

  it("keeps every planet between its perihelion and aphelion", () => {
    const jd = julianDate(new Date(Date.UTC(2026, 11, 20)));
    for (const orbit of orbits) {
      const { semiMajorAxisAu: a, eccentricity: e } = orbit.at;
      const r = length(positionAt(orbit, jd));
      expect(r).toBeGreaterThan(a * (1 - e) * 0.999);
      expect(r).toBeLessThan(a * (1 + e) * 1.001);
    }
  });

  it("returns Mars to the same place after one orbital period", () => {
    const start = julianDate(new Date(Date.UTC(2026, 0, 1)));
    const a = positionAt(mars, start);
    const b = positionAt(mars, start + 686.98);
    expect(length([a[0] - b[0], a[1] - b[1], a[2] - b[2]])).toBeLessThan(0.01);
  });

  it("draws each orbit path through the planet's position on that date", () => {
    const jd = julianDate(new Date(Date.UTC(2026, 11, 20)));
    for (const orbit of orbits) {
      const position = positionAt(orbit, jd);
      const nearest = Math.min(
        ...orbitPath(orbit, jd, 2048).map((q) =>
          length([q[0] - position[0], q[1] - position[1], q[2] - position[2]]),
        ),
      );
      expect(nearest).toBeLessThan(orbit.at.semiMajorAxisAu * 0.01);
    }
  });
});

describe("enlarged display", () => {
  it("scales orbital distances uniformly, independent of body size", () => {
    const jd = julianDate(new Date(Date.UTC(2026, 11, 20)));
    for (const orbit of orbits) {
      const au = positionAt(orbit, jd);
      expect(length(toSceneUnits(au))).toBeCloseTo(length(au) * SCENE_UNITS_PER_AU, 9);
    }
  });

  it("keeps size order and clears the enlarged Sun inside Mercury's orbit", () => {
    const radii = [2439.4, 6371, 69911];
    const display = radii.map(planetDisplayRadius);
    for (let i = 0; i < radii.length; i++) {
      for (let j = 0; j < radii.length; j++) {
        if (radii[i] > radii[j]) expect(display[i]).toBeGreaterThan(display[j]);
      }
    }
    const perihelion = 0.307 * SCENE_UNITS_PER_AU;
    const mercuryRadius = planetDisplayRadius(radii[0]);
    expect(hostDisplayRadius() + mercuryRadius).toBeLessThan(perihelion);
  });
});
