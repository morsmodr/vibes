// Cell coordinates shared by the field mesh and the planting overlay.
// u runs along the contour and v steps across it. The headlands taper
// inside the five-cell circle used to measure water on a field.
export const crops = {
  rye: { name: "Mountain rye", rows: 8, color: "#ddbb68" },
  hay: { name: "Hay meadow", rows: 5, color: "#b7be70" },
  vines: { name: "Vineyard", rows: 5, color: "#97b95e" },
  maize: { name: "Maize", rows: 7, color: "#baca68" },
  chile: { name: "Chiles", rows: 6, color: "#ed9270" },
  alfalfa: { name: "Alfalfa", rows: 4, color: "#77bd80" },
};
export type Crop = keyof typeof crops;
export interface Plot {
  crop: Crop;
  angle: number;
  seed: number;
}

export function layout({ crop, angle, seed }: Plot) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const phase = seed % 37;
  const bend = .22 * Math.sin(phase);
  const rows = crops[crop].rows;
  function point(u: number, v: number) {
    const a = u * (4.51 - 1.38 * v * v + .09 * Math.sin(5 * v + phase)) + .09 * Math.cos(8 * v + phase);
    const b = v * 3.45 + bend * (u * u - .35) + .09 * Math.sin(a + phase);
    return { x: a * cos - b * sin, y: a * sin + b * cos };
  }
  const row = (i: number) => ((i + .5) / rows - .5) * 1.78;
  return { point, rows, row };
}
