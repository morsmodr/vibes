import { lerp, smoothstep } from "three/src/math/MathUtils.js";

// All radiances are linear RGB. The worker consumes the same coefficients
// as the Three node graphs without importing the renderer or its textures.
type RGB = [number, number, number];
export const optics = {
  indexSquared: .563, shallow: .14, deep: 1.58,
  hazeNear: 151, hazeFar: 1080, hazePower: .89,
};

export function lightPalette(basin: boolean) {
  const select = (dry: RGB, green: RGB) => basin ? dry : green;
  return {
    shade: select([.182,.212,.372], [.094,.205,.389]),
    sun: select([2.13,1.138,.685], [1.87,1.49,1.04]),
    cliff: select([.26,.084,.037], [.022,.056,.047]),
    shoal: select([.214,.222,.131], [.046,.327,.252]),
    pool: select([.021,.066,.058], [.003,.054,.079]),
    foliage: select([.026,.037,.014], [.006,.026,.019]),
    extinction: basin ? 1.52 : 1.26,
  };
}

// A small table of slope and altitude samples in the survey, evaluated
// per vertex with the local curvature on the playable mesh.
/** `snowy` paints Alpine snow by height alone, for the flyover while the valley
 *  loads. The ground's own shader lays its snow in patches over bare fell. */
export function soilPalette(basin: boolean, snowy = true) {
  const color = (hex: number) => {
    function channel(n: number) {
      const c = (n & 255) / 255;
      return c < .04045 ? c * .0773993808 : Math.pow(c * .9478672986 + .0521327014, 2.4);
    }
    return { r: channel(hex >> 16), g: channel(hex >> 8), b: channel(hex) };
  };
  const meadow = color(basin ? 0xb0a18a : 0x9ab16f);
  const reeds = color(basin ? 0xa88b76 : 0x63975f);
  const forest = color(basin ? 0x85514a : 0x245846);
  const stone = color(basin ? 0x865352 : 0x677777);
  const scree = color(basin ? 0xbb7c63 : 0x918d82);
  const upper = color(basin ? 0xd9a471 : 0x85877a), snow = color(0xe1e7e1);
  const smooth = (x: number, a: number, b: number) => {
    const t = Math.max(0, Math.min(1, (x-a)/(b-a)));
    return t*t*(3-2*t);
  };
  type Tint = typeof meadow;
  function mix(c: Tint, other: Tint, t: number) {
    c.r += (other.r-c.r)*t;
    c.g += (other.g-c.g)*t;
    c.b += (other.b-c.b)*t;
  }
  return (c: Tint, height: number, slope: number, hollow: number) => {
    c.r = meadow.r; c.g = meadow.g; c.b = meadow.b;
    mix(c, reeds, smooth(height, 2, 13));
    mix(c, forest, smooth(height + slope*4, 9, 23));
    mix(c, stone, smooth(slope, .59, 1.4));
    mix(c, scree, smooth(height, 25, 47)*.7);
    mix(c, upper, smooth(height - slope*(basin ? 2.6 : 5.2), 29, 48));
    if (snowy && !basin) mix(c, snow, smooth(height - slope*9, 44, 56));
    const exposure = 1 - .26 * Math.max(-.6, Math.min(1, hollow));
    c.r *= exposure; c.g *= exposure; c.b *= exposure;
  };
}

export const sectionHeight = 64;

// Sandstone in section. Linear colour above each contact, with the
// outward slope of the lip and the recess below it packed into alpha.
export function sandstonePixels() {
  // Height in world units followed by the linear RGB of the layer above.
  const beds = [
    [0, 0.33, 0.14, 0.091], [9.4, 0.48, 0.195, 0.103],
    [13.8, 0.34, 0.12, 0.079], [16.4, 0.58, 0.342, 0.224],
    [17.8, 0.42, 0.16, 0.085], [22.9, 0.25, 0.092, 0.072],
    [24.5, 0.4, 0.15, 0.093], [26, 0.574, 0.312, 0.21],
    [28.3, 0.47, 0.19, 0.106], [33.5, 0.34, 0.107, 0.081],
    [35.2, 0.72, 0.46, 0.33], [38.4, 0.38, 0.127, 0.085],
    [41.3, 0.53, 0.21, 0.117], [45.6, 0.64, 0.42, 0.308],
    [51, 0.45, 0.208, 0.135],
  ];
  const size = 1024, pixels = new Uint8Array(size * 4);
  for (let i = 0, j = 1; i < size; i++) {
    const h = (i + 0.5) * sectionHeight / size;
    while (j + 1 < beds.length && h > (beds[j][0] + beds[j + 1][0]) / 2) j++;
    const offset = h - beds[j][0];
    const transition = smoothstep(offset, -0.22, 0.32);
    const rim = Math.exp(-((offset - 0.22) ** 2) / 0.09);
    const notch = Math.exp(-((offset + 0.41) ** 2) / 0.17);
    for (let k = 1; k <= 3; k++) {
      const tone = lerp(beds[j - 1][k], beds[j][k], transition);
      pixels[i * 4 + k - 1] = 255 * tone * (1 + 0.29 * rim - 0.38 * notch);
    }
    pixels[i * 4 + 3] = 128 + 108 * rim - 91 * notch;
  }
  return pixels;
}
