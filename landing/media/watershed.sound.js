// A bright morning in a valley: a brook, a light breeze in the leaves, birds talking to each other, and somewhere up the
// meadow a few cows with bells on. Gentle, never gloomy, and no music but theirs.
// It follows the film: the brook runs high when the valley floods and thins out in the desert, where the birds change.

// Seconds into the film, then how much water, wind and storm there is, 0 to 1. Read off the film's own cuts.
const FILM = [
  [0, 0.3, 0.5, 0], [4.5, 0.4, 0.3, 0], [8, 0.45, 0.4, 0.2], [10.5, 0.85, 0.7, 1], [13, 0.75, 0.5, 0.4], [15, 0.5, 0.35, 0],
  [18, 0.25, 0.4, 0], [18.5, 0.06, 0.6, 0], [22.5, 0.2, 0.35, 0], [26.5, 0.25, 0.3, 0], [28, 0.8, 0.35, 0], [31.5, 0.7, 0.4, 0], [33.5, 0.3, 0.6, 0], [36, 0.3, 0.5, 0],
];
const DESERT = [18.2, 33.7]; // when the film is in the red canyon

function weather(time) {
  const next = Math.max(1, FILM.findIndex(([at]) => at > time)), a = FILM[next - 1], b = FILM[next];
  const part = Math.min(1, (time - a[0]) / (b[0] - a[0]));
  return a.slice(1).map((from, i) => from + (b[i + 1] - from) * part);
}

export default async function valley({ context, noise, buffer, loop, space, note }, panel) {
  const film = panel.querySelector("video");
  const output = new GainNode(context, { gain: 0.72 });
  const through = (source, ...nodes) => nodes.reduce((from, to) => from.connect(to), source);
  const filter = (type, frequency, Q = 0.5) => new BiquadFilterNode(context, { type, frequency, Q });
  const level = (gain = 0) => new GainNode(context, { gain });
  const between = (low, high) => low + (high - low) * Math.random();
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  // The open air of the valley: a short, clear answer from the far side.
  const echo = new DelayNode(context, { delayTime: 0.09 });
  through(echo, await space(2.2, 0.55), filter("lowpass", 6000), output);

  // A brook is mostly small bubbles, each ringing for a few hundredths of a second. They come in clusters, as water
  // skips over one stone and then another.
  const bubbles = await buffer(17.3, function* (out, rate) {
    for (let at = 0; at < out.length; at += between(0.08, 0.4) * rate) {
      const heart = between(650, 2000), many = 4 + Math.floor(Math.random() * 14), spread = between(0.1, 0.5) * rate;
      for (let n = 0; n < many; n++) {
        const pitch = heart * 2 ** between(-0.6, 0.8), fall = 11 / pitch * between(0.6, 1.8), loud = 0.2 * Math.random() ** 2.2;
        const start = Math.floor(at + Math.random() * spread), length = Math.floor(fall * 6 * rate), swell = fall * 0.2 * rate;
        const fade = Math.exp(-1 / (rate * fall)), step = (2 * Math.PI * pitch) / rate, rise = between(0, 4);
        for (let i = 0, phase = 0, still = loud; i < length; i++, still *= fade) {
          phase += step * (1 + (rise * i) / rate);
          out[(start + i) % out.length] += still * Math.min(1, i / swell) * Math.sin(phase); // past the end, it goes on at the start: no seam
        }
      }
      yield;
    }
  });
  const [long, short] = [await noise(19.1), await noise(13.7)]; // lengths that never line up, so the loops are not heard

  const brook = level(), rush = level();
  through(loop(bubbles), filter("lowpass", 5000), brook, output);
  brook.connect(level(0.25)).connect(echo);
  through(loop(long), filter("highpass", 260), filter("lowpass", 1500), rush, output);

  // A breeze in two trees, each with its own gusts. High and leafy: wind lower than this moans.
  const leaves = [[1300, -0.55], [2100, 0.5]].map(([pitch, pan]) => {
    const tone = filter("bandpass", pitch, 0.6), gust = level();
    through(loop(pan < 0 ? long : short), tone, gust, new StereoPannerNode(context, { pan }), output);
    return { pitch, tone, gust };
  });

  let now = weather(0), timers = {};
  const again = (name, seconds, act) => { timers[name] = setTimeout(act, seconds * 1000); };
  const ease = (param, value, seconds) => param.setTargetAtTime(value, context.currentTime, seconds);

  function follow() {
    now = weather(film?.currentTime ?? 0);
    ease(brook.gain, 0.18 + 0.3 * now[0], 1.2);
    ease(rush.gain, 0.05 + 0.17 * now[0] ** 2, 1.2);
    again("follow", 0.3, follow);
  }
  function blow(i) {
    const { pitch, tone, gust } = leaves[i], strength = now[1] * Math.random() ** 1.4, arrive = between(0.6, 1.3);
    ease(gust.gain, 0.2 * strength, arrive);
    ease(tone.frequency, pitch * (0.9 + 0.5 * strength), arrive);
    again(`lull${i}`, arrive * 2.2, () => ease(gust.gain, 0.02 * now[1], between(1.2, 2.4)));
    again(`wind${i}`, arrive * 2.2 + between(2, 7), () => blow(i));
  }

  // One whistle, sliding from one pitch to another, heard straight and back from the valley.
  function whistle(at, long, from, to, loud, pan) {
    const tone = new OscillatorNode(context, { frequency: from }), breath = level(), side = new StereoPannerNode(context, { pan });
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + long);
    breath.gain.setValueAtTime(0, at);
    breath.gain.linearRampToValueAtTime(loud, at + long * 0.25);
    breath.gain.linearRampToValueAtTime(0, at + long);
    through(tone, breath, side, output);
    side.connect(level(0.5)).connect(echo);
    tone.start(at); tone.stop(at + long);
  }
  // Each takes when to start, how loud and which side. Their notes keep near D major, so Milky Way's chord
  // can come in under them.
  const birds = {
    cuckoo(at, loud, pan) { // a falling major third, two or three times over
      for (let n = 0, calls = 2 + Math.floor(Math.random() * 2); n < calls; n++, at += 1.25) {
        whistle(at, 0.16, 740, 735, loud, pan);
        whistle(at + 0.3, 0.3, 590, 583, loud * 0.9, pan);
      }
    },
    tit(at, loud, pan) { // "teacher, teacher, teacher"
      for (let n = 0, calls = 3 + Math.floor(Math.random() * 3); n < calls; n++, at += 0.3) {
        whistle(at, 0.09, 4500, 4400, loud * 0.7, pan);
        whistle(at + 0.13, 0.13, 3560, 3500, loud * 0.8, pan);
      }
    },
    goldfinch(at, loud, pan) { // a quick, tinkling run up and down
      const scale = [2349, 2637, 2960, 3520, 3951, 4699];
      for (let n = 0, notes = 9 + Math.floor(Math.random() * 9); n < notes; n++) {
        const pitch = pick(scale), long = between(0.045, 0.09);
        whistle(at, long, pitch * between(0.92, 1), pitch * between(1, 1.1), loud * between(0.35, 0.7), pan);
        at += long + between(0.01, 0.05);
      }
    },
    thrush(at, loud, pan) { // one clear note, then a few that skip off it, from one natural harmonic series
      whistle(at, 0.4, 2349, 2349, loud * 0.8, pan);
      for (const up of [11, 13, 12, 14, 12].slice(0, 3 + Math.floor(Math.random() * 3))) whistle(at += 0.13 + 0.3 * (up === 11), 0.1, 293.66 * up, 293.66 * (up - 0.3), loud * 0.5, pan);
    },
    wren(at, loud, pan) { // the canyon's: whistles tumbling down the rock
      for (let n = 0, count = 9 + Math.floor(Math.random() * 4); n < count; n++) {
        const pitch = 4400 * 0.53 ** (n / count), long = 0.075 + 0.008 * n;
        whistle(at, long, pitch * 1.18, pitch * 0.94, loud * 0.8, pan);
        at += long + 0.03 + 0.007 * n;
      }
    },
  };
  const desert = () => { const time = film?.currentTime ?? 0; return time > DESERT[0] && time < DESERT[1]; };
  function sing(who) {
    const name = pick(desert() ? ["wren", "goldfinch"] : ["tit", "goldfinch", "goldfinch", "thrush", "tit", "cuckoo"]);
    birds[name](context.currentTime + 0.05, 0.036 * between(0.5, 1) * (1 - 0.6 * now[2]), who ? between(0.2, 0.8) : between(-0.8, -0.2));
    again(`bird${who}`, between(3.5, 9), () => sing(who));
  }
  // Cowbells, a few at a time as a head turns or a cow walks on. Only where there is grass.
  function graze() {
    if (!desert()) for (let n = 0, rings = 2 + Math.floor(Math.random() * 4), at = 0; n < rings; n++, at += between(0.18, 0.6)) {
      again(`bell${n}`, at, () => note({ to: herd, pitch: pick([587.33, 739.99, 880, 987.77]), loud: 0.022 * between(0.4, 1), rise: 0.004, fall: 0.9, pan: between(0.1, 0.7), parts: [[1, 1], [2.02, 0.5], [2.76, 0.28], [4.1, 0.12]] }));
    }
    again("herd", between(5, 11), graze);
  }
  const herd = level(1);
  herd.connect(output); herd.connect(level(0.6)).connect(echo);

  return {
    output,
    start() { follow(); blow(0); again("wind1", 2.5, () => blow(1)); again("bird0", 1.2, () => sing(0)); again("bird1", 3.4, () => sing(1)); again("herd", 2.3, graze); },
    stop() { Object.values(timers).forEach(clearTimeout); },
  };
}
