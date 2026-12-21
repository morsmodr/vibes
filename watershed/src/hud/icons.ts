// In the same 24-unit grid, a shovel, a raised bank, a seedling and a roof.
export const savedHome = "M2 11 12 3l10 8M5 9v12h14V9M8.5 14l2.5 2.5 5-5";
export const sandbags = "M5 11Q3 11 4 8L5 6Q6 4 9 4H15Q18 4 19 6L20 8Q21 11 19 11ZM3 20Q1 20 2 17L3 15Q4 13 7 13H9Q12 13 12 16V20ZM12 20V16Q12 13 15 13H17Q20 13 21 15L22 17Q23 20 21 20Z";
export const sprout = "M4 21q8-3 16 0M12 19v-4C12 7 5 8 2 8q0 8 10 7ZM12 13C12 5 16 3 22 3q0 10-10 10Z";
export const sun = "M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M16.5 12a4.5 4.5 0 1 0-9 0 4.5 4.5 0 1 0 9 0";
const paths = {
  sandbags,
  saved: savedHome,
  down: "M6 9l6 6 6-6",
  close: "M6 6l12 12M18 6 6 18",
  plus: "M5 12h14M12 5v14",
  move: "M3 12h18M8 7l-5 5 5 5m8-10 5 5-5 5",
  dam: "M3 5h18M5 5 2 15h5L8 5m8 0 1 10h5L19 5M8 9h8M10.4 12.5V15m3.2-2.5V15M2 20q2.5-3 5 0t5 0 5 0 5 0",
  cottage: "M1 11 12 2l11 9h-3v10h-6v-7h-4v7H4V11Z",
  lift: "M12 20V4m-7 7 7-7 7 7",
  warning: "M12 5v9m0 5v.2",
  withered: "M6 6l12 12M6 18 18 6",
  play: "M5 4.7Q5 2.4 7 3.6L20 11Q21.5 12 20 13L7 20.4Q5 21.6 5 19.3Z",
  check: "M4 12l5 5L20 6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  shuffle: "M3 6h2c6 0 8 12 14 12h2m-4-4 4 4-4 4M3 18h2q2 0 5-4m4-5q2-3 5-3h2m-4-4 4 4-4 4",
  dig: "M15 4l2-2 5 5-2 2q-2 2-4 0l-1-1q-2-2 0-4ZM15.5 8.5l-7 7M7 11l6 6-3 3q-2 2-8 2 0-6 2-8Z",
  fill: "M2 20h20M3 17l5-5q4-4 8 0l5 5M12 8V2m-3 3 3-3 3 3",
  plant: sprout,
  sun,
  waves: "M2 9q2.5-3 5 0t5 0 5 0 5 0M2 16q2.5-3 5 0t5 0 5 0 5 0",
  lowWater: "M2 11 12 3l10 8M5 9v7h5v-4h4v4h5V9M2 20q2-2 5 0t5 0 5 0 5 0",
  flood: "M2 11 12 3l10 8M5 9v5m14-5v5M2 16q2-2 5 0t5 0 5 0 5 0M2 20q2-2 5 0t5 0 5 0 5 0",
  home: "M2 11 12 3l10 8M5 9v12h5v-7h4v7h5V9",
};

export function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
