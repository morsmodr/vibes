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
    shade: select([.143,.21,.49], [.094,.205,.389]),
    sun: select([2.13,1.138,.685], [1.87,1.49,1.04]),
    cliff: select([.26,.084,.037], [.022,.056,.047]),
    shoal: select([.184,.235,.123], [.046,.327,.252]),
    pool: select([.008,.067,.064], [.003,.054,.079]),
    foliage: select([.026,.037,.014], [.006,.026,.019]),
    extinction: basin ? 1.52 : 1.26,
  };
}

// A small table of slope and altitude samples in the survey, evaluated
// per vertex with the local curvature on the playable mesh.
export function soilPalette(basin: boolean) {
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
  const snow = color(basin ? 0xd9a471 : 0xe1e7e1);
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
    mix(c, snow, smooth(height - slope*(basin ? 2.6 : 5.2), 29, 48));
    const exposure = 1 - .26 * Math.max(-.6, Math.min(1, hollow));
    c.r *= exposure; c.g *= exposure; c.b *= exposure;
  };
}
