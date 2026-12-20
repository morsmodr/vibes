import { detailed, mode } from "./studyMode.ts";
import { habitat, surfaces } from "./topsoil.ts";
import { occlusion } from "./studyMode.ts";
import { rockSurface, debris } from "./strata.ts";
import { basin, key } from "./place.ts";
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cross, dFdx, dFdy, dot, float, Fn, length, mix, normalWorldGeometry, normalize, positionWorld, smoothstep, texture, transformNormalToView, uv, varying, vec2, vec3 } from "three/tsl";
import { field, groundLight, storm } from "./atmosphere.ts";
import { fractures } from "./stone.ts";

const sectionHeight = 64;

// Sandstone in section. Linear colour above each contact, with the
// outward slope of the lip and the recess below it packed into alpha.
function sandstoneSection() {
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
    const transition = THREE.MathUtils.smoothstep(offset, -0.22, 0.32);
    const rim = Math.exp(-((offset - 0.22) ** 2) / 0.09);
    const notch = Math.exp(-((offset + 0.41) ** 2) / 0.17);
    for (let k = 1; k <= 3; k++) {
      const tone = THREE.MathUtils.lerp(beds[j - 1][k], beds[j][k], transition);
      pixels[i * 4 + k - 1] = 255 * tone * (1 + 0.29 * rim - 0.38 * notch);
    }
    pixels[i * 4 + 3] = 128 + 108 * rim - 91 * notch;
  }
  const map = new THREE.DataTexture(pixels, size, 1);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

// Startup compiles the dry grid before relief adds these attributes.
// Resolve them per geometry so the preview uses neutral values and
// the playable mesh uses the full weathering data.
function reliefAttribute(name: "exposure" | "shoulder") {
  return Fn(builder => builder.geometry.hasAttribute(name) ? attribute(name, "float") : float(0))();
}

// Shading only. The surface used for picking and flow stays at the simulated height.
export function ground(wet: THREE.Node<"float">, shore: THREE.Node<"float">, beyond?: THREE.Node<"float">, contact?: THREE.Node<"float">) {
  const p = positionWorld, n = normalWorldGeometry;
  const close = smoothstep(145, 520, length(p.sub(cameraPosition))).oneMinus();
  const exposure = reliefAttribute("exposure");
  const turf = attribute("color", "vec3");
  // One broad displacement across the entire catchment. Rotate the
  // finer layers independently so their repeat axes never line up.
  const axis = vec2(p.x.mul(0.8).sub(p.z.mul(0.6)), p.x.mul(0.6).add(p.z.mul(0.8)));
  const basinUV = axis.mul(0.0024).add(vec2((key % 97) / 97, (key % 31) / 31));
  // Filter out cell-scale jitter before interpolating the warp. The same
  // two world-space samples drive the broad tint, soil grain and rock.
  const valley = varying(vec2(texture(field, basinUV).level(float(1)).r,
    texture(field, p.xz.mul(0.0031)).level(float(1)).r).sub(0.5));
  const wash = valley.x, spur = valley.y;
  const reach = p.xz.add(valley.mul(17));
  const reliefMap = texture(field, reach.mul(0.0127).add(p.y.mul(0.009)));
  const noise = reliefMap.r.sub(0.5);
  const plane = reach.add(vec2(noise, noise.mul(-0.71)).mul(2.42));
  const grain = texture(field, plane.mul(0.0161).add(p.y.mul(0.009))).a.sub(0.5);
  const weights = n.mul(n);
  const fold = p.y.add(p.x.mul(0.086)).sub(p.z.mul(0.033))
    .add(wash.mul(3.4)).add(noise.mul(0.87)).add(grain.mul(0.22));
  // Weight each projection by the squared normal. Read the finer rubble
  // from above only, where it settles on benches and in the channel.
  const top = texture(fractures, plane.mul(0.034));
  // Vertical joints through the bedding. Use wider, tilted slabs on
  // the high divide, narrower, nearly plumb splits in sandstone.
  const cliff = p.xz.add(valley.mul(5)).add(noise.mul(0.91)).add(p.y.mul(basin ? 0.026 : 0.41));
  const wall = fold.mul(basin ? 0.0078 : 0.005);
  const side = texture(fractures, vec2(cliff.y.mul(0.013), wall));
  const face = texture(fractures, vec2(cliff.x.mul(0.013), wall));
  const slab = top.mul(weights.y).add(side.mul(weights.x)).add(face.mul(weights.z));
  // One filtered sample supplies both grit on rock and loose river shingle.
  const chip = texture(fractures, axis.add(valley.mul(16)).mul(0.163).add(vec2(noise, grain).mul(0.36)));
  const patch = noise.mul(0.44).add(grain.mul(0.26)).add(slab.a.sub(0.5).mul(0.09));
  // Keep the outer rock and the edge shared with the range untouched.
  const border = uv().sub(0.5).abs();
  const dry = beyond ? float(0) : varying(smoothstep(0.433, 0.5, border.x.max(border.y)).oneMinus())
    .mul(wet.max(shore).oneMinus()).mul(smoothstep(1.8, 4, p.y));
  const profile = beyond ? float(0) : reliefAttribute("shoulder");
  // Dry shoulders shed soil. Sheltered hollows carry meadow farther
  // up the same grade, so neighbouring slopes need not all end in rock.
  const hills = dry.mul(smoothstep(12, 28, p.y.add(profile.mul(5))).oneMinus());
  const shelter = exposure.mul(-0.36).sub(profile.mul(0.88)).add(wash.mul(1.13)).add(spur.mul(0.8));
  const meadow = basin ? float(0) : hills.mul(smoothstep(0.63, 0.98, n.y.add(shelter.mul(0.27))));
  const rock = smoothstep(0.048, 0.145, n.y.oneMinus()
    .add(patch.mul(smoothstep(0.005, 0.086, n.y.oneMinus()).mul(0.81).add(0.19))))
    .mul(smoothstep(31, 46, p.y).oneMinus()).mul(close.mul(0.65).add(0.35)).mul(meadow.mul(-0.91).add(1));
  // Uneven bedding with occasional pale ledges, interrupted by vertical joints.
  const bedding = texture(field, vec2(axis.x.mul(basin ? 0.0061 : 0.017).add(grain.mul(0.062)), fold.mul(0.051).add(spur.mul(0.29))));
  const seam = bedding.r;
  const ledge = smoothstep(0.57, 0.69, seam).mul(smoothstep(0.01, 0.47, wash.add(0.28)));
  const mineral = slab.a.mul(basin ? 0.29 : 0.54).add(seam.mul(basin ? 0.78 : 0.53)).add(grain.mul(0.86)).sub(0.13).clamp();
  const beds = mix(basin ? vec3(0.077, 0.034, 0.034) : vec3(0.044, 0.053, 0.063),
    basin ? vec3(0.65, 0.228, 0.133) : vec3(0.409, 0.386, 0.31), mineral);
  const strata = mix(beds, basin ? vec3(0.72, 0.49, 0.35) : vec3(0.48, 0.45, 0.41), ledge.mul(0.81));
  const relief = slab.b.mul(1.06).add(chip.b.mul(0.84)).sub(0.293).max(0.09);
  const stone = strata.mul(mix(float(1), relief, close)).mul(storm.mul(-0.36).add(1));

  // Reuse the broken shingle for the wet margin and the dry benches.
  const deposit = smoothstep(-0.13, 0.18, wash.sub(spur.mul(0.63)).add(noise).add(grain.mul(0.63)));
  const bar = smoothstep(0.038, 0.72, shore.add(grain.mul(0.66)).add(chip.a.sub(0.5).mul(0.31)))
    .mul(deposit.mul(0.43).add(0.57));
  const gritColor = mix(basin ? vec3(0.117, 0.072, 0.038) : vec3(0.102, 0.086, 0.066),
    basin ? vec3(0.53, 0.44, 0.35) : vec3(0.73, 0.68, 0.53),
    smoothstep(0.03, 0.92, chip.a.mul(0.54).add(noise).add(grain).add(deposit.mul(0.33)))).mul(chip.b.mul(1.78).sub(0.06).max(0.21));
  const sheltered = smoothstep(-0.17, 0.17, noise.add(wash).add(spur.mul(0.56)).add(n.x.mul(0.18)));
  const tint = mix(vec3(0.49, 0.698, 0.9), vec3(1.04, 0.944, 0.89), sheltered);
  // Let the finer texture follow soil exposure. Keep the cellular
  // pattern of the pebbles out of the continuous turf.
  const blades = beyond ? reliefMap : texture(field, axis.mul(vec2(0.036, 0.051)).add(valley.mul(0.53)).add(noise.mul(0.17)));
  const flecks = blades.a.sub(0.5).mul(0.82).add(grain.mul(0.59)).add(blades.r.sub(0.5).mul(0.46)).sub(0.036);
  const sward = vec3(0.152, 0.261, 0.094).mul(shelter.mul(-0.37).add(1.05).max(0.51));
  const grass = mix(turf, sward, meadow.mul(0.68)).mul(mix(vec3(1), tint.mul(flecks.add(1)), close));
  // Uneven sandy washes and raised gravel benches. Meander with the
  // local contours, keeping low silty fans away from the cliff faces.
  let bank = grass;
  if (basin) {
    const contour = wash.add(spur.mul(0.68)).add(noise.mul(0.54)).add(grain.mul(0.14))
      .sub(p.y.mul(0.027)).add(flecks.mul(0.053));
    const fan = smoothstep(0.02, 0.115, contour.add(0.082).abs()).oneMinus();
    const sandTone = vec3(0.57, 0.427, 0.315).mul(flecks.mul(0.42).add(1));
    // Washed sandstone collects where the cliff levels out.
    const apron = smoothstep(-0.12, 0.66, profile.negate().add(wash).add(noise.mul(0.54)))
      .mul(hills).mul(smoothstep(0.6, 0.92, n.y));
    const gravel = mix(vec3(0.28, 0.121, 0.068), vec3(0.76, 0.454, 0.253),
      smoothstep(-0.29, 0.19, contour.add(profile.mul(0.52)).add(0.29)));
    const bench = mix(mix(grass, sandTone, fan.mul(0.64).add(0.14)), gravel, apron.mul(0.77));
    const scrub = smoothstep(0.045, 0.63, shore.add(grain.mul(0.73)).add(noise.mul(0.34)));
    bank = mix(bench, vec3(0.061, 0.109, 0.065), scrub.mul(0.78));
  }
  // A damp fringe under the gravel, broken by the same grains as the bed.
  // It retreats with the soil's drying time after the river drops.
  const stain = smoothstep(0.008, 0.5, wet.add(grain.mul(0.32)).add(chip.a.sub(0.5).mul(0.18)))
    .mul(shore.max(wet)).mul(close);
  const soil = mix(bank, vec3(0.11, 0.071, 0.046), stain.mul(0.8));
  // Capillary darkening just above the moving waterline. Preserve
  // the pale dry ridge above it and the individual grains below.
  const damp = smoothstep(0.1, 0.84, shore.add(grain.mul(0.56))).mul(close);
  const shingle = gritColor.mul(damp.mul(-0.45).add(1.28).sub(stain.mul(0.22)));
  const sediment = mix(soil, shingle, bar.max(stain.mul(0.72)));
  let land = mix(sediment, stone, rock);

  // Project the slopes of the blended layers onto the local tangent plane.
  const a = top.rg.sub(0.5).mul(weights.y);
  const b = side.rg.sub(0.5).mul(weights.x);
  const c = face.rg.sub(0.5).mul(weights.z);
  const joint = vec3(a.x.add(c.x), b.y.add(c.y).mul(1.5), a.y.add(b.x));
  const grit = chip.rg.sub(0.5).mul(rock.mul(0.56).add(bar.mul(1.26)));
  const fine = grit.add(blades.gb.sub(0.5).mul(rock.oneMinus()).mul(0.31));
  // The rougher layer breaks up polished faces where they catch light.
  // Use the packed slopes to resolve fine relief within a grid triangle.
  const facet = vec3(chip.r, chip.b, chip.g).sub(vec3(0.5, 0.631, 0.5));
  const gradient = joint.mul(rock.mul(2.46)).add(facet.mul(rock.mul(0.98)))
    .add(vec3(fine.x, 0, fine.y));
  let detail = gradient.mul(close);
  if (beyond) {
    // As scree disappears into the distance, keep rock faces readable
    // with wider erosional cuts. Reuse the broad map's filtered slopes.
    const outer = smoothstep(3, 57, beyond);
    const grade = n.y.oneMinus();
    const gradeMask = smoothstep(0.04, 0.41, grade.add(grain.mul(0.27)));
    const gully = reliefMap.a.sub(0.5);
    const cleft = reliefMap.gb.sub(0.5);
    const outcrop = gradeMask.mul(0.54).add(gully.mul(1.19)).add(0.68);
    const ridge = basin ? mix(vec3(0.165, 0.048, 0.033), vec3(0.56, 0.23, 0.101), seam)
      : mix(vec3(0.046, 0.071, 0.097), vec3(0.32, 0.275, 0.224), mineral);
    const bed = mix(land, ridge, gradeMask.mul(0.81)).mul(outcrop);
    land = mix(land, bed, outer);
    detail = detail.add(vec3(cleft.x, gully, cleft.y).mul(outer.mul(gradeMask.mul(0.77).add(0.23))));
  }
  const scarp = smoothstep(6, 24, p.y).mul(smoothstep(0.05, 0.35, n.y.oneMinus()));
  const fissure = slab.b.sub(0.63);
  const ribs = vec3(c.x, b.y.add(c.y).mul(0.61), b.x);
  detail = detail.add(ribs.mul(scarp.mul(basin ? 2.25 : 3.2)));
  land = land.mul(fissure.mul(basin ? 1.68 : 2.17).clamp(-0.59, 0.58).mul(scarp).add(1));
  // The faces below a lip receive less sky. Talus tapers out at
  // the foot of the same recess, well clear of the active water.
  const weathered = smoothstep(4, 19, p.y).mul(shore.max(wet).oneMinus());
  const hollow = exposure.negate().max(0);
  const talus = smoothstep(0.12, 0.62, hollow.add(noise.mul(0.5)))
    .mul(smoothstep(0.36, 0.77, n.y)).mul(weathered);
  const rubble = basin ? vec3(0.51, 0.245, 0.125) : vec3(0.235, 0.226, 0.191);
  land = mix(land, rubble.mul(chip.b.mul(1.76)), talus.mul(0.49));
  land = land.mul(exposure.mul(weathered).mul(0.44).add(1));
  // Project narrow channels down the rock face. They interrupt the
  // broad mineral bands most where runoff has already cut a hollow.
  const crossSlope = p.x.mul(0.78).add(p.z.mul(0.63))
    .add(p.y.mul(basin ? 0.025 : 0.32)).add(wash.mul(9)).add(grain.mul(0.48));
  const runnel = texture(field, vec2(crossSlope.mul(0.026).add(spur.mul(0.15)),
    p.y.mul(0.005).add(noise.mul(0.25))));
  const channel = smoothstep(0.012, 0.11, runnel.r.sub(0.5).add(grain.mul(0.12)).abs()).oneMinus();
  const channels = channel.mul(0.63).add(runnel.a.mul(0.37));
  const recess = channels.add(hollow.mul(0.59)).sub(exposure.max(0).mul(0.27)).clamp();
  if (basin) {
    // Resistant beds leave a pale lip over a dark recess. Thin,
    // uneven breaks let the same seam continue around a corner.
    const band = texture(field, vec2(axis.x.mul(0.0019).add(noise.mul(0.05)),
      fold.mul(0.014).add(grain.mul(0.009))));
    const sandstone = smoothstep(0.37, 0.61, band.r.add(band.a.sub(0.5).mul(0.29)));
    const edge = band.b.sub(0.5).mul(3).clamp(-1, 1);
    const strength = dry.mul(smoothstep(37, 54, p.y).oneMinus());
    const exposed = scarp.mul(recess.mul(-0.74).add(1));
    const split = smoothstep(0.23, 0.87, recess.sub(profile.mul(0.42)).add(spur));
    const stratum = sandstone.mul(strength.mul(-0.47).add(1));
    const palette = mix(vec3(0.84, 0.75, 0.7), vec3(1.4, 1.59, 1.76), stratum);
    land = land.mul(mix(vec3(1), palette, exposed))
      .mul(edge.mul(0.46).mul(exposed).add(1))
      .mul(recess.mul(scarp).mul(-0.31).add(1));
    const faceWash = mix(vec3(1.1, 1.04, 0.97), vec3(0.56, 0.47, 0.54), split);
    land = land.mul(mix(vec3(1), faceWash, strength.mul(scarp)));
    let slope = edge.mul(exposed).mul(0.98);
    if (!beyond) {
      // Vertical joints break both the colour and the normal. The same
      // dip carries surviving fragments around bends and across the river.
      const fracture = wash.mul(0.69).add(spur.mul(0.85)).add(slab.a.sub(0.5).mul(0.49)).add(noise.mul(0.31));
      const joint = smoothstep(0.017, 0.14, fracture.abs()).oneMinus();
      const cut = split.mul(0.74).add(joint.mul(0.75)).sub(exposure.mul(0.21)).clamp();
      const bed = p.y.add(p.x.mul(0.051)).sub(p.z.mul(0.024)).sub(profile.mul(1.25))
        .add(wash.mul(1.1)).add(spur.mul(0.8)).add(noise.mul(0.93)).add(grain.mul(0.34)).sub(cut.mul(0.37));
      const section = texture(sandstoneSection(), vec2(bed.div(sectionHeight), 0.5));
      const amount = strength.mul(smoothstep(0.026, 0.28, n.y.oneMinus())).mul(smoothstep(6, 13, p.y))
        .mul(cut.mul(-0.93).add(1));
      const weather = relief.mul(exposure.mul(0.26).add(1)).mul(storm.mul(-0.36).add(1));
      const cap = smoothstep(31, 42, bed).mul(strength).mul(cut.oneMinus());
      land = mix(land, section.rgb.mul(weather), amount.mul(0.86))
        .mul(mix(vec3(1), vec3(1.21, 1.42, 1.61), cap));
      slope = mix(slope, section.a.sub(128 / 255).mul(3.4), amount);
    }
    detail = detail.add(vec3(0, slope, 0));
  } else {
    const gully = smoothstep(0.09, 0.88, shelter.add(noise)).mul(dry).mul(smoothstep(3, 13, p.y));
    land = land.mul(recess.mul(scarp).mul(-0.28).add(1))
      .mul(mix(vec3(1), vec3(0.61, 0.74, 0.89), gully));
  }
  if (!basin && beyond) {
    // Old snow extends below the snowline in sheltered gullies.
    const collect = p.y.add(recess.mul(54)).add(wash.mul(28))
      .sub(n.y.oneMinus().mul(51)).sub(n.x.mul(11)).add(grain.mul(22));
    const frost = smoothstep(56, 75, collect).mul(smoothstep(34, 62, p.y)).mul(smoothstep(5, 42, beyond));
    const drift = vec3(0.84, 0.92, 1.0).mul(runnel.a.mul(0.52).add(0.8));
    land = mix(land, drift, frost.mul(0.91));
    detail = detail.mul(frost.mul(-0.57).add(1));
  }
  detail = detail.add(vec3(0.78, 0, 0.63).mul(runnel.g.sub(0.5)).mul(scarp).mul(2.8));
  const bedrock = rockSurface(valley);
  const sedimentMaps = debris(valley);
  const { dirt, fineGrain } = sedimentMaps;
  const rocky = smoothstep(0.06, 0.36, n.y.oneMinus().add(noise.mul(0.44)).add(bedrock.tone.mul(0.39)));
  const bare = rocky.max(smoothstep(15, 36, p.y).mul(basin ? 0.78 : 0.46));
  const rugged = bedrock.tone.mul(2.14).add(1.05).clamp(0.23, 1.65);
  const benchRock = smoothstep(0.038, 0.21, n.y.oneMinus().add(noise.mul(0.21)).add(dirt.b.mul(0.21)));
  const bankRock = smoothstep(3, 13, p.y).oneMinus().mul(benchRock.max(shore)).mul(close);
  // Bands of fine sediment interrupt gravel on the floodplain. The same
  // field breaks up the turf in Alpine. Fade the effect on bare cliffs.
  const trace = noise.add(wash.mul(0.78)).sub(spur.mul(0.42)).add(grain.mul(0.18))
    .sub(p.y.mul(0.012)).add(0.046);
  const crust = smoothstep(-0.115, 0.09, trace);
  const quiet = basin ? hills.mul(smoothstep(0.72, 0.98, n.y)).mul(0.64) : meadow;
  const scatter = crust.mul(0.62).add(0.74).mul(quiet.mul(-0.57).add(1));
  const variation = dirt.b.mul(scatter).mul(2.08).add(1.02).clamp(0.28, 1.8);
  const silt = smoothstep(0.008, 0.073, trace.abs()).oneMinus().mul(0.14);
  const tintSoil = basin ? vec3(1.23, 1.14, 1.03) : vec3(1.17, 1.12, 0.91);
  land = land.mul(mix(vec3(1), tintSoil, crust.oneMinus().mul(bare.oneMinus())))
    .mul(silt.mul(bare.oneMinus()).add(1));
  const pebble = vec3(dirt.r, 0, dirt.g).mul(close.mul(1.95).mul(scatter));
  land = land.mul(mix(mix(float(1), variation, close), rugged, bare));
  const barRock = mix(basin ? vec3(0.081, 0.043, 0.032) : vec3(0.04, 0.057, 0.067),
    basin ? vec3(0.45, 0.225, 0.141) : vec3(0.35, 0.32, 0.254), dirt.b.add(noise).mul(1.9).add(0.51).clamp());
  land = mix(land, barRock.mul(rugged), bankRock.mul(0.63));
  const striation = smoothstep(0.18, 0.62, n.y.oneMinus()).mul(smoothstep(5, 17, p.y));
  const joints = mix(float(1), rugged, striation.mul(0.91));
  const soilDetail = bare.oneMinus().mul(smoothstep(47, 153, length(p.sub(cameraPosition))).oneMinus());
  land = land.mul(joints).mul(fineGrain.b.mul(1.43).add(1).clamp(0.46, 1.65).sub(1).mul(soilDetail).add(1));
  detail = detail.mul(0.54).add(mix(pebble, bedrock.slope, bare));
  detail = detail.add(vec3(fineGrain.r, 0, fineGrain.g).mul(soilDetail.mul(1.24)));
  if (basin && detailed && !beyond) {
    // Dark mineral trails follow long fractures. A gully collects
    // more runoff than the shoulder, with fresh, pale spalls at its sides.
    const wall = scarp.mul(dry);
    const fall = p.y.mul(0.0022).add(noise.mul(0.018));
    const drift = valley.mul(1.8).add(grain.mul(0.13)).add(p.y.mul(0.016));
    const plane = p.xz.add(drift).mul(0.018);
    const front = texture(field, vec2(plane.x.add(plane.y.mul(0.23)), fall));
    const side = texture(field, vec2(plane.y.sub(plane.x.mul(0.32)), fall.add(0.35)));
    const weight = n.z.pow2().div(n.x.pow2().add(n.z.pow2()).add(0.001));
    const drip = mix(side, front, weight);
    const runoff = drip.a.sub(0.5).mul(0.68).add(drip.r).add(hollow.mul(0.32)).add(noise.mul(0.28));
    const varnish = smoothstep(0.53, 0.89, runoff).mul(smoothstep(7, 20, p.y));
    const chip = smoothstep(0.085, 0.37, exposure.add(wash).sub(noise.mul(0.43)));
    const clear = mix(vec3(0.39, 0.144, 0.083), vec3(0.74, 0.414, 0.252), chip);
    const warm = clear.mul(storm.mul(-0.36).add(1)).mul(bedrock.tone.mul(1.53).add(1).max(0.4));
    const fresh = mix(land, warm, chip.mul(0.19).add(0.18));
    const oxide = mix(vec3(1.16, 1.1, 1.04), vec3(0.43, 0.39, 0.47), varnish);
    land = mix(land, fresh.mul(oxide), wall);
    const groove = drip.g.sub(0.5).mul(1.5);
    detail = mix(detail, detail.mul(0.69).add(vec3(weight, 0, weight.oneMinus()).mul(groove)), wall);

    // Pale silt meanders through the low fan, with darker coarse sand on
    // its margins. Leave the wet edge and the tree line alone.
    const flat = smoothstep(0.78, 0.98, n.y)
      .mul(smoothstep(5, 13, p.y).oneMinus())
      .mul(smoothstep(0.02, 0.28, shore.max(wet)).oneMinus())
      .mul(smoothstep(0.425, 0.5, border.x.max(border.y)).oneMinus());
    const sheet = wash
      .add(spur.mul(0.81))
      .add(noise.mul(0.24))
      .add(grain.mul(0.063))
      .sub(p.y.mul(0.019))
      .add(0.087)
      .add(profile.mul(0.15));
    const shoal = smoothstep(0.006, 0.062, sheet.abs()).oneMinus();
    const sand = mix(vec3(0.39, 0.211, 0.109), vec3(0.78, 0.56, 0.38), shoal);
    land = mix(land, sand.mul(variation).mul(storm.mul(-0.39).add(1)), flat.mul(0.46));
    detail = detail.mul(flat.mul(-0.54).add(1));
  }
  if (contact) {
    const shade = contact.mul(dirt.b.mul(0.83).add(1)).clamp();
    land = land.mul(mix(vec3(1), vec3(0.18, 0.21, 0.23), shade));
  }
  // Flatten exposed benches and steepen the lip below them without
  // changing any positions, including where the two meshes meet.
  const lip = smoothstep(11, 37, p.y).mul(smoothstep(0.59, 0.94, n.y).sub(0.43));
  const normal = basin ? normalize(n.add(vec3(0, lip.mul(0.53), 0))) : n;
  const faceNormal = normalize(cross(dFdx(p), dFdy(p)));
  const wallNormal = normalize(mix(normal, faceNormal.mul(dot(faceNormal, n).sign()), scarp.mul(0.49)));
  const tangent = detail.sub(wallNormal.mul(dot(wallNormal, detail)));
  const mapped = beyond ? null : surfaces(bedrock, sedimentMaps);
  const saturation = wet.max(stain).max(rock.mul(storm));
  const incident = basin ? groundLight.mul(vec3(0.81, 0.96, 1.13)) : groundLight;
  let pores: THREE.Node<"float"> = float(1);
  let roughness: THREE.Node<"float"> = float(0.8);
  // Keep the mapped material on WebGPU and in the full reference.
  // On WebGL2 the base tiles already carry luminance and cavity shading.
  const packed = (builder: THREE.NodeBuilder) =>
    mode === "balanced" && "isWebGLBackend" in builder.renderer.backend;
  if (mapped) {
    const { cliff, soil, wall, earth } = mapped;
    const rockShare = smoothstep(0.13, 0.77, bare.add(wall.g.sub(earth.g).mul(0.78)).sub(meadow.mul(0.45)));
    const albedo = mix(soil, cliff, rockShare);
    const scan = mix(earth, wall, rockShare);
    const coverage = smoothstep(0.47, 0.5, border.x.max(border.y)).oneMinus();
    const pigment = mix(vec3(1), albedo, coverage.mul(basin ? 0.29 : 0.32));
    land = land.mul(Fn((builder) => (packed(builder) ? vec3(1) : pigment))());
    const cavities = mix(float(1), scan.b.add(rockShare.oneMinus().mul(0.36)).clamp(0.35, 1), coverage);
    pores = Fn((builder) => (packed(builder) ? bare.mul(-0.11).add(1) : cavities))();
    roughness = mix(Fn((builder) => (packed(builder) ? float(0.82) : scan.r))(), 0.42, saturation.mul(0.81)).max(
      0.32,
    );
  }
  let bounce: THREE.Node<"vec3"> = vec3(0);
  if (occlusion && !beyond) {
    const site = texture(habitat,p.xz.div(256).add(.5));
    const cover = site.b.mul(dry).mul(quiet.add(.32).clamp());
    land = mix(land,vec3(.125,.071,.031).mul(variation),cover.mul(.58));
    land = land.mul(site.g.mul(-.66).add(1)).mul(site.r.mul(-.37).add(1));
    bounce = land.mul(basin ? vec3(.16,.075,.043) : vec3(.046,.063,.080))
      .mul(site.r).mul(storm.mul(-.82).add(1));
  }
  const albedo = land.mul(incident).mul(wet.max(stain).mul(-.47).add(1));
  const viewNormal = transformNormalToView(normalize(wallNormal.add(tangent)));
  if(mapped){
    const material = new THREE.MeshStandardNodeMaterial();
    material.normalNode = viewNormal;
    material.colorNode = albedo.mul(pores.mul(.52).add(.48));
    material.roughnessNode = roughness;
    material.aoNode = pores;
    material.emissiveNode = bounce;
    return material;
  }
  const material = new THREE.MeshPhongNodeMaterial({ shininess: 23 });
  material.normalNode = viewNormal;
  material.colorNode = albedo;
  if(occlusion) material.emissiveNode = bounce;
  material.specularNode = saturation.mul(.063).add(.002);
  return material;
}
