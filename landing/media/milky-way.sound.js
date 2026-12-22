// The planets, heard. The four inner ones each sound a note once an orbit, at their true pace against each other,
// with Mercury's 88 days in six seconds. The four outer ones are too slow for that, and hold a low chord that swells
// and sinks. It sits on Watershed's root, D, without the note that made it warm.

const YEAR = 24.9; // seconds: six for Mercury
const INNER = [ // orbit in years, pitch, how far to the side it swings
  [0.2408, 880, 0.25], [0.6152, 659.26, 0.45], [1, 587.33, 0.65], [1.8808, 440, 0.85],
];
const OUTER = [ // pitch, seconds for one swell, loudness, side, how far apart its pair is: Jupiter, Saturn, Uranus, Neptune
  [220, 17, 0.013, 0.4, 0.23], [146.83, 23, 0.022, -0.35, 0.17], [110, 31, 0.026, 0.2, 0.11], [73.42, 41, 0.034, 0, 0.07],
];

export default async function orbits({ context, noise, loop, space, note }) {
  const output = new GainNode(context, { gain: 1 });
  const far = await space(6.5, 0.6);
  const near = new GainNode(context, { gain: 0.5 });
  near.connect(output);
  far.connect(new GainNode(context, { gain: 1.1 })).connect(output);

  for (const [pitch, swell, loud, pan, apart] of OUTER) {
    const level = new GainNode(context, { gain: loud * 0.6 }), slow = new OscillatorNode(context, { frequency: 1 / swell });
    slow.connect(new GainNode(context, { gain: loud * 0.4 })).connect(level.gain);
    slow.start();
    // Two of each, a hair apart, so the pair slowly drifts in and out of step. One is quieter, so they never cancel, and
    // no two planets drift together. And an octave above, for speakers that cannot reach the bottom.
    for (const [frequency, part] of [[pitch, 1], [pitch + apart, 0.4], [pitch * 2 + apart / 3, 0.2]]) {
      const tone = new OscillatorNode(context, { frequency });
      tone.connect(new GainNode(context, { gain: part })).connect(level);
      tone.start();
    }
    level.connect(new StereoPannerNode(context, { pan })).connect(output);
  }
  // The faintest hush, high up, so the quiet has a size.
  const hush = new GainNode(context, { gain: 0.006 });
  loop(await noise(8.3)).connect(new BiquadFilterNode(context, { type: "highpass", frequency: 5000 })).connect(hush).connect(far);

  let timers = [];
  return {
    output,
    start() {
      timers = INNER.map(([orbit, pitch, side], i) => {
        const both = new GainNode(context);
        both.connect(near); both.connect(far);
        let left = i % 2 ? 1 : -1; // each comes round on the other side
        const pass = () => {
          left = -left;
          note({ to: both, pitch, loud: 0.034 - i * 0.003, rise: 0.09, fall: 4.5, pan: left * side, parts: [[1, 1], [2.003, 0.16], [3.01, 0.05]] });
          timers[i] = setTimeout(pass, orbit * YEAR * 1000);
        };
        return setTimeout(pass, 900 + i * 1700);
      });
    },
    stop() { timers.forEach(clearTimeout); },
  };
}
