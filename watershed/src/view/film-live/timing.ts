// Both views keep rendering during each dissolve. The incoming descent
// starts before zero so the loop boundary falls inside one unbroken shot.
export const start = (basin: boolean) => basin ? 17 : -1;
export const end = (basin: boolean) => basin ? 36 : 18;
export const smooth = (u: number) => (u = Math.min(1, Math.max(0, u)), u * u * (3 - 2 * u));
export function basinOpacity(t: number) {
  const width = .58;
  return smooth((t-17.16)/width) * (1-smooth((t-35.16)/width));
}

// Film seconds, forecast seconds, and forecast speed. Hermite segments
// share the same speed at a join, including when the storm accelerates.
type Cue = [number, number, number];
const alpine: Cue[] = [
  [-1, 11, 2], [5.5, 26, 1.9], [7.3, 29.5, 2.4], [7.8, 31, 4],
  [9.1, 37.75, 5], [11.5, 51, 4.7], [14, 60, 2.4], [18, 67, 1.4],
];
const canyon: Cue[] = [
  [17, 43, 1.8], [23.5, 56.25, 2], [26, 62, 2.8],
  [28.5, 70, 3.6], [30, 75, 3.1], [33, 83, 2], [36, 87, 1],
];
export function forecastTime(basin: boolean, t: number) {
  const cues = basin ? canyon : alpine;
  for (let i = 1; i < cues.length; i++) {
    const [a, x, m] = cues[i-1], [b, y, n] = cues[i];
    if (t > b) continue;
    const u = Math.max(0, (t-a)/(b-a)), v = 1-u;
    return x + (y-x)*smooth(u) + (b-a)*u*v*(v*m-u*n);
  }
  return cues[cues.length-1][1];
}
