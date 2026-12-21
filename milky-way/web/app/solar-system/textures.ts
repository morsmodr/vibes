import * as THREE from "three";
import type { RingSystem } from "../astronomy/system";

function canvas(width: number, height: number) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const context = element.getContext("2d");
  if (!context) throw new Error("2D canvas is unavailable");
  return { element, context };
}

/** Deterministic pseudo-random sequence, so textures don't change between visits. */
function seeded(seed: string) {
  let h = 2166136261;
  for (const char of seed) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Horizontal cloud bands for gas and ice giants. */
export function bandedTexture(seed: string): THREE.Texture {
  const { element, context } = canvas(1024, 512);
  const random = seeded(seed);
  let y = 0;
  while (y < element.height) {
    const height = 8 + random() * 36;
    const shade = Math.round(195 + 60 * random());
    context.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
    context.fillRect(0, y, element.width, height + 1);
    y += height;
  }
  context.globalAlpha = 0.08;
  for (let i = 0; i < 260; i++) {
    context.fillStyle = random() > 0.5 ? "#ffffff" : "#000000";
    context.fillRect(random() * element.width, random() * element.height, 40 + random() * 220, 1 + random() * 3);
  }
  const texture = new THREE.CanvasTexture(element);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Soft radial glow drawn around the host star. */
export function glowTexture(color: string): THREE.Texture {
  const size = 256;
  const { element, context } = canvas(size, size);
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const rgb = new THREE.Color(color);
  const tone = (alpha: number) =>
    `rgba(${Math.round(rgb.r * 255)}, ${Math.round(rgb.g * 255)}, ${Math.round(rgb.b * 255)}, ${alpha})`;
  gradient.addColorStop(0, tone(1));
  gradient.addColorStop(0.18, tone(0.55));
  gradient.addColorStop(0.45, tone(0.12));
  gradient.addColorStop(1, tone(0));
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(element);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Use physical radii for the gap; opacity and fine bands are illustrative. */
export function ringTexture({ innerKm, outerKm, gapKm }: RingSystem): THREE.Texture {
  const { element, context } = canvas(512, 1);
  const random = seeded("rings");
  for (let x = 0; x < element.width; x++) {
    const t = (x + 0.5) / element.width;
    const radiusKm = innerKm + t * (outerKm - innerKm);
    const inGap = radiusKm >= gapKm[0] && radiusKm < gapKm[1];
    const innerFade = Math.min(1, t / 0.18);
    const alpha = inGap ? 0.05 : (0.35 + random() * 0.45) * innerFade;
    const shade = Math.round(255 * (0.75 + random() * 0.25));
    context.fillStyle = `rgba(${shade}, ${shade}, ${shade}, ${alpha})`;
    context.fillRect(x, 0, 1, 1);
  }
  const texture = new THREE.CanvasTexture(element);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
