import { seededRandom } from "../random.ts";
import type { Valley } from "./approach.ts";

// Bake the light once in the preview worker. Wind and the camera move
// through the resulting layers without any more JS or shader work.
export function clouds({ key, basin }: Valley) {
  const w = 768, h = 512;
  const image = new ImageData(w, h);
  const mass = new Float32Array(w * h);
  const random = seededRandom(key ^ 0x4a2e19);
  for (let span = 128, weight = 1; span >= 1; span /= 2, weight *= 0.61) {
    const stride = Math.ceil(w / span) + 2;
    const grid = Float32Array.from({ length: stride * (Math.ceil(h / span) + 2) }, () => random() - 0.5);
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y / span) * stride;
      const t = (y % span) / span, v = t * t * (3 - 2 * t);
      for (let x = 0; x < w; x++) {
        const i = row + Math.floor(x / span);
        const s = (x % span) / span, u = s * s * (3 - 2 * s);
        mass[y * w + x] += weight * ((grid[i] * (1 - u) + grid[i + 1] * u) * (1 - v)
          + (grid[i + stride] * (1 - u) + grid[i + stride + 1] * u) * v);
      }
    }
  }
  // Warp the billows with a displaced copy of the smaller folds.
  const top = new Float32Array(mass.length);
  for (let i = 0; i < mass.length; i++) {
    const x = i % w, y = Math.floor(i / w);
    const u = Math.round(x + 34 * mass[(i + 93 * w) % mass.length]);
    const v = Math.round(y + 27 * mass[(i + 227 * w) % mass.length]);
    top[i] = (mass[Math.min(w - 1, Math.max(0, u)) + Math.min(h - 1, Math.max(0, v)) * w]
      + 0.26 * mass[i]);
  }
  const pixel = image.data;
  for (let i = 0; i < mass.length; i++) {
    const m = top[i];
    const relief = m - (top[i - 24 * w - 6] ?? m);
    const rim = m - (top[i - 4 * w - 1] ?? m);
    const sun = Math.max(0, Math.min(1, 0.53 + relief * 1.46 + rim * 1.27 - m * 0.31));
    pixel[4 * i] = (basin ? 111 : 73) + sun * 196;
    pixel[4 * i + 1] = (basin ? 94 : 109) + sun * 155;
    pixel[4 * i + 2] = (basin ? 121 : 146) + sun * 91;
    pixel[4 * i + 3] = (m + 0.052) * 815;
  }
  return image;
}

export function opening({ basin }: Valley, wind: number, animate: boolean) {
  const sky = document.createElement("div");
  sky.setAttribute("aria-hidden", "true");
  sky.style.cssText = "position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:20";
  const light = basin ? "#efae77" : "#a8c9d6";
  const backdrop = document.createElement("div");
  backdrop.style.cssText = `position:absolute;inset:0;background:radial-gradient(ellipse at 38% 0%,#fff2c9,${light} 31%,#456177 81%,#2f4456)`;
  const ground = document.createElement("canvas");
  ground.style.cssText = "position:absolute;width:100%;height:100%;opacity:0;transition:opacity .6s";
  const mist = document.createElement("div");
  mist.style.cssText = "position:absolute;inset:0;background:linear-gradient(155deg,#ffefbe55,transparent 43%,#213e515e)";
  const title = document.createElement("div");
  title.textContent = "Watershed";
  title.style.cssText = `position:absolute;inset:0;display:grid;place-items:center;
    background:radial-gradient(ellipse at center,#10273669,transparent 64%);
    font:italic 400 clamp(52px,9vw,112px)/1 var(--water,Georgia,serif);letter-spacing:-.04em;
    text-shadow:0 2px 17px #10262ca3;color:#fff9e8`;
  backdrop.append(ground);
  sky.append(backdrop, mist, title);
  document.body.append(sky);
  if (animate) title.animate([{ transform: "translateY(1.6%) scale(.94)" }, { transform: "none" }],
    { duration: 2800, easing: "ease-out" });
  performance.mark("watershed-sky");

  function layers(field: ImageData) {
    for (let i = 0; i < 3; i++) {
      const layer = document.createElement("canvas");
      layer.width = field.width;
      layer.height = field.height;
      layer.getContext("2d")!.putImageData(field, 0, 0);
      layer.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover";
      layer.style.objectPosition = `${[36, 70, 51][i]}% ${[12, 93, 47][i]}%`;
      mist.append(layer);
      const side = i === 1 ? -1 : 1;
      const duration = 4650 + i * 390;
      layer.animate([0, 0.23, 0.52, 0.78, 1].map((t, j) => {
        const scale = 1.27 / (1 - t * .72);
        return {
          offset: t, opacity: [0, 0.71, 0.9, 0.53, 0][j],
          transform: `translate3d(${wind * (t - .24) * 42}%,${(t - .24) * (i - 1) * 48}%,0) scale(${side * scale},${scale})`,
        };
      }), { duration, iterations: Infinity, delay: -duration * (0.16 + i / 3) });
    }
    mist.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 310 });
    performance.mark("watershed-clouds");
  }
  function reveal() {
    // Lose the map first. A last wisp crosses the real mountains as the
    // camera tips forward, hiding differences in relief and river width.
    title.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, fill: "forwards" });
    backdrop.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 530, easing: "ease-in-out", fill: "forwards" });
    mist.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.56)" }],
      { duration: 1060, easing: "ease-in", fill: "forwards" });
  }
  return { sky, ground, layers, reveal };
}
