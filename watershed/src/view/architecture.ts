import * as THREE from "three/webgpu";
import { seededRandom } from "../random.ts";

// One repeating, mip-filtered sample. Each channel holds a different relief
// pattern so fine courses disappear into their base colour in the valley view.
const Plain = 0, Shingle = 1, Timber = 2, Tile = 3, Plaster = 4, Glass = 5;
let cachedHouseMap: THREE.DataTexture | undefined;
export function houseTexture() {
  if (cachedHouseMap) return cachedHouseMap;
  // 512x512 crisp shingles, timber grain, masonry mortar, and plaster for 1080p/4K zoom.
  // Precompute 1D trig LUTs (~1.8 ms vs 27.7 ms) so createMarkers() never stalls cold load.
  const n = 512, bytes = new Uint8ClampedArray(n * n * 4);
  const random = seededRandom(7391);
  const boards = Array.from({ length: 16 }, () => random() * 32 - 16);
  const shakes = Array.from({ length: 16 * 8 }, () => random() * 56 - 28);
  const sinX14 = new Float32Array(n), cosX14 = new Float32Array(n);
  const sinXPi32 = new Float32Array(n), sinSinX = new Float32Array(n), cosSinX = new Float32Array(n);
  const tileX = new Float32Array(n);
  for (let px = 0; px < n; px++) {
    const x = px * 0.25;
    sinX14[px] = Math.sin(x * 1.4);
    cosX14[px] = Math.cos(x * 1.4);
    const sx = Math.sin(x * Math.PI / 32);
    sinXPi32[px] = sx;
    sinSinX[px] = Math.sin(sx);
    cosSinX[px] = Math.cos(sx);
    tileX[px] = 42 * Math.sin(x * Math.PI / 8) + 13 * Math.cos(x * Math.PI / 4);
  }
  const sinRow21 = new Float32Array(8), cosRow21 = new Float32Array(8);
  for (let r = 0; r < 8; r++) {
    sinRow21[r] = Math.sin(r * 2.1);
    cosRow21[r] = Math.cos(r * 2.1);
  }
  for (let py = 0; py < n; py++) {
    const y = py * 0.25;
    const row = (y >> 4) & 7;
    const rowShift = (row % 2) * 8;
    const rowBase = row * 8;
    const board = boards[(y >> 3) & 15];
    const yMod16 = y % 16;
    const seam = yMod16 < 1.5 ? -52 : yMod16 < 2.5 ? 24 : 4;
    const seam06 = seam * 0.6;
    const plankGap = (y % 8) < 0.85 ? -54 : 8;
    const sinY04x6 = 6 * Math.sin(y * 0.4);
    const sinY3 = Math.sin(y * 3), cosY3 = Math.cos(y * 3);
    const sinYPi16x8 = 8 * Math.sin(y * Math.PI / 16);
    const sRow = sinRow21[row], cRow = cosRow21[row];
    const rowOffset = py * n * 4;
    for (let px = 0; px < n; px++) {
      const i = rowOffset + px * 4;
      const x = px * 0.25;
      const joint = (x + rowShift) % 128;
      const grit = (random() - .5) * 20;
      const jGap = (joint % 16) < 1.0 ? 32 : 0;
      const grain = sinY04x6 * (sinX14[px] * cRow + cosX14[px] * sRow);
      const wave = 9 * (sinY3 * cosSinX[px] + cosY3 * sinSinX[px]);
      bytes[i] = 128 + grit + seam + shakes[rowBase + ((joint >> 4) & 7)] - jGap;
      bytes[i + 1] = 128 + board + grit * .35 + grain + wave + plankGap;
      bytes[i + 2] = 128 + grit + seam06 + tileX[px];
      bytes[i + 3] = 128 + grit + sinYPi16x8 * sinXPi32[px];
    }
  }
  const map = new THREE.DataTexture(bytes, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return (cachedHouseMap = map);
}

const beam = 0x68412e, dark = 0x422d25, cream = 0xfff1ce;
const sides = [-1, 1];
type Point = [number, number, number];
type Lamp = { room: number; brightness: number; dusk: number };

// Build in world units, with the entrance facing +Z. Each wall can be
// detailed face-on by turning the work through a quarter turn. All parts,
// including the emissive panes, end up in one indexed draw per home.
function model(accent: number, stone: number, lamp: Lamp) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const uvs: number[] = [], panes: number[] = [], finishes: number[] = [];
  const windows: { x: number; y: number; heading: number; pane: number; end: number }[] = [];
  const tint = new THREE.Color();
  let cos = 1, sin = 0, heading = 0;
  function turn(quarter: number) {
    heading = quarter;
    cos = Math.round(Math.cos(quarter * Math.PI / 2));
    sin = Math.round(Math.sin(quarter * Math.PI / 2));
  }
  function face(color: number, finish: number, a: Point, b: Point, c: Point, d?: Point) {
    const start = positions.length / 3;
    tint.setHex(color);
    const width = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const points = d ? [a, b, c, d] : [a, b, c];
    for (const [i, [x, y, z]] of points.entries()) {
      positions.push(cos * x + sin * z, y, cos * z - sin * x);
      const glass = finish === Glass;
      // Bounce light on the shaded walls, fading below the sill. The
      // valley shadow map is too coarse for the underside of a window.
      const shade = glass ? (i < 2 ? .45 : 1.8) : 1.25 + .26 * Math.min(y, 1);
      colors.push(tint.r * shade, tint.g * shade, tint.b * shade);
      panes.push(glass ? 1 : 0, 0);
      for (let k = 1; k <= 4; k++) finishes.push(k === finish ? 1.65 : 0);
      const dx = x - a[0], dy = y - a[1], dz = z - a[2];
      const u = (dx * (b[0] - a[0]) + dy * (b[1] - a[1]) + dz * (b[2] - a[2])) / width;
      uvs.push(u * .75, Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - u * u)) * .75);
    }
    indices.push(start, start + 1, start + 2);
    if (d) indices.push(start, start + 2, start + 3);
  }

  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, finish = Plain, slope = 0) {
    const l = x - w / 2, r = x + w / 2, f = z + d / 2, b = z - d / 2;
    const low = y - h / 2 - slope * d / 2, high = y - h / 2 + slope * d / 2;
    const a: Point = [l, low, f], e: Point = [l, low + h, f];
    const p: Point = [r, low, f], q: Point = [r, low + h, f];
    const u: Point = [l, high, b], v: Point = [l, high + h, b];
    const j: Point = [r, high, b], k: Point = [r, high + h, b];
    face(color, finish, a, p, q, e);
    face(color, finish, j, u, v, k);
    face(color, finish, p, j, k, q);
    face(color, finish, u, a, e, v);
    face(color, finish, e, q, k, v);
    face(color, finish, u, j, p, a);
  }

  const foot = { width: 0, depth: 0 };
  function base(w: number, d: number, top: number, wall: number, finish = Plaster) {
    foot.width = w;
    foot.depth = d;
    // A recessed mortar bed with wider courses below the sill. The slope
    // reveals only the downhill blocks on a bank, or just the cap on a pad.
    box(0, -.75, 0, w + .035, 1.8, d + .035, 0x65574a, Shingle);
    for (let i = 0; i < 3; i++) {
      const spread = i === 0 ? .12 : .075 + .02 * i;
      box(0, .076 - i * .19, 0, w + spread, .175, d + spread, stone, Shingle);
    }
    box(0, (top + .15) / 2, 0, w, top - .15, d, wall, finish);
  }

  function window(x: number, y: number, z: number, w: number, h: number, shutters = false) {
    box(x, y, z + .012, w + .09, h + .085, .055, dark);
    const l = x - w / 2, r = x + w / 2, b = y - h / 2, t = y + h / 2, front = z + .042;
    const pane = panes.length;
    face(0x477480, Glass, [l, b, front], [r, b, front], [r, t, front], [l, t, front]);
    box(x, y, z + .05, .025, h, .025, cream);
    box(x, y - h / 2 - .035, z + .055, w + .15, .055, .105, cream);
    // Leave the small attic light above the chalet balcony dark.
    if (h > .2) windows.push({ x, y, heading, pane, end: panes.length });
    if (shutters) for (const s of sides) box(x + s * (w / 2 + .12), y, z + .03, .14, h + .06, .06, accent, Timber);
  }
  const threshold = { x: 0, z: 0 };
  function door(x: number, z: number, paint = accent, porch = .31) {
    threshold.x = x;
    threshold.z = z + porch;
    box(x, .49, z + .025, .49, .82, .08, dark);
    box(x, .49, z + .072, .37, .72, .035, paint, Timber);
    box(x + .115, .49, z + .105, .04, .045, .045, 0xe6b062);
    box(x, -.69, z + .15, .62, 1.68, .32, stone, Shingle);
  }
  const flue = new THREE.Vector3();
  function chimney(x: number, z: number, top: number, color = cream) {
    flue.set(cos * x + sin * z, top + .0475, cos * z - sin * x);
    box(x, top - .47, z, .25, .86, .29, color, Plaster);
    box(x, top - .04, z, .34, .09, .37, dark);
    box(x, top + .025, z, .23, .045, .25, 0x302727);
  }

  // Ridge runs along X. A short hip at each end clips the farmhouse peak.
  function roof(length: number, span: number, eave: number, rise: number, wallEnd: number,
    gable: number, covering: number, finish: number, clip = 0) {
    const axis = heading, peak = eave + rise, ridge = length - clip;
    for (const s of sides) {
      turn(axis + (s === 1 ? 0 : 2));
      const a: Point = [-length, eave, span], b: Point = [length, eave, span];
      const c: Point = [ridge, peak, 0], d: Point = [-ridge, peak, 0];
      face(covering, finish, a, b, c, d);
      face(dark, Plain, d, c, b, a);
      box(0, eave - .055, span, length * 2 + .035, .12, .075, beam);
      turn(axis + s);
      face(gable, Timber, [-span, eave, wallEnd], [span, eave, wallEnd], [0, peak, wallEnd]);
      if (clip) {
        face(covering, finish, [-span, eave, length], [span, eave, length], [0, peak, ridge]);
        face(dark, Plain, [span, eave, length], [-span, eave, length], [0, peak, ridge]);
        box(0, eave - .055, length, span * 2, .12, .075, beam);
      }
      // Projecting bargeboards along the exposed roof ends.
      if (!clip) {
        turn(axis);
        for (const sign of sides) {
          box(s * length, peak - rise / 2 - .05, sign * span / 2, .075, .125, span, beam, Timber, sign * rise / span);
        }
      }
    }
    turn(axis);
    // Close the eaves below the triangular ends, including the overhang.
    box(0, eave, 0, wallEnd * 2, .045, span * 2, beam, Timber);
    box(0, peak, 0, ridge * 2 + .06, .09, .13, covering, finish);
    turn(0);
  }

  function geometry() {
    // Choose a real front room, then its nearest side window on the same
    // floor. A side wall's local X runs toward the back on the right.
    const front = windows.filter(w => w.heading === 0);
    const room = front[Math.floor(lamp.room * front.length)];
    const side = Math.sign(room.x);
    const adjacent = side && windows.filter(w => w.heading === side && Math.abs(w.y - room.y) < .2)
      .sort((a, b) => side * (a.x - b.x))[0];
    function lightWindow({ pane, end }: typeof room, glow: number) {
      // The first channel is the flood mask. Grade the second from a
      // warm lower corner to cooler glass, with a trace on sash and sill.
      const corners = [1, .8, .2, .32];
      for (let i = pane; i < end; i += 2) {
        panes[i + 1] = glow * (corners[(i - pane) / 2] ?? .09);
      }
    }
    lightWindow(room, lamp.brightness);
    if (adjacent) lightWindow(adjacent, lamp.brightness * .68);

    const shape = new THREE.BufferGeometry();
    shape.setIndex(indices);
    shape.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    shape.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    shape.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    shape.setAttribute("pane", new THREE.Float32BufferAttribute(panes, 2));
    shape.setAttribute("finish", new THREE.Float32BufferAttribute(finishes, 4));
    shape.computeVertexNormals();
    return shape;
  }
  return { turn, box, face, base, window, door, chimney, flue, roof, geometry, threshold, foot, indexCount: () => indices.length };
}

type House = ReturnType<typeof model>;

// The gallery stands out against limewash. Timber cheeks carry the roof
// past the balcony, so the end of the ridge faces the valley.
function chalet({ base, box, face, turn, window, door, roof, chimney }: House, second: boolean) {
  const wood = second ? 0xa4623c : 0x8c4f32;
  base(2.28, 1.82, .94, cream);
  box(0, 1.25, 0, 2.34, .64, 1.88, wood, Timber);
  door(0, .91);
  for (const s of sides) {
    window(s * .74, .61, .91, .32, .34, true);
    window(s * .56, 1.3, .94, .46, .37);
    box(s * .99, .89, 1.08, .1, .15, .52, dark);
    box(s * 1.12, 1.61, 1.14, .1, .12, .5, beam);
    // Small troughs of geraniums outside the rail.
    box(s * .66, 1.14, 1.4, .73, .11, .13, 0xb56940);
    box(s * .66, 1.22, 1.4, .68, .085, .12, 0x537033);
    for (let j = -3; j <= 3; j++) {
      const x = s * .66 + j * .092, y = 1.25 + .026 * Math.sin(j * 2 + s);
      const colour = second ? 0xffbc53 : (j % 2 ? 0xde351c : 0xff6742);
      const tip: Point = [x + .01, y + .07, 1.41];
      const bud: Point[] = [[x - .066, y, 1.44], [x, y - .037, 1.49], [x + .063, y, 1.44], [x, y, 1.36]];
      for (let k = 0; k < 4; k++) face(colour, Plain, bud[k], bud[(k + 1) % 4], tip);
    }
    turn(s);
    for (const x of [-.43, .43]) {
      window(x, .61, 1.14, .32, .35);
      window(x, 1.28, 1.17, .32, .33);
    }
    turn(0);
  }
  box(0, .96, 1.11, 2.36, .09, .5, beam);
  box(0, 1.22, 1.33, 2.39, .065, .09, 0xcb8750);
  for (let i = -7; i <= 7; i++) box(i * .154, 1.1, 1.33, .098, .22, .055, wood);
  turn(2);
  for (const x of [-.62, .62]) window(x, .6, .91, .39, .38, true);
  window(0, 1.31, .94, .55, .36);
  turn(1);
  roof(1.4, 1.51, 1.56, .65, .94, wood, second ? 0x995341 : 0x804435, Shingle);
  box(0, 1.65, .97, 2.02, .07, .09, 0xc18b5a);
  window(0, 1.86, .94, .27, .19);
  chimney(second ? -.69 : .69, -.39, 2.4);
}

function farmhouse({ base, box, door, turn, window, roof, chimney }: House, second: boolean) {
  base(2.46, 1.84, 1.19, second ? 0xf0d7ae : cream);
  door(0, .92, beam);
  for (const s of sides) {
    turn(s);
    window(0, .66, 1.23, .5, .42, true);
    window(0, 1.43, 1.23, .29, .22);
    turn(s + 1);
    for (const x of [-.78, .78]) window(x, .64, .92, .38, .42, true);
    box(0, 1.07, .95, 2.54, .11, .13, beam);
  }
  turn(0);
  box(0, .99, 1.13, .84, .085, .53, beam, Timber, .23);
  roof(1.62, 1.18, 1.19, .86, 1.23, 0xa7683e, second ? 0xab5031 : 0xbf633f, Shingle, .38);
  chimney(second ? .78 : -.78, -.32, 2.22);
}

function herdersHut({ base, box, turn, window, door, roof, chimney }: House, second: boolean) {
  base(1.95, 2.04, 1.09, second ? 0xc4b49f : 0xd6c9b0, Shingle);
  door(-.42, 1.02, beam);
  window(.47, .63, 1.02, .36, .37, true);
  for (const s of sides) {
    turn(s);
    if (s < 0) window(.04, .61, .975, .5, .4, true);
    turn(s + 1);
    window(0, 1.42, 1.02, .32, .29);
    box(0, 1.09, 1.04, 1.99, .09, .13, beam);
  }
  turn(2);
  window(0, .64, 1.02, .55, .39, true);
  turn(1);
  roof(1.27, 1.25, 1.09, .98, 1.02, 0x915934, second ? 0x8f8d86 : 0x637488, Shingle);
  // A low woodshed tucked against the long wall.
  box(1.2, -.43, 0, .47, 2.24, 1.33, beam, Timber);
  turn(1);
  box(0, .77, 1.25, 1.56, .095, .62, 0x7b7770, Shingle, .41);
  turn(0);
  chimney(-.49, -.48, 2.13, 0xc6b6a2);
}

// An offset upper room and continuous parapets give two readable terraces.
function adobe({ base, box, face, turn, window, door, chimney }: House, second: boolean) {
  const earth = second ? 0xe3a971 : 0xeac08a;
  function terrace(x: number, z: number, w: number, d: number, y: number) {
    // Roll the stucco over the edge of each parapet.
    box(x, y, z, w - .16, .06, d - .16, 0xb48058, Plaster);
    function rim(inset: number, height: number): Point[] {
      const a = w / 2 - inset, b = d / 2 - inset;
      return [[x - a, y + height, z + b], [x + a, y + height, z + b],
        [x + a, y + height, z - b], [x - a, y + height, z - b]];
    }
    const rings = [rim(0, -.025), rim(0, .12), rim(.036, .16), rim(.094, .16), rim(.13, .12), rim(.13, 0)];
    for (let i = 1; i < rings.length; i++) for (let j = 0; j < 4; j++) {
      const a = rings[i - 1], b = rings[i], k = (j + 1) % 4;
      face(earth, Plaster, a[j], a[k], b[k], b[j]);
    }
    // Round ends of the vigas exposed through both walls.
    for (let i = -2; i <= 2; i++) {
      const cx = x + i * w / 5, cy = y - .105;
      const end = (j: number, s: number): Point => [cx + .055 * Math.cos(j * Math.PI / 3),
        cy + .055 * Math.sin(j * Math.PI / 3), z + s * (d / 2 + .125)];
      for (let j = 0; j < 6; j++) {
        face(dark, Plain, end(j, -1), end(j + 1, -1), end(j + 1, 1), end(j, 1));
        for (const s of sides) face(beam, Plain, [cx, cy, end(j, s)[2]], end(j, s), end(j + s, s));
      }
    }
  }
  base(2.58, 1.96, 1.165, earth);
  terrace(0, 0, 2.58, 1.96, 1.19);
  const x = second ? .41 : -.41;
  box(x, 1.565, -.19, 1.42, .74, 1.25, earth, Plaster);
  terrace(x, -.19, 1.42, 1.25, 1.96);
  window(x, 1.56, .435, .41, .3);
  chimney(x, -.52, 2.34, earth);
  door(0, .98);
  for (const s of sides) {
    window(s * .79, .64, .98, .41, .4);
    turn(s);
    window(0, .66, 1.29, .47, .38);
    window(.19 * s, 1.55, .71 + s * x, .28, .28);
    turn(2);
    window(s * .67, .64, .98, .37, .37);
    turn(0);
  }
}

function casita({ base, box, face, turn, window, door, roof, chimney }: House, second: boolean) {
  const wall = second ? 0xffe3ae : 0xfff5d8;
  const clay = second ? 0xd76e3e : 0xc45431;
  base(2.54, 1.68, 1.37, wall);
  roof(1.41, 1.03, 1.37, .46, 1.27, wall, clay, Tile);
  door(0, .84, undefined, .57);
  for (const s of sides) {
    window(s * .74, .59, .84, .34, .37);
    turn(s);
    window(0, .68, 1.27, .49, .45, true);
    turn(2);
    window(s * .63, .65, .84, .45, .4);
    turn(0);
  }
  chimney(second ? -.93 : .93, -.29, 2.06, wall);
  // Three open arches, with a shaded soffit visible from below.
  box(0, 1.18, 1.11, 2.68, .09, .66, clay, Tile, .27);
  box(0, -.75, 1.12, 2.55, 1.78, .58, 0xb87850, Plaster);
  for (const x of [-1.17, -.39, .39, 1.17]) {
    box(x, .59, 1.29, .14, 1.04, .15, wall, Plaster);
    box(x, .715, 1.29, .19, .08, .19, 0xffdb9f);
  }
  for (const x of [-.78, 0, .78]) {
    const arc = (i: number, z: number): Point => [x - .32 * Math.cos(i * Math.PI / 8), .74 + .29 * Math.sin(i * Math.PI / 8), z];
    for (let i = 0; i < 8; i++) {
      const a = arc(i, 1.365), b = arc(i + 1, 1.365), c = arc(i + 1, 1.215), d = arc(i, 1.215);
      face(wall, Plaster, a, b, [b[0], 1.11, b[2]], [a[0], 1.11, a[2]]);
      face(wall, Plaster, c, d, [d[0], 1.11, d[2]], [c[0], 1.11, c[2]]);
      face(0xcfaa7c, Plaster, a, d, c, b);
    }
  }
}

function ranch({ base, box, turn, window, door, roof, chimney }: House, second: boolean) {
  const siding = second ? 0xf1cd88 : 0xc48450;
  const iron = second ? 0x955546 : 0x6b858b;
  base(2.58, 1.65, 1.34, siding, Timber);
  roof(1.42, 1.01, 1.34, .48, 1.29, siding, iron, Plaster);
  door(0, .825, undefined, .505);
  for (const s of sides) {
    window(s * .76, .66, .825, .4, .52);
    turn(s);
    window(0, .68, 1.29, .38, .48, true);
    turn(2);
    window(s * .67, .65, .825, .39, .47);
    turn(0);
    box(s * 1.26, .77, .82, .09, 1.19, .1, cream);
    box(s * 1.26, .77, -.82, .09, 1.19, .1, cream);
  }
  // Full-width stoop and standing seams catch the low sun.
  box(0, -.72, 1.065, 2.55, 1.77, .53, beam, Timber);
  box(0, 1.14, 1.135, 2.77, .085, .67, iron, Plaster, .32);
  for (const x of [-1.19, -.39, .39, 1.19]) {
    box(x, .6, 1.28, .08, .95, .08, cream);
    box(x, .97, 1.28, .19, .1, .1, cream);
  }
  for (let i = -4; i <= 4; i++) for (const s of sides) {
    box(i * .305, 1.59, s * .505, .027, .034, 1.01, second ? 0xca8664 : 0xabb8b5, Plain, s * .48 / 1.01);
  }
  chimney(second ? .99 : -.99, -.37, 2.08, 0x995a43);
}

// Short lengths of split wood, stacked on a dry plinth beneath the eaves.
// The cut faces point outwards, so the pile reads even in deep shade.
function firewood({ box, face }: House, x: number, z: number, rows: number) {
  box(x, -.7, z, .69, 1.61, .36, beam, Timber);
  for (let row = 0; row < rows; row++) {
    const count = 5 - row;
    for (let i = 0; i < count; i++) {
      const cx = x + (i - (count - 1) / 2) * .128, y = .17 + row * .108;
      const front = z + .16 + .022 * Math.sin(i * 4 + row);
      const end = (j: number, depth: number): Point => [cx + .071 * Math.cos(j * Math.PI / 3),
        y + .07 * Math.sin(j * Math.PI / 3), depth];
      const cut = (i + row) % 2 ? 0xe4ae73 : 0xc68b58;
      face(cut, Plain, end(0, front), end(1, front), end(2, front), end(3, front));
      face(cut, Plain, end(3, front), end(4, front), end(5, front), end(0, front));
      for (let j = 0; j < 6; j++) face(dark, Timber,
        end(j, z - .16), end(j + 1, z - .16), end(j + 1, front), end(j, front));
    }
  }
}

// Wheel-thrown clay, with a rolled lip and a rosette of folded leaves.
function planter({ face }: House, x: number, y: number, z: number, size: number, clay: number) {
  const point = (angle: number, r: number, h: number): Point =>
    [x + size * r * Math.cos(angle), y + size * h, z - size * r * Math.sin(angle)];
  const profile = [[.1, 0], [.165, .18], [.14, .24], [.17, .255], [.17, .29], [.125, .29]];
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5, b = (i + 1) * Math.PI / 5;
    for (let j = 1; j < profile.length; j++) {
      const [r, h] = profile[j - 1], [s, k] = profile[j];
      face(j === 3 ? 0xe8aa73 : clay, Plaster, point(a, r, h), point(b, r, h), point(b, s, k), point(a, s, k));
    }
    face(dark, Plain, point(a, .125, .29), point(b, .125, .29), [x, y + size * .28, z]);
    const angle = i * 2.4, tip = point(angle, .3 - .026 * i, .4 + .032 * i);
    const heart = point(angle, .03, .26), fold = point(angle, .113, .365);
    for (const s of sides) {
      const edge = point(angle + s * .56, .1, .39);
      const green = s < 0 ? 0x567962 : 0x89a073;
      face(green, Plain, heart, edge, tip, fold);
      face(green, Plain, fold, tip, edge, heart);
    }
  }
}

type Ground = (x: number, z: number) => number;

// Build outwards from the doorstep. Keep low paving under the sandbags
// and leave the opposite side open to the river and the player's tools.
function yard(house: House, ground: Ground, basin: boolean, fence: boolean, side: number, random: () => number) {
  const { face, box, turn, threshold, indexCount } = house;
  const walk = [threshold];
  type Anchor = { x: number; z: number; y: number };
  const sections: { start: number; end: number; roots: Anchor[]; hidden: boolean }[] = [];
  let roots: Anchor[] = [];
  function section(start: number) {
    if (indexCount() > start) sections.push({ start, end: indexCount(), roots, hidden: false });
    roots = [];
  }
  function anchor(x: number, z: number, y = ground(x, z)) {
    roots.push({ x, z, y });
    return y;
  }

  const colours = basin ? [0xbf9469, 0xb68260, 0xceaa82] : [0x9d9988, 0xa9a699, 0x888b83];
  const count = (basin ? 3 : 4) + Math.round(random());
  let x = threshold.x, z = threshold.z;
  for (let i = 0; i < count; i++) {
    const start = indexCount();
    const d = .13 + random() * .052, w = .27 + random() * .05 - .019 * i;
    z += d;
    x += side * (.02 + .017 * i) + (random() - .5) * .06;
    const center = ground(x, z);
    if (Math.abs(center) > 1.05 || (i && Math.abs(center - ground(x, z - .36)) > .26)) break;
    anchor(x, z, center);
    walk.push({ x, z });
    const tint = colours[Math.floor(random() * colours.length)];
    const corners = [[-1, .5], [-.67, 1], [.78, .9], [1, -.42], [.6, -1], [-.91, -.92]];
    const top: Point[] = corners.map(([dx, dz]) => {
      const px = x + w * dx * (.78 + random() * .27), pz = z + d * dz * (.75 + random() * .3);
      return [px, anchor(px, pz) + .024, pz];
    });
    for (let j = 0; j < top.length; j++) {
      const a = top[j], b = top[(j + 1) % top.length];
      face(tint, Plaster, a, b, [x, center + .042, z]);
      face(0x8b7258, Plaster, a, [a[0], a[1] - .115, a[2]], [b[0], b[1] - .115, b[2]], b);
    }
    section(start);
    z += d + .04 + .018 * i;
  }

  // A few sheltered pockets where the mower or sweep misses the foot
  // of the wall. Keep the walk open and the outer bank free for earthworks.
  function pocket(cx: number, cz: number, size: number) {
    if (Math.abs(ground(cx, cz)) > .82) return;
    const start = indexCount();
    for (let i = 0; i < 4; i++) {
      const x = cx + (random() - .5) * .63 * size;
      const z = cz + (random() - .5) * .43 * size;
      const y = anchor(x, z);
      const r = (.08 + .11 * random()) * size;
      const edge = (j: number, w: number, h: number): Point =>
        [x + Math.cos(j * Math.PI * .4) * r * w, y + h, z - Math.sin(j * Math.PI * .4) * r * w * .8];
      const tint = colours[Math.floor(random() * colours.length)];
      for (let j = 0; j < 5; j++) {
        const a = edge(j, .8, r * .4), b = edge(j+1, .8, r * .4);
        face(tint, Plaster, edge(j, 1, -r), edge(j+1, 1, -r), b, a);
        face(tint, Plaster, a, b, [x + r*.24, y + r*.65, z]);
      }
    }
    // Broad, folded sage leaves in the Basin. Finer meadow blades and a
    // few seed heads catch the sun under Alpine eaves.
    for (let i = 0; i < (basin ? 2 : 4); i++) {
      const x = cx + (random() - .5) * size * .72;
      const z = cz + (random() - .5) * size * .45;
      const y = anchor(x, z);
      const scale = size * (.56 + random() * .52);
      for (let j = 0; j < 8; j++) {
        const a = j * 2.4 + i, u = Math.cos(a), v = Math.sin(a);
        const width = scale * (basin ? .085 : .042);
        const h = scale * ((basin ? .2 : .12) + j * .033);
        const reach = scale * (10-j) * (basin ? .038 : .026);
        const tint = basin ? (j%2 ? 0x688063 : 0x92a17d) : (j%2 ? 0x96a652 : 0x688443);
        const tip: Point = [x + u*reach, y + h, z + v*reach];
        const root: Point = [x, y-.075, z];
        for (const s of sides) {
          const fold: Point = [x + u*reach*.37 + s*v*width, y + h*.38, z + v*reach*.37 - s*u*width];
          face(tint, Plain, root, fold, tip);
          face(tint, Plain, tip, fold, root);
        }
        if (!basin && j === 7 && i%2) box(tip[0], tip[1], tip[2], .055, .05, .055, 0xf2cd72);
      }
    }
    section(start);
  }
  const corner = house.foot.width / 2;
  pocket(side * (corner + .32), .86, 1);
  pocket(-side * (corner + .27), .48 + random() * .72, .76);
  pocket(threshold.x - side * .77, 1.72 + .24 * random(), .64);
  pocket(side * (corner + .22), -.72, .57);

  // A short two-rail pasture fence or a single heavy hitching rail.
  // Keep it outside the sandbag circle, and skip steep sites.
  const fenceStart = indexCount();
  const supports = roots;
  if (fence) {
    const run = basin ? 1 : 2, z = 2.62, width = 1.38 / run;
    function line(sign: number) {
      const posts = Array.from({ length: run + 1 }, (_, i) => {
        const x = sign * (.8 + i * width);
        return { x, y: ground(x, z) };
      });
      const slope = Math.max(...posts.slice(1).map((p, i) => Math.abs(p.y - posts[i].y) / width));
      return { posts, slope };
    }
    const preferred = line(side), alternate = line(-side);
    const { posts, slope } = preferred.slope < alternate.slope + .04 ? preferred : alternate;
    if (slope < .53 && posts.every(p => Math.abs(p.y) < 1)) {
      const timber = basin ? 0x895932 : 0xa47a52;
      for (const p of posts) supports.push({ ...p, z });
      // A longer middle post bridges a dip without kinking both rails.
      if (run === 2) {
        const mid = (posts[0].y + posts[2].y) / 2;
        posts[1].y += THREE.MathUtils.clamp(mid - posts[1].y, -.05, .125);
      }
      turn(1);
      for (const [i, p] of posts.entries()) {
        box(-z, p.y + .12, p.x, .115, .68 + random() * .05, .115, timber, Timber);
        if (!i) continue;
        const q = posts[i - 1];
        for (const h of basin ? [.36] : [.15, .34]) {
          box(-z, (p.y + q.y) / 2 + h, (q.x + p.x) / 2, .086, basin ? .1 : .067,
            width, timber, Timber, (q.y - p.y) / (p.x - q.x));
        }
      }
      turn(0);
    }
  }
  section(fenceStart);
  const shape = house.geometry();
  const index = shape.getIndex()!;
  const first = sections[0]?.start ?? index.count;
  const original = index.array.slice(first);
  // Only remove an unsupported detail. A later restoration of the ground
  // brings it back without rebuilding the home or adding another draw.
  const disturbed = (p: Anchor) => Math.abs(ground(p.x, p.z) - p.y) > .065;
  function reseat() {
    for (const part of sections) {
      const hidden = part.roots.some(disturbed);
      if (hidden === part.hidden) continue;
      part.hidden = hidden;
      if (hidden) index.array.fill(0, part.start, part.end);
      else index.array.set(original.subarray(part.start - first, part.end - first), part.start);
      index.needsUpdate = true;
    }
  }
  return { shape, yardStart: first, reseat, flue: house.flue, foot: house.foot, walk, supports };
}

export function village(seed: number, basin: boolean) {
  const designs = basin ? [adobe, casita, ranch] : [chalet, farmhouse, herdersHut];
  const paints = basin ? [0x328887, 0x407384, 0x4c9386] : [0x3b6a56, 0x994336, 0x47747a];
  // Shuffle independent of the simulation. The second pass starts on a
  // different design, and gives each repeat different paint and trim.
  const random = seededRandom(Math.imul(seed, 0x9e3779b1) ^ 0xeda184);
  for (let i = designs.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [designs[i], designs[j]] = [designs[j], designs[i]];
  }
  const offset = Math.floor(random() * 3);
  const order = random() < .5 ? [0, 1, 2, 1, 0] : [0, 1, 2, 0, 1];
  // Stagger the households across the range from a shower to a full storm.
  const lamps = order.map((_, id) => ({
    dusk: .32 + .09 * ((2 * id + offset) % order.length + random()),
    brightness: .72 + .28 * random(),
    room: random(),
  }));
  return (id: number, ground: Ground) => {
    const repeat = id >= 3;
    const index = order[id];
    const design = designs[index];
    const paint = paints[(offset + index + Number(repeat)) % 3];
    const house = model(paint, basin ? 0xbc815c : 0x938576, lamps[id]);
    design(house, repeat);
    const details = seededRandom(Math.imul(seed, 0x85ebca6b) ^ (id + 1) * 73991);
    const side = details() < .5 ? -1 : 1;
    if (design === chalet) firewood(house, .71 * side, 1.12, 2);
    if (design === herdersHut) firewood(house, .49, 1.22, 3);
    if (design === casita) planter(house, .77 * side, .14, 1.16, repeat ? .96 : 1.1, repeat ? 0x538e82 : 0xbc5733);
    if (design === adobe) {
      house.box(.78 * side, -.69, 1.21, .52, 1.66, .45, 0xbd875e, Plaster);
      planter(house, .78 * side, .14, 1.21, repeat ? 1 : 1.16, repeat ? 0xc77644 : 0xaf5232);
    }
    const site = yard(house, ground, basin, design === farmhouse || design === ranch, side, details);
    site.shape.name = design.name;
    return { ...site, dusk: lamps[id].dusk };
  };
}
