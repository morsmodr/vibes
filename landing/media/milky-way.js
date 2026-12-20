// A turning disc of stars seen at a tilt. It is a drawing of the idea, not catalogue data.
// A drawing exports one function: it draws a still frame on the canvas and returns start and stop.

const STARS = 22000;
const TILT = 1.12; // radians from face-on
const ROLL = -0.42; // the disc crosses the screen on a slant
const TURN = (2 * Math.PI) / 300; // one turn in five minutes
const TONES = ["#ffd7a6", "#f3f5ff", "#b7ccff", "#ff9cc2"]; // old stars, white, young blue, glowing gas
const NIGHT = "#060914";

export default function milkyWay(canvas) {
  const ctx = canvas.getContext("2d");

  // The same stars every time, so the still frame never changes.
  let seed = 20261219;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bell = () => (random() + random() + random() + random() - 2) * 0.87; // about -1.7 to 1.7

  // Stars are grouped by tone and brightness so each group is drawn with one colour.
  const groups = TONES.flatMap((tone) => [0.45, 0.7, 1].map((alpha) => ({ tone, alpha, stars: [] })));
  const add = (r, angle, z, tone, alpha, size) => groups[tone * 3 + alpha].stars.push(r * Math.cos(angle), r * Math.sin(angle), z, size);
  for (let i = 0; i < STARS; i++) {
    const kind = random();
    const alpha = Math.floor(random() * random() * 3);
    // Stars thin out away from the centre.
    const r = 0.05 - Math.log(1 - random() * 0.95) / 2.7;
    if (kind < 0.16) { // the bulge
      add(Math.abs(bell()) * 0.07, random() * 2 * Math.PI, bell() * 0.04, random() < 0.8 ? 0 : 1, alpha, 1);
    } else if (kind < 0.74) { // two arms, with spurs trailing off them
      const arm = Math.floor(random() * 2) * Math.PI + (random() < 0.3 ? 1.2 : 0);
      const angle = arm + Math.log(r / 0.05) / Math.tan(0.3) + bell() * 0.26;
      const tone = random();
      add(r * (1 + bell() * 0.05), angle, bell() * 0.012, tone < 0.45 ? 2 : tone < 0.93 ? 1 : 3, alpha, tone > 0.93 ? 1.6 : 1);
    } else { // the thin disc between them
      add(r, random() * 2 * Math.PI, bell() * 0.016, random() < 0.6 ? 0 : 1, 0, 1);
    }
  }

  let width = 0, height = 0, scale = 1, time = 0, last = 0, frame = 0;

  function draw() {
    const wide = width > height;
    const cx = width * (wide ? 0.6 : 0.5), cy = height * (wide ? 0.4 : 0.36);
    const size = Math.max(width, height) * (wide ? 0.7 : 0.62);
    ctx.globalAlpha = 1;
    ctx.fillStyle = NIGHT;
    ctx.fillRect(0, 0, width, height);
    // The haze of stars too faint to draw one by one: a flat disc, tilted like the rest.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ROLL);
    ctx.scale(1, Math.cos(TILT));
    const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
    haze.addColorStop(0, "rgb(255 226 190 / 0.5)");
    haze.addColorStop(0.07, "rgb(255 214 176 / 0.22)");
    haze.addColorStop(0.3, "rgb(170 186 255 / 0.09)");
    haze.addColorStop(1, "rgb(150 170 255 / 0)");
    ctx.fillStyle = haze;
    ctx.fillRect(-size, -size, size * 2, size * 2);
    ctx.restore();
    ctx.globalCompositeOperation = "lighter"; // where stars crowd, they add up

    const crowd = Math.min(1, Math.max(0.4, size / 2000)); // a small screen packs the same stars closer, so each is fainter
    const spin = time * TURN;
    const cs = Math.cos(spin), sn = Math.sin(spin), ct = Math.cos(TILT), st = Math.sin(TILT), cr = Math.cos(ROLL), sr = Math.sin(ROLL);
    for (const { tone, alpha, stars } of groups) {
      ctx.fillStyle = tone;
      ctx.globalAlpha = alpha * crowd;
      for (let i = 0; i < stars.length; i += 4) {
        const x = stars[i] * cs - stars[i + 1] * sn;
        const y = (stars[i] * sn + stars[i + 1] * cs) * ct + stars[i + 2] * st;
        const d = stars[i + 3] * scale * (alpha > 0.9 ? 1.5 : 1.1);
        ctx.fillRect(cx + (x * cr - y * sr) * size, cy + (x * sr + y * cr) * size, d, d);
      }
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function tick(now) {
    time += Math.min(0.1, (now - last) / 1000);
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  }

  new ResizeObserver(() => {
    scale = Math.min(2, devicePixelRatio);
    width = canvas.width = Math.round(canvas.clientWidth * scale);
    height = canvas.height = Math.round(canvas.clientHeight * scale);
    draw();
  }).observe(canvas);

  return {
    start() {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
