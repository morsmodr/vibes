// Minimal packet unpacker for liveDetail.ts (zero dependency on riverWaves / wakeField solver).
export type Detail = { tick: number; waves: Uint32Array; wake: Uint32Array };

export function writeWaves(dst: Uint8Array, a: Uint32Array, b: Uint32Array, t: number) {
  new Uint16Array(dst.buffer, dst.byteOffset, dst.length / 2).fill(128);
  function add(source: Uint32Array, k: number) {
    if (k <= 0) return;
    for (let j = 0; j < source.length; j++) {
      const word = source[j],
        i = (word & 524287) * 2;
      dst[i] += Math.round((((word >>> 19) & 255) - 128) * k);
      dst[i + 1] = Math.min(255, dst[i + 1] + Math.round((word >>> 27) * (255 / 31) * k));
    }
  }
  add(a, 1 - t);
  add(b, t);
}

// Merge once at each supported texel, including where consecutive packets
// overlap. Reject dry neighbours at the actual displayed waterline.
export function mergeWake(
  pixels: Uint8Array,
  bubbles: Uint8Array,
  packet: Uint32Array,
  d: Float32Array,
  width: number,
) {
  const side = width * 2 - 1;
  for (const code of packet) {
    const p = code & 524287,
      i = p * 2,
      x = p % side,
      z = Math.floor(p / side),
      j = (x >> 1) + width * (z >> 1);
    if (
      d[j] < 0.08 ||
      ((x & 1) && d[j + 1] < 0.08) ||
      ((z & 1) && d[j + width] < 0.08) ||
      ((x & z & 1) && d[j + width + 1] < 0.08)
    ) {
      bubbles[i + 1] = 0;
    } else {
      pixels[i] = Math.min(246, Math.max(10, pixels[i] + bubbles[i] - 128));
    }
    bubbles[i] = 128;
  }
}

export function unpack(pixels: Uint8Array, bubbles: Uint8Array, p: Detail, d: Float32Array, n: number) {
  writeWaves(pixels, p.waves, p.waves, 0);
  writeWaves(bubbles, p.wake, p.wake, 0);
  mergeWake(pixels, bubbles, p.wake, d, n);
}
