import { DEGREES, type Vec3 } from "./frames";

export const J2000_JD = 2_451_545.0;
const UNIX_EPOCH_JD = 2_440_587.5;
const MS_PER_DAY = 86_400_000;
const DAYS_PER_CENTURY = 36_525;

/**
 * Mean Keplerian elements and their rates per Julian century, relative to the
 * mean ecliptic and equinox of J2000 (NASA/JPL "Approximate Positions of the
 * Planets", Table 1).
 */
export type KeplerianElements = {
  semiMajorAxisAu: number;
  eccentricity: number;
  inclinationDeg: number;
  meanLongitudeDeg: number;
  longitudeOfPerihelionDeg: number;
  longitudeOfAscendingNodeDeg: number;
};

export type OrbitalElements = {
  epochJd: number;
  at: KeplerianElements;
  ratePerCentury: KeplerianElements;
};

/**
 * Julian date for a JavaScript date. JPL's elements use TDB; the ~69 s offset
 * from UTC is far below the accuracy of mean elements.
 */
export function julianDate(date: Date): number {
  return date.getTime() / MS_PER_DAY + UNIX_EPOCH_JD;
}

export function dateFromJulian(jd: number): Date {
  return new Date((jd - UNIX_EPOCH_JD) * MS_PER_DAY);
}

function normalizeDegrees(angle: number): number {
  const wrapped = ((angle + 180) % 360 + 360) % 360 - 180;
  return wrapped;
}

/** Solves Kepler's equation M = E − e sin E, with angles in radians. */
export function eccentricAnomaly(meanAnomaly: number, e: number): number {
  let E = meanAnomaly + e * Math.sin(meanAnomaly);
  for (let i = 0; i < 30; i++) {
    const delta = (meanAnomaly - (E - e * Math.sin(E))) / (1 - e * Math.cos(E));
    E += delta;
    if (Math.abs(delta) < 1e-12) break;
  }
  return E;
}

export function elementsAt(orbit: OrbitalElements, jd: number): KeplerianElements {
  const T = (jd - orbit.epochJd) / DAYS_PER_CENTURY;
  const { at, ratePerCentury: rate } = orbit;
  return {
    semiMajorAxisAu: at.semiMajorAxisAu + rate.semiMajorAxisAu * T,
    eccentricity: at.eccentricity + rate.eccentricity * T,
    inclinationDeg: at.inclinationDeg + rate.inclinationDeg * T,
    meanLongitudeDeg: at.meanLongitudeDeg + rate.meanLongitudeDeg * T,
    longitudeOfPerihelionDeg:
      at.longitudeOfPerihelionDeg + rate.longitudeOfPerihelionDeg * T,
    longitudeOfAscendingNodeDeg:
      at.longitudeOfAscendingNodeDeg + rate.longitudeOfAscendingNodeDeg * T,
  };
}

/** Heliocentric position in AU, J2000 ecliptic frame. */
export function positionFromElements(el: KeplerianElements): Vec3 {
  const a = el.semiMajorAxisAu;
  const e = el.eccentricity;
  const omega = (el.longitudeOfPerihelionDeg - el.longitudeOfAscendingNodeDeg) * DEGREES;
  const node = el.longitudeOfAscendingNodeDeg * DEGREES;
  const inc = el.inclinationDeg * DEGREES;
  const M = normalizeDegrees(el.meanLongitudeDeg - el.longitudeOfPerihelionDeg) * DEGREES;

  const E = eccentricAnomaly(M, e);
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);

  const cw = Math.cos(omega);
  const sw = Math.sin(omega);
  const cn = Math.cos(node);
  const sn = Math.sin(node);
  const ci = Math.cos(inc);
  const si = Math.sin(inc);

  return [
    (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
    (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
    sw * si * xp + cw * si * yp,
  ];
}

export function positionAt(orbit: OrbitalElements, jd: number): Vec3 {
  return positionFromElements(elementsAt(orbit, jd));
}

/** Points around the osculating ellipse at a date, for drawing orbit paths. */
export function orbitPath(orbit: OrbitalElements, jd: number, segments = 256): Vec3[] {
  const el = elementsAt(orbit, jd);
  const points: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const meanAnomalyDeg = (i / segments) * 360;
    points.push(
      positionFromElements({
        ...el,
        meanLongitudeDeg: el.longitudeOfPerihelionDeg + meanAnomalyDeg,
      }),
    );
  }
  return points;
}
