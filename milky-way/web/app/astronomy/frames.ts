/**
 * Reference frames shared by the atlas.
 *
 * Positions inside a planetary system are kept relative to the host star in
 * astronomical units. The host itself is anchored in a Galactocentric frame in
 * parsecs. The renderer never mixes the two scales in a single coordinate.
 */

export type Vec3 = readonly [number, number, number];
export type Mat3 = readonly [Vec3, Vec3, Vec3];

export const LIGHT_YEARS_PER_PARSEC = 3.261563777;
export const AU_PER_PARSEC = 206_264.806;
export const DEGREES = Math.PI / 180;

/** Obliquity of the ecliptic at J2000 (IAU 1976), as used by NASA/JPL. */
export const OBLIQUITY_J2000_DEG = 23.43928;

/** ICRS (J2000 equatorial) to Galactic rotation, rows are Galactic x, y, z. */
export const EQUATORIAL_TO_GALACTIC: Mat3 = [
  [-0.0548755604162154, -0.873437090234885, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.867666148981161, -0.1980763734312015, 0.4559837761750669],
];

export function multiply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

export function compose(a: Mat3, b: Mat3): Mat3 {
  const column = (i: number): Vec3 => multiply(a, [b[0][i], b[1][i], b[2][i]]);
  const c0 = column(0);
  const c1 = column(1);
  const c2 = column(2);
  return [
    [c0[0], c1[0], c2[0]],
    [c0[1], c1[1], c2[1]],
    [c0[2], c1[2], c2[2]],
  ];
}

export function length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

const cosE = Math.cos(OBLIQUITY_J2000_DEG * DEGREES);
const sinE = Math.sin(OBLIQUITY_J2000_DEG * DEGREES);

/** J2000 ecliptic to J2000 equatorial: rotate about x by the obliquity. */
export const ECLIPTIC_TO_EQUATORIAL: Mat3 = [
  [1, 0, 0],
  [0, cosE, -sinE],
  [0, sinE, cosE],
];

export const ECLIPTIC_TO_GALACTIC = compose(
  EQUATORIAL_TO_GALACTIC,
  ECLIPTIC_TO_EQUATORIAL,
);

/**
 * Galactic (x toward the centre, y along rotation, z to the north Galactic
 * pole) to the renderer's y-up axes. Right-handed, so no mirroring.
 */
export const GALACTIC_TO_SCENE: Mat3 = [
  [1, 0, 0],
  [0, 0, 1],
  [0, -1, 0],
];

export const ECLIPTIC_TO_SCENE = compose(GALACTIC_TO_SCENE, ECLIPTIC_TO_GALACTIC);

/** Galactic longitude and latitude in degrees for a Galactic-frame vector. */
export function toGalacticLonLat(v: Vec3): { l: number; b: number } {
  const r = length(v);
  const l = (Math.atan2(v[1], v[0]) / DEGREES + 360) % 360;
  const b = Math.asin(v[2] / r) / DEGREES;
  return { l, b };
}

/** Use the host position from the catalogue, not a second copy of the solar anchor. */
export function sunToGalacticCentre(positionPc: Vec3) {
  const distancePc = length(positionPc);
  return {
    distancePc,
    distanceLy: distancePc * LIGHT_YEARS_PER_PARSEC,
    heightAboveMidplanePc: positionPc[2],
  };
}
