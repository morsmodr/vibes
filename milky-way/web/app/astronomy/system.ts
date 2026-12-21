import { z } from "zod";

const positive = z.number().positive();
const vector = z.tuple([z.number(), z.number(), z.number()]);
const elements = z.object({
  semiMajorAxisAu: z.number(),
  eccentricity: z.number(),
  inclinationDeg: z.number(),
  meanLongitudeDeg: z.number(),
  longitudeOfPerihelionDeg: z.number(),
  longitudeOfAscendingNodeDeg: z.number(),
});
const rings = z.object({
  innerKm: positive,
  outerKm: positive,
  gapKm: z.tuple([positive, positive]),
}).refine(({ innerKm, outerKm, gapKm: [a, b] }) => innerKm < a && a < b && b < outerKm);

const body = z.object({ id: z.string().min(1), name: z.string().min(1) });
const planet = body.extend({
  status: z.enum(["confirmed", "candidate"]),
  orbit: z.object({
    epochJd: positive,
    at: elements.extend({ semiMajorAxisAu: positive, eccentricity: z.number().min(0).lt(1) }),
    ratePerCentury: elements,
  }),
  physical: z.object({
    radiusKm: positive,
    obliquityDeg: z.number().min(0).max(180),
    siderealRotationHours: positive,
    siderealOrbitYears: positive,
  }),
  appearance: z.object({
    geometricAlbedo: positive,
    reflectanceRgb: vector.refine((rgb) => rgb.every((v) => v >= 0) && rgb.some((v) => v > 0)),
    hasRings: z.boolean(),
    rings: rings.optional(),
  }),
});

// Validate the response at the server boundary before passing it to the scene.
export const solarSystemSchema = body.extend({
  host: body.extend({ galactocentricPc: vector, radiusKm: positive }),
  planets: z.array(planet).length(8).refine((all) => new Set(all.map((p) => p.id)).size === 8),
  orbitFrame: z.literal("ecliptic-j2000"),
  validRangeJd: z.tuple([positive, positive]).refine(([start, end]) => start < end),
  sources: z.array(z.object({ name: z.string(), url: z.url({ protocol: /^https$/ }) })).nonempty(),
  fetchedAt: z.iso.datetime({ offset: true }),
  stale: z.boolean(),
});

export type PlanetarySystem = z.infer<typeof solarSystemSchema>;
export type Planet = z.infer<typeof planet>;
export type HostStar = PlanetarySystem["host"];
export type RingSystem = z.infer<typeof rings>;
