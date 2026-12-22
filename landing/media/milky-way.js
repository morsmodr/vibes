// A turning disc of stars seen at a tilt. It is a drawing of the idea, not catalogue data.
// A drawing exports one function: it draws a still frame on the canvas and returns start and stop.
// Drawn with WebGL: the graphics chip places and shades every star, so a frame costs the page almost nothing.
// With the 2D canvas, painting the stars one by one took 6 to 8 ms a frame in WebKit at phone size.

const STARS = 22000;
const TILT = 1.12; // radians from face-on
const ROLL = -0.42; // the disc crosses the screen on a slant
const TURN = (2 * Math.PI) / 300; // one turn in five minutes
const TONES = [[214, 222, 255], [240, 245, 255], [140, 180, 255], [120, 226, 255]]; // old stars, white, young blue, glowing gas: all on the cold side
const COAST = 1.6; // seconds for the turn it arrives with to die down, and for it to follow the pointer: it has mass, and nothing to stop it
const ALPHAS = [0.45, 0.7, 1];

const f = (n) => n.toFixed(8);
const [CT, ST, CR, SR] = [Math.cos(TILT), Math.sin(TILT), Math.cos(ROLL), Math.sin(ROLL)].map(f);
const rgba = (r, g, b, a) => `vec4(${f(r / 255)}, ${f(g / 255)}, ${f(b / 255)}, ${f(a)})`;

// The night, and the haze of stars too faint to draw one by one: a flat disc, tilted like the rest.
const SKY = `attribute vec2 corner; void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;
const HAZE = `precision highp float;
uniform vec2 view, center; uniform float size;
void main() {
  vec2 p = vec2(gl_FragCoord.x, view.y - gl_FragCoord.y) - center;
  float r = length(vec2(p.x * ${CR} + p.y * ${SR}, (p.y * ${CR} - p.x * ${SR}) / ${CT})) / size;
  vec4 a = ${rgba(226, 236, 255, 0.5)}, b = ${rgba(150, 186, 255, 0.22)}, c = ${rgba(96, 140, 255, 0.11)}, d = ${rgba(70, 110, 255, 0)};
  vec4 haze = r < 0.07 ? mix(a, b, r / 0.07) : r < 0.3 ? mix(b, c, (r - 0.07) / 0.23) : mix(c, d, min(1.0, (r - 0.3) / 0.7));
  gl_FragColor = vec4(mix(vec3(6.0, 9.0, 20.0) / 255.0, haze.rgb, haze.a), 1.0);
}`;

// Each star is a small square, as a 2D canvas fills it, lit by how much of each pixel it covers.
const STAR = `attribute vec4 star; attribute vec4 tone; // x, y, z, size; red, green, blue, brightness
uniform vec2 view, center, spin; uniform float size, scale, crowd;
varying vec3 square; varying vec3 light;
void main() {
  float x = star.x * spin.x - star.y * spin.y;
  float y = (star.x * spin.y + star.y * spin.x) * ${CT} + star.z * ${ST};
  vec2 corner = center + vec2(x * ${CR} - y * ${SR}, x * ${SR} + y * ${CR}) * size;
  float d = star.w * scale;
  square = vec3(corner, d);
  light = tone.rgb * tone.a * crowd;
  vec2 middle = corner + d / 2.0;
  gl_Position = vec4(middle.x / view.x * 2.0 - 1.0, 1.0 - middle.y / view.y * 2.0, 0.0, 1.0);
  gl_PointSize = d + 2.0;
}`;
const SHINE = `precision highp float;
uniform vec2 view; varying vec3 square; varying vec3 light;
void main() {
  vec2 p = vec2(gl_FragCoord.x, view.y - gl_FragCoord.y);
  vec2 cover = clamp(min(p + 0.5, square.xy + square.z) - max(p - 0.5, square.xy), 0.0, 1.0);
  gl_FragColor = vec4(light * cover.x * cover.y, 1.0);
}`;

export default function milkyWay(canvas) {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false });
  if (!gl) return { start() {}, stop() {} }; // the section's night shows instead

  // The same stars every time, so the still frame never changes.
  let seed = 20261219;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const bell = () => (random() + random() + random() + random() - 2) * 0.87; // about -1.7 to 1.7
  const stars = new Float32Array(STARS * 8);
  let n = 0;
  const add = (r, angle, z, tone, alpha, size) => {
    stars.set([r * Math.cos(angle), r * Math.sin(angle), z, size * (alpha === 2 ? 1.5 : 1.1), ...TONES[tone].map((c) => c / 255), ALPHAS[alpha]], n);
    n += 8;
  };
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

  let sky, shine, width = 0, height = 0, scale = 1, time = 0, last = 0, frame = 0, extra = 0;
  const lean = [0, 0], toward = [0, 0]; // how far it has moved to the pointer, and how far it will
  function program(vertex, fragment, names) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    names.forEach((name, i) => gl.bindAttribLocation(p, i, name));
    gl.linkProgram(p);
    const at = (name) => gl.getUniformLocation(p, name);
    return { p, buffer: gl.createBuffer(), view: at("view"), center: at("center"), size: at("size"), spin: at("spin"), scale: at("scale"), crowd: at("crowd") };
  }
  function setup() { // again if the browser takes the graphics chip away and gives it back
    sky = program(SKY, HAZE, ["corner"]);
    shine = program(STAR, SHINE, ["star", "tone"]);
    gl.bindBuffer(gl.ARRAY_BUFFER, sky.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, shine.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, stars, gl.STATIC_DRAW);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.blendFunc(gl.ONE, gl.ONE); // where stars crowd, they add up
  }
  setup();

  function draw() {
    if (gl.isContextLost()) return;
    const wide = width > height;
    const size = Math.max(width, height) * (wide ? 0.7 : 0.62);
    const center = [width * (wide ? 0.6 : 0.5) + lean[0] * size, height * (wide ? 0.4 : 0.36) + lean[1] * size];
    for (const { p, view, center: c, size: s } of [sky, shine]) {
      gl.useProgram(p);
      gl.uniform2f(view, width, height);
      gl.uniform2f(c, ...center);
      gl.uniform1f(s, size);
    }
    gl.useProgram(sky.p);
    gl.disable(gl.BLEND);
    gl.bindBuffer(gl.ARRAY_BUFFER, sky.buffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(shine.p);
    gl.uniform2f(shine.spin, Math.cos(time * TURN), Math.sin(time * TURN));
    gl.uniform1f(shine.scale, scale);
    gl.uniform1f(shine.crowd, Math.min(1, Math.max(0.4, size / 2000))); // a small screen packs the same stars closer, so each is fainter
    gl.enable(gl.BLEND);
    gl.bindBuffer(gl.ARRAY_BUFFER, shine.buffer);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.drawArrays(gl.POINTS, 0, STARS);
  }

  function tick(now) {
    const passed = Math.min(0.1, (now - last) / 1000), rest = Math.exp(-passed / COAST);
    time += passed * (1 + extra);
    extra *= rest;
    for (const i of [0, 1]) lean[i] = toward[i] + (lean[i] - toward[i]) * rest;
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  }

  addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    toward[0] = (event.clientX / innerWidth - 0.5) * 0.05;
    toward[1] = (event.clientY / innerHeight - 0.5) * 0.05;
  }, { passive: true });
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => { setup(); draw(); });
  new ResizeObserver(() => {
    scale = Math.min(2, devicePixelRatio);
    width = canvas.width = Math.round(canvas.clientWidth * scale);
    height = canvas.height = Math.round(canvas.clientHeight * scale);
    gl.viewport(0, 0, width, height);
    draw();
  }).observe(canvas);

  return {
    start() {
      if (frame) return;
      last = performance.now();
      extra = 24; // it is still turning fast when you arrive
      frame = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
