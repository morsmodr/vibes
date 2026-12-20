import { seededRandom } from "../random.ts";
import type { Valley } from "./approach.ts";

// Three distinct cloud banks share one transfer. Integrate light through
// the billows once in the preview worker, leaving only compositing in flight.
const bankCount = 3;
export function clouds({ key, basin, pitch, bearing }: Valley) {
  const w = 576, h = 384 * bankCount;
  const image = new ImageData(w, h);
  const mass = new Float32Array(w * h);
  const random = seededRandom(key ^ 0x4a2e19);
  noise(mass, w, h, 7, random);
  const height = h / bankCount;
  // Empty rows above the atlas let light probes see open sky.
  const pad = 48 * w;
  const top = new Float32Array(mass.length + pad);
  for (let y = 0; y < h; y++) {
    // Reflect the warp at the edge to avoid a seam in the nearest layer.
    const rowU = w * (h - 1 - Math.abs(h - 1 - y - 93));
    const rowV = w * (h - 1 - Math.abs(h - 1 - y - 227));
    const depth = y < 2 * height ? 0.78 : 0.42;
    for (let x = 0; x < w; x++) {
      const u = Math.max(0, Math.min(w - 1, Math.round(x + 33 * mass[rowU + x])));
      const v = Math.max(0, Math.min(h - 1, Math.round(y + 31 * mass[rowV + x])));
      const i = y * w + x, j = v * w + u;
      top[pad + i] = Math.max(0, (19 + 83 * mass[j] + 22 * mass[i]) * depth);
    }
  }
  // Follow the sun across successively wider parts of the cloud. The
  // upper surface and its interior see different lengths of shadow.
  const pixel = image.data;
  const [near, mid, far, high] = [3, 9, 22, 47].map(d => Math.round(d * bearing) - w * d);
  for (let i = pad; i < top.length; i++) {
    const z = top[i];
    if (z === 0) continue;
    const a = top[i + near] - z - pitch * 3;
    const b = top[i + mid] - z - pitch * 9;
    const c = top[i + far] - z - pitch * 22;
    const d = top[i + high] - z - pitch * 47;
    const shade = Math.max(0, a, b, c, d);
    const scatter = 0.44 * Math.max(0, b + 12) + 0.36 * Math.max(0, c + 12) + 0.2 * Math.max(0, d + 12);
    const light = 0.28 / (1 + shade * 0.54) + 0.72 / (1 + scatter * 0.34);
    const sun = Math.min(1, light + Math.min(0.19, Math.max(-0.1, -a * 0.031)));
    const rim = Math.max(0, 1 - z / 36) * light;
    pixel[4 * (i - pad)] = (basin ? 76 : 46) + sun * 207 + rim * 98;
    pixel[4 * (i - pad) + 1] = (basin ? 76 : 85) + sun * 159 + rim * 41;
    pixel[4 * (i - pad) + 2] = (basin ? 106 : 140) + sun * 92 + rim * 9;
    pixel[4 * (i - pad) + 3] = 255 * z * z / (z * z + 234);
  }
  return image;
}

function noise(mass: Float32Array, w: number, h: number, coarse: number, random: () => number) {
  // Precompute the interpolation weights for each octave.
  for (let level = coarse, weight = 1; level >= 0; level--, weight *= 0.61) {
    const span = 1 << level;
    const stride = Math.ceil(w / span) + 1;
    const grid = new Float32Array(stride * (Math.ceil(h / span) + 1));
    for (let j = 0; j < grid.length; j++) grid[j] = random() - 0.5;
    const blend = new Float32Array(span);
    for (let i = 0; i < span; i++) {
      const t = i / span;
      blend[i] = t * t * (3 - 2 * t);
    }
    const row = new Float32Array(stride);
    for (let y = 0; y < h; y++) {
      const start = (y >> level) * stride, v = blend[y & (span - 1)];
      for (let k = 0; k < stride; k++) {
        const a = grid[start + k];
        row[k] = weight * (a + (grid[start + k + stride] - a) * v);
      }
      for (let x = 0; x < w; x++) {
        const i = x >> level;
        mass[y * w + x] += row[i] + (row[i + 1] - row[i]) * blend[x & (span - 1)];
      }
    }
  }
}

// A thin, wind-swept layer for the first paint, before any shader is ready.
function cirrus(key: number, wind: number, animate: boolean, bearing: number, elevation: number) {
  const veil = document.createElement("canvas");
  veil.style.cssText = "position:absolute;width:100%;height:100%";
  // Project the low sun through the same 54° lens as the game, looking
  // along the river. Pitching down takes it above the top of the frame.
  const xSun = .5 + Math.max(-.37, Math.min(.37, (bearing + .064) * innerHeight / innerWidth));
  const sun = `${xSun * 100}% ${(0.23 - elevation) * 100}%`;
  veil.style.background = `radial-gradient(ellipse 28vh 1.4vh at ${sun},#fffcecca,transparent 87%),
    radial-gradient(circle at ${sun},#fff 1.15vh,#ffffed 1.52vh,#ffefadab 2.9vh,#ffa6543b 10vh,transparent 29vh),
    linear-gradient(#446da1a3,#fbad6873 21%,transparent 49%)`;
  veil.style.transformOrigin = `${xSun * 100}% 0%`;
  const w = veil.width = innerWidth > innerHeight ? 336 : 192;
  const h = veil.height = innerWidth > innerHeight ? 192 : 336;
  const field = new Float32Array(w * (h + 7));
  noise(field, w, h + 7, 6, seededRandom(key ^ 0x242342));
  const frame = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const x = (i % w) / w - xSun, y = Math.floor(i / w) / h;
    const n = field[i + w * 7], high = field[i];
    const lit = Math.max(0, Math.min(1, .6 + (n - high) * 1.7));
    const gleam = Math.max(0, 1 - 1.74 * Math.abs(x) - y);
    frame.data[4 * i] = 66 + 200 * lit + 76 * gleam;
    frame.data[4 * i + 1] = 88 + 170 * lit + 51 * gleam;
    frame.data[4 * i + 2] = 120 + 128 * lit + 14 * gleam;
    frame.data[4 * i + 3] = (20 + 115 * Math.max(0, .37 + n)) * Math.min(1, 13 * Math.abs(y - .23 + elevation) + 8 * Math.abs(x));
  }
  veil.getContext("2d")!.putImageData(frame, 0, 0);
  if (animate) veil.animate([{ transform: "scale(1)" },
    { transform: `translate3d(${wind * 1.6}%, -54%,0) scale(1.62)` }], { duration: 1510, easing: "cubic-bezier(.17,.12,.52,1)", fill: "forwards" });
  return veil;
}

export function opening({ basin, key, bearing }: Valley, wind: number, animate: boolean, elevation: number) {
  const sky = document.createElement("div");
  sky.setAttribute("aria-hidden", "true");
  sky.style.cssText = "position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:20";
  const light = basin ? "#f7a965" : "#acd1dd";
  const backdrop = document.createElement("div");
  backdrop.style.cssText = `position:absolute;inset:0;background:radial-gradient(ellipse at ${50 + bearing * 100}% 9%,#ffffea 4%,#ffde9b9c 15%,transparent 47%),linear-gradient(145deg,${light},${basin ? "#875753" : "#426384"} 62%,#212c4a)`;
  const ground = document.createElement("canvas");
  ground.style.cssText = "position:absolute;width:100%;height:100%;opacity:0;transition:opacity .285s";
  const mist = document.createElement("div");
  mist.style.cssText = "position:absolute;inset:0;background:linear-gradient(155deg,#ffdf9736,transparent 42%,#172e4e51)";
  const title = document.createElement("div");
  title.textContent = "Watershed";
  title.style.cssText = `position:absolute;inset:0;display:grid;place-items:center;
    background:radial-gradient(ellipse at center,#10273669,transparent 64%);
    font:italic 400 clamp(52px,9vw,112px)/1 var(--water,Georgia,serif);letter-spacing:-.04em;
    text-shadow:0 2px 12px #10262c99,0 1px 3px #10262c55;color:#fff9e8`;
  backdrop.append(cirrus(key, wind, animate, bearing, elevation), ground);
  sky.append(backdrop, mist, title);
  document.body.append(sky);
  if (animate) title.animate([{ transform: "translateY(1.6%) scale(.94)" }, { transform: "none" }],
    { duration: 2800, easing: "ease-out" });
  performance.mark("watershed-sky");

  function layers(field: ImageData | ImageBitmap[]) {
    for (let i = 0; i < bankCount; i++) {
      const layer = document.createElement("canvas");
      if (field instanceof ImageData) {
        layer.width = field.width;
        const h = layer.height = field.height / bankCount;
        layer.getContext("2d")!.putImageData(field, 0, -i * h, 0, i * h, field.width, h);
      } else {
        const bitmap = field[i];
        layer.width = bitmap.width;
        layer.height = bitmap.height;
        const context = layer.getContext("bitmaprenderer");
        if (context) context.transferFromImageBitmap(bitmap);
        else {
          layer.getContext("2d")!.drawImage(bitmap, 0, 0);
          bitmap.close();
        }
      }
      layer.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover";
      layer.style.objectPosition = `${[36, 70, 51][i]}% ${[12, 93, 47][i]}%`;
      mist.append(layer);
      const duration = 3680 + i * 269;
      // Perspective speeds up close to the eye. Sample the curve here so
      // the compositor can keep flying through a long frame on the page.
      layer.animate(Array.from({ length: 21 }, (_, j) => {
        const t = j / 20;
        const scale = 1.04 / (1 - t * .675);
        return {
          offset: t, opacity: Math.sin(Math.PI * t) ** 1.68,
          transform: `translate3d(${wind * (t - .12) * 14}%,${(scale - 1) * (i - .61) * 22}%,0) scale(${scale})`,
        };
      }), { duration, iterations: Infinity, delay: -duration * (0.064 + i / 3) });
    }
    mist.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    performance.mark("watershed-clouds");
  }
  function reveal() {
    // A last wisp crosses the live mountains while the camera tips forward.
    title.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, fill: "forwards" });
    backdrop.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 450, easing: "ease-in-out", fill: "forwards" });
    mist.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 920, easing: "ease-in", fill: "forwards" });
    // The bank closest to the eye rushes past first. Keep the individual
    // drift animations running underneath the acceleration.
    for (const layer of mist.children) {
      const progress = Number(layer.getAnimations()[0]?.effect?.getComputedTiming().progress ?? 0);
      layer.animate([{ scale: "1" }, { scale: String(1.57 + 1.83 * progress) }],
        { duration: 796, easing: "cubic-bezier(.31,.05,.82,.35)", fill: "forwards" });
    }
  }
  return { sky, ground, layers, reveal };
}
