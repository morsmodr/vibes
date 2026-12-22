// Each app's sound, mixed by where the page has been scrolled to. Loaded the first time sound is turned on.
// Every sound is made here in the browser: there are no recordings.
//
// An app's sound is a file that exports one function. It takes the tools below and its section, and returns
// { output, start, stop }: a node to listen to, and a way to start and stop what it does over time.

const FADE = 0.12; // seconds for the mix to follow the scroll: close enough to feel tied to the hand, slow enough not to crackle

export default async function sound(context, panels, position) {
  const master = new GainNode(context, { gain: 0 });
  master.connect(new DynamicsCompressorNode(context, { threshold: -14, ratio: 8, attack: 0.01, release: 0.3 })).connect(context.destination);

  const tools = {
    context,
    // Two channels, each filled by a generator that yields as it goes. The work is cut into pieces of a few
    // thousandths of a second, so the page keeps moving. 24,000 samples a second is enough for water and wind.
    async buffer(seconds, fill, rate = 24000) {
      const made = new AudioBuffer({ numberOfChannels: 2, length: Math.round(seconds * rate), sampleRate: rate });
      for (const channel of [0, 1]) {
        let began = performance.now();
        for (const _ of fill(made.getChannelData(channel), rate)) if (performance.now() - began > 5) {
          await new Promise((done) => setTimeout(done));
          began = performance.now();
        }
      }
      return made;
    },
    // Noise that falls 3 dB an octave, as water and wind nearly do, joined end to start so a loop has no seam.
    noise: (seconds) => tools.buffer(seconds, function* (out, rate) {
      const join = Math.round(rate / 2), extra = new Float32Array(join);
      let a = 0, b = 0, c = 0;
      for (let i = 0; i < out.length + join; i++) {
        const white = Math.random() * 2 - 1;
        a = 0.99765 * a + white * 0.099046; b = 0.963 * b + white * 0.2965164; c = 0.57 * c + white * 1.0526913;
        const pink = (a + b + c + white * 0.1848) * 0.16;
        if (i < out.length) out[i] = pink; else extra[i - out.length] = pink;
        if (i % 4096 === 0) yield;
      }
      for (let i = 0; i < join; i++) out[i] = out[i] * Math.sin((i / join) * Math.PI / 2) + extra[i] * Math.cos((i / join) * Math.PI / 2);
    }),
    loop(buffer) {
      const source = new AudioBufferSourceNode(context, { buffer, loop: true });
      source.start(0, Math.random() * buffer.duration);
      return source;
    },
    // The space an app is heard in: an echo that dies away over some seconds, duller as it goes.
    async space(seconds, dull) {
      const echo = await tools.buffer(seconds, function* (out, rate) {
        let held = 0;
        for (let i = 0; i < out.length; i++) {
          const t = i / out.length;
          held += ((Math.random() * 2 - 1) - held) * (1 - dull * t ** 0.3);
          out[i] = held * Math.exp(-6.9 * t) * Math.min(1, i / (rate * 0.02));
          if (i % 4096 === 0) yield;
        }
      }, context.sampleRate); // an echo must match the speakers' rate
      return new ConvolverNode(context, { buffer: echo });
    },
    // One note: sines at multiples of its pitch, each [multiple, loudness], swelling in and dying away.
    note({ to, pitch, loud, rise, fall, pan = 0, parts = [[1, 1]] }) {
      const now = context.currentTime, gain = new GainNode(context, { gain: 0 });
      gain.gain.linearRampToValueAtTime(loud, now + rise);
      gain.gain.setTargetAtTime(0, now + rise, fall / 5);
      gain.connect(new StereoPannerNode(context, { pan })).connect(to);
      for (const [multiple, part] of parts) {
        const tone = new OscillatorNode(context, { frequency: pitch * multiple });
        tone.connect(new GainNode(context, { gain: part })).connect(gain);
        tone.start(now); tone.stop(now + rise + fall * 2);
      }
    },
  };

  // Each app is heard through its own air. As it leaves the screen it grows quieter and duller, as if the air
  // between were thinning, until the next app's comes through.
  const voices = await Promise.all(panels.filter((panel) => panel.dataset.sound).map(async (panel) => {
    const { default: make } = await import(new URL(panel.dataset.sound, document.baseURI).href);
    const voice = await make(tools, panel);
    const air = new BiquadFilterNode(context, { type: "lowpass", frequency: 200, Q: 0.4 });
    const level = new GainNode(context, { gain: 0 });
    voice.output.connect(air).connect(level).connect(master);
    return { panel, voice, air, level, playing: false };
  }));

  let on = false;
  function mix() {
    const at = position();
    for (const each of voices) {
      const near = Math.max(0, 1 - Math.abs(each.panel.offsetTop - at) / each.panel.offsetHeight);
      each.level.gain.setTargetAtTime(Math.sin(near * Math.PI / 2), context.currentTime, FADE);
      each.air.frequency.setTargetAtTime(200 * 90 ** near, context.currentTime, FADE);
      const play = on && near > 0.02;
      if (play !== each.playing) (each.playing = play) ? each.voice.start() : each.voice.stop();
    }
  }
  addEventListener("scroll", () => { if (on) mix(); }, { passive: true, capture: true });
  addEventListener("resize", () => { if (on) mix(); });

  let resting = 0;
  function set(value) {
    on = value;
    clearTimeout(resting);
    if (on) context.resume();
    else resting = setTimeout(() => context.suspend(), 1500);
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, on ? 0.6 : 0.25); // comes up like dawn, goes a little quicker
    mix();
  }
  return set;
}
