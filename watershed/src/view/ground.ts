import {active as raking,look as R} from "./high-water/preview.ts";
import { filmSheet, surfaces as sceneSurfaces } from "./scene.ts";
import { detailed, mode } from "./studyMode.ts";
import { habitat, surfaces } from "./topsoil.ts";
import { occlusion } from "./studyMode.ts";
import { sandstonePixels, sectionHeight } from "./materials.ts";
import { rockSurface, debris, wandering } from "./strata.ts";
import { basin, key, integrated } from "./place.ts";
import * as THREE from "three/webgpu";
import { EarthMaterial } from "../engine/earth.ts";
import { textureLoad, ivec2, attribute, cameraPosition, cross, dFdx, dFdy, dot, float, Fn, length, mix, normalWorldGeometry, normalize, positionWorld, smoothstep, texture, transformNormalToView, uniform, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import { plantBreeze } from "./wind.ts";
import { clock, daylight, field, groundLight, storm, sunshine } from "./atmosphere.ts";
import { yardMap } from "./yard.ts";
import { fractures } from "./stone.ts";
import { film, photographic } from "./quality.ts";
import { surfaceRecipe } from "./sunbreak.ts";
import { sunward } from "./waterlines.ts";

let cachedSandstone: THREE.DataTexture | undefined;
function sandstoneSection() {
  if (cachedSandstone) return cachedSandstone;
  const pixels = sandstonePixels();
  const map = new THREE.DataTexture(pixels, pixels.length / 4, 1);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  cachedSandstone = map;
  return map;
}

// Startup compiles the dry grid before relief adds these attributes.
// Resolve them per geometry so the preview uses neutral values and
// the playable mesh uses the full weathering data.
function reliefAttribute(name: "exposure" | "shoulder") {
  return Fn(builder => builder.geometry.hasAttribute(name) ? attribute(name, "float") : float(0))();
}

// Shared full-resolution geometric + faceted scarp normal helper,
// used both by ground() and by the Delta-Normal RVT runtime material.
export function computeWallNormal() {
  const p = positionWorld, n = normalWorldGeometry;
  const scarp = smoothstep(6, 24, p.y).mul(smoothstep(0.05, 0.35, n.y.oneMinus()));
  const lip = smoothstep(11, 37, p.y).mul(smoothstep(0.59, 0.94, n.y).sub(0.43));
  const normal = basin ? normalize(n.add(vec3(0, lip.mul(0.53), 0))) : n;
  const faceNormal = normalize(cross(dFdx(p), dFdy(p)));
  return normalize(mix(normal, faceNormal.mul(dot(faceNormal, n).sign()), scarp.mul(0.49)));
}

/** Samples the coupled filmSheet water field in world units (vertex-stage varying). */
export function sampleSubmerged(sheet: THREE.DataTexture | undefined, riverbed?: THREE.Node<"float">) {
  if (!sheet) return riverbed ?? float(0);
  const p = positionWorld;
  const last = sheet.image.width - 1;
  const local = p.xz.add(last / 2);
  const q = local.clamp(0, last - 0.001);
  const f = q.fract();
  const tap = (i: number, j: number) => textureLoad(sheet, ivec2(q.floor().add(vec2(i, j)))).r;
  const d = mix(mix(tap(0, 0), tap(1, 0), f.x), mix(tap(0, 1), tap(1, 1), f.x), f.y);
  // Evaluate in the vertex stage. The terrain fragment shader already
  // uses the full portable budget of sixteen sampled textures.
  const live = smoothstep(0.014, 0.19, varying(d));
  if (!riverbed) return live;
  // Past the last playable row the drawn channel, not the solver's flooded
  // receiving floor, says where the bed is.
  return mix(live, riverbed, smoothstep(last / 2 - 16, last / 2 - 11, p.x.abs().max(p.z.abs())));
}

// The bed just past the map is only as wet as the last playable row beside
// it, so a thin stream does not turn dark as it crosses. A few cells on, the
// drawn channel runs full. `wet` fades out over the same nine cells.
export function soaked(wet: THREE.Node<"float">, submerged: THREE.Node<"float">, beyond?: THREE.Node<"float">) {
  const full = submerged.mul(0.82);
  return wet.max(beyond ? full.min(wet.add(smoothstep(0, 9, beyond))) : full);
}

/** What the carved land knows beyond its triangles. */
export interface CarvedGround {
  /** Normal x and z, signed relief, and sunlight. */
  relief: THREE.Node<"vec4">;
  /** How far to follow its slopes, and its shadows. */
  trust: THREE.Node<"float">;
  shade: THREE.Node<"float">;
  sun: THREE.Node<"vec3">;
}

function evalGroundSurface(
  wet: THREE.Node<"float">,
  shore: THREE.Node<"float">,
  beyond: THREE.Node<"float"> | undefined,
  contact: THREE.Node<"float"> | undefined,
  sheet: THREE.DataTexture | undefined,
  forRvtBake: boolean,
  besideCache = forRvtBake,
  /** Where the river lies when it is calm. */
  calm?: THREE.Node<"float">,
  carved?: CarvedGround,
  washed?: THREE.Node<"vec2">,
) {
  const p = positionWorld, drawn = normalWorldGeometry;
  const slopes = carved?.relief.xy.sub(0.5).mul(2);
  const n = carved && slopes ? normalize(mix(drawn, vec3(slopes.x, dot(slopes, slopes).oneMinus().max(0.01).sqrt(), slopes.y), carved.trust)) : drawn;
  // RVT bakes must be strictly clear-sky (storm = 0) so scissored patches during rain
  // never double-darken or leave permanent storm scars after the weather clears.
  const stormFactor = forRvtBake ? float(0) : storm;
  // A cache holds one strength of grain for every distance. Land drawn next
  // to one uses that same strength, or their border shows as a line.
  const close = besideCache
    ? (beyond ? smoothstep(145, 520, length(p.xz)).oneMinus().min(0.95) : float(0.95))
    : smoothstep(145, 520, length(p.sub(cameraPosition))).oneMinus();
  const exposure = carved ? mix(reliefAttribute("exposure"), carved.relief.z.sub(0.5).mul(2), carved.trust) : reliefAttribute("exposure");
  const turf = attribute("color", "vec3");
  // One broad displacement across the entire catchment. Rotate the
  // finer layers independently so their repeat axes never line up.
  const axis = vec2(p.x.mul(0.8).sub(p.z.mul(0.6)), p.x.mul(0.6).add(p.z.mul(0.8)));
  const basinUV = axis.mul(0.0024).add(uniform(new THREE.Vector2((key % 97) / 97, (key % 31) / 31)));
  // Both sides of the map's edge share this material, so nothing about the
  // ground itself changes there. Only per-vertex weathering tapers to the rim.
  const border = beyond ? vec2(0) : uv().sub(0.5).abs();
  // Filter out cell-scale jitter before interpolating the warp. Pack the
  // warp, dry interior or downstream bed, and breeze into one varying to
  // stay well inside WebGPU's inter-stage location budget.
  const broad = varying(vec4(
    texture(field, basinUV).level(float(1)).r.sub(0.5),
    texture(field, p.xz.mul(0.0031)).level(float(1)).r.sub(0.5),
    beyond ? attribute("riverbed", "float") : smoothstep(0.433, 0.5, border.x.max(border.y)).oneMinus(),
    !forRvtBake && occlusion && !beyond ? plantBreeze(p.xz, clock, storm).length() : float(0),
  ));
  const submerged = sampleSubmerged(sheet, beyond ? broad.z.max(0) : undefined);
  // The sheet is the live flood. A film shoots its bed as it stands, but in play
  // that laid shingle over the meadow wherever the storm had reached.
  const riverbed = !calm ? submerged : beyond ? mix(calm, broad.z.max(0), smoothstep(0, 5, beyond)) : calm;
  if (sheet || beyond) {
    if (!forRvtBake) wet = soaked(wet, submerged, beyond);
    shore = shore.max(riverbed);
  }
  // Water passing over the ground darkens it and gives it a gloss, no more.
  // Its colour is laid dry, as the cache lays it, so that tiles shaded live and
  // tiles read from the cache agree while a flood drains off them.
  const soaking = wet;
  wet = float(0);
  const valley = broad.xy;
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
  const dry = wet.max(shore).oneMinus().mul(smoothstep(1.8, 4, p.y));
  const profile = beyond ? float(0) : reliefAttribute("shoulder").mul(broad.z);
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
  const stone = strata.mul(mix(float(1), relief, close)).mul(stormFactor.mul(-0.36).add(1));

  // Reuse the broken shingle for the wet margin and the dry benches.
  const deposit = smoothstep(-0.13, 0.18, wash.sub(spur.mul(0.63)).add(noise).add(grain.mul(0.63)));
  const bar = smoothstep(0.038, 0.72, shore.add(grain.mul(0.66)).add(chip.a.sub(0.5).mul(0.31)))
    .mul(deposit.mul(0.43).add(0.57));
  const gritColor = mix(basin ? vec3(0.117, 0.072, 0.038) : vec3(0.102, 0.086, 0.066),
    basin ? vec3(0.53, 0.44, 0.35) : vec3(0.73, 0.68, 0.53),
    smoothstep(0.03, 0.92, chip.a.mul(0.54).add(noise).add(grain).add(deposit.mul(0.33)))).mul(chip.b.mul(1.78).sub(0.06).max(0.21));
  // Meadow and desert floor take their colour from the land further down.
  const tint = vec3(0.8, 0.84, 0.88);
  // Let the finer texture follow soil exposure. Keep the cellular
  // pattern of the pebbles out of the continuous turf.
  // In Basin the same read is stretched down the valley, to lay out its washes.
  const blades = texture(field, basin
    ? vec2(p.x.mul(0.0083), p.z.mul(0.0034)).add(valley.mul(0.16)).add(noise.mul(0.035))
    : axis.mul(vec2(0.036, 0.051)).add(valley.mul(0.53)).add(noise.mul(0.04)));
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
    const outer = smoothstep(70, 250, beyond);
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
    {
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
      const weather = relief.mul(exposure.mul(0.26).add(1)).mul(stormFactor.mul(-0.36).add(1));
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
  let snow: { cover: THREE.Node<"float">; drift: THREE.Node<"vec3"> } | undefined;
  if (!basin) {
    // Old snow extends below the snowline in sheltered gullies.
    const collect = p.y.add(recess.mul(54)).add(wash.mul(28))
      .sub(n.y.oneMinus().mul(51)).sub(n.x.mul(11)).add(grain.mul(22));
    // Snow lies in patches with a clear edge. A thin tint of it over everything looks like wax.
    const frost = smoothstep(0.3, 0.64, smoothstep(48, 76, collect).mul(smoothstep(35, 54, p.y)).add(noise.mul(0.35)));
    // The far ranges know where theirs settled. See settleSnow in ranges.build.ts.
    const settledSnow = beyond && smoothstep(0.14, 0.54, broad.z.negate().add(grain.mul(0.5)).add(noise.mul(0.25)).add(recess.mul(0.12)));
    const white = settledSnow ? mix(frost, settledSnow, smoothstep(14, 50, beyond!)) : frost;
    const drift = vec3(0.84, 0.92, 1.0).mul(runnel.a.mul(0.52).add(0.8));
    snow = { cover: white.mul(0.94), drift };
    detail = detail.mul(white.mul(-0.57).add(1));
  }
  detail = detail.add(vec3(0.78, 0, 0.63).mul(runnel.g.sub(0.5)).mul(scarp).mul(2.8));
  const bedrock = rockSurface(valley);
  const sedimentMaps = debris(valley, vec2(noise, grain));
  const { dirt, fineGrain } = sedimentMaps;
  const weathering = smoothstep(0.06, 0.36, n.y.oneMinus().add(noise.mul(0.44)).add(bedrock.tone.mul(0.39)));
  // Turf holds on level ground. Without a slope or a river to strip it, noise
  // alone left pale spills of rubble in the middle of Alpine meadows.
  const rocky = basin ? weathering
    : weathering.mul(smoothstep(0.02, 0.11, n.y.oneMinus()).max(smoothstep(0.1, 0.5, shore)).max(smoothstep(20, 34, p.y)));
  // Sand and rubble settle on a flat mesa top. The bedded rock only shows
  // where the ground falls away, or its grain runs across the cap like wood.
  const shedding = basin ? smoothstep(0.03, 0.2, n.y.oneMinus().add(noise.mul(0.12))) : float(1);
  const settled = basin ? smoothstep(9, 18, p.y).mul(shedding.oneMinus()) : float(0);
  const bare = rocky.mul(settled.mul(-0.88).add(1)).max(smoothstep(15, 36, p.y).mul(basin ? 0.78 : 0.46).mul(shedding));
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
  const pebble = vec3(dirt.r, 0, dirt.g).mul(close.mul(1.95).mul(scatter));
  land = land.mul(mix(mix(float(1), variation, close), rugged, bare));
  const barRock = mix(basin ? vec3(0.081, 0.043, 0.032) : vec3(0.04, 0.057, 0.067),
    basin ? vec3(0.45, 0.225, 0.141) : vec3(0.35, 0.32, 0.254), dirt.b.add(noise).mul(1.9).add(0.51).clamp());
  land = mix(land, barRock.mul(rugged), bankRock.mul(0.63));
  const striation = smoothstep(0.18, 0.62, n.y.oneMinus()).mul(smoothstep(5, 17, p.y));
  const joints = mix(float(1), rugged, striation.mul(0.91));
  const soilDetail = besideCache
    ? bare.oneMinus().mul(0.82)
    : bare.oneMinus().mul(smoothstep(47, 153, length(p.sub(cameraPosition))).oneMinus());
  land = land.mul(joints).mul(fineGrain.b.mul(1.43).add(1).clamp(0.46, 1.65).sub(1).mul(soilDetail).add(1));
  detail = detail.mul(0.54).add(mix(pebble, bedrock.slope, bare));
  detail = detail.add(vec3(fineGrain.r, 0, fineGrain.g).mul(soilDetail.mul(1.24)));
  if (basin && detailed) {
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
    const warm = clear.mul(stormFactor.mul(-0.36).add(1)).mul(bedrock.tone.mul(1.53).add(1).max(0.4));
    const fresh = mix(land, warm, chip.mul(0.19).add(0.18));
    const oxide = mix(vec3(1.16, 1.1, 1.04), vec3(0.43, 0.39, 0.47), varnish);
    land = mix(land, fresh.mul(oxide), wall);
    const groove = drip.g.sub(0.5).mul(1.5);
    detail = mix(detail, detail.mul(0.69).add(vec3(weight, 0, weight.oneMinus()).mul(groove)), wall);
  }
  // Slopes of what running water has cut into the ground.
  let cut: THREE.Node<"vec3"> | undefined;
  if (washed && !basin) {
    // Rain gathers down the low lines of a meadow. Rushes grow dark there, and
    // where enough of it meets, a thread of wet stones and peat shows through.
    const frayed = washed.x.mul(grain.mul(1.5).add(noise).add(fineGrain.b).add(dirt.b.mul(0.5)).add(1));
    const turfy = rock.add(shore.mul(3)).add(p.y.sub(18).mul(0.08).max(0)).oneMinus().max(0);
    const damper = smoothstep(0.02, 0.5, frayed).mul(turfy);
    land = land.mul(damper.mul(vec3(-0.7, -0.48, -0.66)).add(1));
    land = mix(land, gritColor.mul(0.4), frayed.sub(0.66).mul(4).clamp().mul(damper));
    cut = vec3(...sunward).mul(washed.y.sub(128 / 255).mul(damper).mul(4.5));
  }
  // Flatten exposed benches and steepen the lip below them without
  // changing any positions, including where the two meshes meet.
  const lip = smoothstep(11, 37, p.y).mul(smoothstep(0.59, 0.94, n.y).sub(0.43));
  const normal = basin ? normalize(n.add(vec3(0, lip.mul(0.53), 0))) : n;
  const faceNormal = normalize(cross(dFdx(p), dFdy(p)));
  const wallNormal = normalize(mix(normal, faceNormal.mul(dot(faceNormal, n).sign()), scarp.mul(0.49)));
  const tangent = detail.sub(wallNormal.mul(dot(wallNormal, detail)));
  const mapped = surfaces(bedrock, sedimentMaps);
  const saturation = forRvtBake ? float(0) : soaking.max(rock.mul(stormFactor));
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
    const pigment = mix(vec3(1), albedo, basin ? 0.29 : 0.32);
    land = land.mul(Fn((builder) => (packed(builder) ? vec3(1) : pigment))());
    const cavities = scan.b.add(rockShare.oneMinus().mul(0.36)).clamp(0.35, 1);
    pores = Fn((builder) => (packed(builder) ? bare.mul(-0.11).add(1) : cavities))();
    roughness = mix(Fn((builder) => (packed(builder) ? float(0.82) : scan.r))(), 0.42, saturation.mul(0.81)).max(
      0.32,
    );
  }
  if (!basin) {
    // A meadow's colour follows the lie of the land. Hollows stay lush, crests
    // and sunny shoulders ripen to straw, and mown and grazed ground lies
    // between. The soil's own blotches, all of one size, looked like mould.
    // The low flats count too, right down to the gravel at the waterline.
    const high = smoothstep(17, 31, p.y.add(noise.mul(7)).add(spur.mul(9))).mul(shore.max(wet).oneMinus());
    // Above the meadows the ground sorts itself by slope. Heath holds the
    // ledges until the cold thins it, broken stone lies below the faces, and
    // the faces are clean rock. One tan soil over all three looked like mud.
    const shelf = smoothstep(0.7, 0.88, n.y.add(grain.mul(0.24)).add(noise.mul(0.12)));
    const apron = smoothstep(0.5, 0.68, n.y.add(grain.mul(0.3)).add(wash.mul(0.2)));
    const crag = mix(land, vec3(0.98, 1, 1.03).mul(dot(land, vec3(0.2126, 0.7152, 0.0722))), 0.6);
    const scree = vec3(0.196, 0.2, 0.206).mul(chip.b.mul(1.35).add(0.18)).mul(fineGrain.b.mul(1.5).add(1).clamp(0.5, 1.5));
    const heath = mix(vec3(0.062, 0.118, 0.044), vec3(0.122, 0.141, 0.066),
      smoothstep(-0.16, 0.22, spur.add(noise.mul(0.7)).add(grain.mul(0.4))))
      .mul(fineGrain.b.mul(1.7).add(dirt.b.mul(0.9)).add(1).clamp(0.45, 1.7));
    const cold = smoothstep(33, 52, p.y.add(noise.mul(14)));
    const upland = mix(mix(crag, scree, apron.mul(0.72)), heath, shelf.mul(cold.oneMinus()).mul(0.86));
    land = mix(land, upland.mul(stormFactor.mul(-0.2).add(1)), high.mul(0.94));
    const turfed = smoothstep(12, 28, p.y.add(profile.mul(5))).oneMinus()
      .mul(smoothstep(0.6, 0.88, n.y.add(shelter.mul(0.1)))).mul(bare.oneMinus())
      .mul(smoothstep(0.06, 0.42, shore.max(wet).max(stain).add(grain.mul(0.4))).oneMinus()).clamp();
    // Leave out `exposure`: it tapers at the rim, and drew the map's edge here.
    const ripe = smoothstep(-0.3, 0.42, wash.mul(1.15).add(spur.mul(0.9)).add(noise.mul(0.5))
      .add(n.x.mul(0.3)).add(n.y.oneMinus().mul(0.7)).add(grain.mul(0.16)));
    // Rank sedge fills the damp ground lowest on the floor, and seeding heads
    // rust whole drifts of the drier grass.
    const sedge = smoothstep(1, 6, p.y).oneMinus().mul(smoothstep(-0.12, 0.2, grain.sub(wash).add(noise.mul(0.6))))
      .max(smoothstep(0.02, 0.1, shore));
    const seed = smoothstep(0.03, 0.24, blades.r.sub(0.5).sub(spur.mul(0.7)).add(noise.mul(0.35))).mul(smoothstep(0.2, 0.6, ripe));
    const green = mix(mix(vec3(0.078, 0.166, 0.05), vec3(0.138, 0.224, 0.058), smoothstep(0, 0.55, ripe)),
      vec3(0.25, 0.25, 0.09), smoothstep(0.52, 1.1, ripe));
    const sward = mix(mix(green, vec3(0.074, 0.147, 0.056), sedge.mul(0.7)), vec3(0.232, 0.172, 0.082), seed.mul(0.42));
    const nap = fineGrain.b.mul(2.3).add(dirt.b.mul(0.9)).add(blades.a.sub(0.5).mul(0.7)).add(grain.mul(0.35)).add(1).clamp(0.45, 1.7);
    let herbs: THREE.Node<"vec3"> = sward.mul(nap);
    // Flowers come in drifts, thickest where the grass is neither rank nor parched.
    // Past the map they are too far away to see, so they thin out before its edge.
    if (!beyond) {
      const speck = wandering(axis.mul(0.77).add(noise.mul(0.7)))(fractures).a;
      const drift = smoothstep(0.02, 0.2, blades.r.sub(0.5).add(spur.mul(0.6)).add(grain.mul(0.5)))
        .mul(ripe.mul(ripe.oneMinus()).mul(4));
      const bloom = smoothstep(0.54, 0.74, speck).mul(drift).mul(0.5)
        .mul(smoothstep(0.45, 0.495, border.x.max(border.y)).oneMinus());
      const petals = mix(vec3(0.56, 0.5, 0.13), vec3(0.62, 0.62, 0.56), smoothstep(-0.06, 0.06, wash.sub(noise.mul(0.7))));
      herbs = mix(herbs, petals, bloom);
    }
    land = mix(land, herbs.mul(stormFactor.mul(-0.2).add(1)), turfed.mul(0.92));
  } else {
    // Rare floods draw the desert floor. Pale sand lies in braided washes, the
    // benches between them carry dark varnished stones, and brush follows
    // whatever water there is. Everything else is iron-red sand.
    const open = smoothstep(9, 17, p.y).oneMinus().mul(smoothstep(0.84, 0.97, n.y))
      .mul(smoothstep(0.08, 0.5, shore.max(wet).max(stain).add(grain.mul(0.35))).oneMinus());
    let bank: THREE.Node<"float">, bed: THREE.Node<"float">, brushy: THREE.Node<"float"> | undefined;
    if (washed) {
      // Where storm water runs: down the land itself, in branches. The edges
      // fray, and bars of gravel part the wider beds. Tiles near cliffs work
      // this out every frame, so it is kept short.
      const rough = grain.mul(1.5).add(noise.mul(0.9)).add(fineGrain.b).add(dirt.b.mul(0.4)).add(1);
      const frayed = washed.x.mul(rough);
      bank = smoothstep(0.1, 0.38, frayed);
      bed = smoothstep(0.3, 0.72, frayed).mul(blades.a.sub(0.5).add(grain.mul(0.7)).abs().mul(7).add(0.35).min(1));
      // One bank catches the sun and the other lies in shade, and brush holds both.
      const banks = bank.sub(bed).max(0).mul(open);
      cut = vec3(...sunward).mul(washed.y.sub(128 / 255).mul(banks).mul(2.6));
      brushy = rough.sub(0.94).mul(4).clamp().mul(banks).mul(0.62);
    } else {
      // Without them, the contour lines of a field stretched down the valley
      // wind and part as washes do, and stay narrow.
      const course = blades.r.sub(0.5).add(grain.mul(0.03));
      const braid = blades.a.sub(0.5).add(noise.mul(0.12)).add(grain.mul(0.05));
      bank = smoothstep(0.02, 0.085, course.abs()).oneMinus();
      bed = smoothstep(0.006, 0.038, course.abs()).oneMinus()
        .max(smoothstep(0.002, 0.03, braid.abs()).oneMinus().mul(smoothstep(0.02, 0.2, wash.add(noise.mul(0.5)).add(0.08))).mul(0.5));
    }
    const paved = smoothstep(0.0, 0.17, noise.sub(spur.mul(0.6)).add(grain.mul(0.5))).mul(bank.oneMinus());
    const sand = mix(vec3(0.33, 0.158, 0.082), vec3(0.47, 0.262, 0.146), smoothstep(-0.2, 0.22, spur.add(noise.mul(0.5)).add(grain.mul(0.3))));
    const grains = fineGrain.b.mul(1.5).add(dirt.b.mul(0.9)).add(1).clamp(0.45, 1.6);
    let ground = mix(mix(sand, vec3(0.185, 0.098, 0.068), paved.mul(0.66)), vec3(0.6, 0.43, 0.285), bed.mul(0.66)).mul(grains);
    if (brushy) ground = mix(ground, vec3(0.128, 0.112, 0.06), brushy);
    if (!beyond && !washed) {
      // Sagebrush too small to plant thickens along the margins of a wash.
      const speck = wandering(axis.mul(0.53).add(noise.mul(0.7)))(fractures).a;
      const brush = smoothstep(0.56, 0.72, speck).mul(bank.sub(bed).max(0).add(0.03))
        .mul(smoothstep(0.45, 0.495, border.x.max(border.y)).oneMinus());
      ground = mix(ground, vec3(0.142, 0.15, 0.078), brush.mul(0.8));
    }
    land = mix(land, ground.mul(stormFactor.mul(-0.3).add(1)), open.mul(0.9));
  }
  // After the meadow and the desert floor take their colour, or they bury it.
  if (contact) {
    const yard = texture(yardMap, vec2(uv().x, uv().y.oneMinus()));
    const worn = yard.r.mul(smoothstep(.78, .98, n.y)).mul(dirt.b.mul(1.35).add(.86)).clamp();
    const path = basin ? vec3(.65, .40, .21) : vec3(.38, .285, .17);
    land = mix(land, path.mul(variation).mul(fineGrain.b.add(1)), worn.mul(.81)).mul(yard.g.oneMinus());
    const shade = contact.mul(dirt.b.mul(0.83).add(1)).clamp();
    land = land.mul(mix(vec3(1), vec3(0.18, 0.21, 0.23), shade));
  }
  let bounce: THREE.Node<"vec3"> = vec3(0);
  if (occlusion && !beyond) {
    const site = texture(habitat,p.xz.div(256).add(.5));
    const edge = integrated ? smoothstep(0.445, 0.5, border.x.max(border.y)).oneMinus() : float(1);
    // The land outside has no litter under its trees, so this thins out too.
    const cover = site.b.mul(dry).mul(quiet.add(.32).clamp()).mul(edge);
    // Below blade resolution, carry the same gust through open meadows
    // and the low scrub beside the river. Keep bare rock and water still.
    const wave = broad.w.mul(site.a);
    const foliage = basin ? quiet.mul(contact ?? float(0)).mul(1.65) : meadow.mul(bare.oneMinus());
    const sheen = wave.mul(foliage).mul(cover.oneMinus()).mul(daylight.mul(sunshine).add(.22));
    land = land.mul(sheen.mul(vec3(.42,.38,.14)).add(1));
    land = mix(land,(basin ? vec3(.125,.071,.031) : vec3(.088,.079,.041)).mul(variation),cover.mul(basin ? .58 : .5));
    land = land.mul(site.g.mul(edge).mul(-.66).add(1)).mul(site.r.mul(edge).mul(-.37).add(1));
    bounce = land.mul(basin ? vec3(.16,.075,.043) : vec3(.046,.063,.080))
      .mul(site.r).mul(edge).mul(storm.mul(-.82).add(1));
  }
  if (sheet) {
    // Uniform mineral response at the join. Retain world-space gravel,
    // bedding and normal detail even as the inner survey runs out.
    const edge = smoothstep(118, 127.5, p.x.abs().max(p.z.abs()));
    const bed = mix(shingle.mul(basin ? vec3(.62,.6,.56) : vec3(.44,.55,.47)),stone.mul(.7),rock);
    land = mix(land,bed,riverbed.mul(.73));
    roughness = mix(mix(roughness,float(.8),edge),float(.95),riverbed);
  }
  // Last, so no soil or gravel shows through it.
  if (snow) land = mix(land, snow.drift, snow.cover);
  const base = forRvtBake ? land : land.mul(soaking.mul(-0.47).add(1));
  if(raking){
    const warmth=basin?vec3(1,.62,.44):vec3(.86,1,.96);
    const floor=float(30).sub(p.y).div(25).clamp().mul(R.bounceFloor);
    bounce=bounce.add(base.mul(warmth).mul(floor).mul(storm.mul(-.6).add(1)));
  }
  let normalWorld = normalize(cut ? wallNormal.add(tangent).add(cut) : wallNormal.add(tangent));
  if (carved) {
    // Ground in a mountain's shadow turns side on to the sun. It loses the
    // sunlight and keeps the sky, and the cache holds it like any other slope.
    const { sun } = carved, shade = carved.relief.w.oneMinus().mul(carved.shade);
    const aside = normalize(vec3(0, 1, 0).sub(sun.mul(sun.y)));
    normalWorld = normalize(normalWorld.sub(sun.mul(dot(normalWorld, sun).max(0).mul(shade))).add(aside.mul(shade.mul(0.2))));
  }
  // The cache holds what to add to the drawn triangles' own normal.
  const normalDelta = normalWorld.sub(carved ? computeWallNormal() : wallNormal);
  const pigment = mapped ? base.mul(pores.mul(0.52).add(0.48)) : base;
  return { base, pigment, incident, normalWorld, normalDelta, roughness, pores, bounce, saturation, mapped };
}

/** Static film/scene/trial.js surfaceRecipe pigment transform (chroma, rock joints, alpine snow). */
function applyRecipePigment(base: THREE.Node<"vec3">) {
  const p = positionWorld, n = normalWorldGeometry;
  const steep = smoothstep(0.08, 0.57, n.y.oneMinus()).mul(smoothstep(4, 17, p.y));
  const bed = p.y.add(p.x.mul(0.051)).sub(p.z.mul(0.024));
  const axis = bed.mul(basin ? 0.067 : 0.032);
  const sampleJoint = (x: THREE.Node<"float">) =>
    texture(fractures, vec2(x.add(p.y.mul(basin ? 0.022 : 0.36)).mul(0.051), axis)).level(float(1));
  const joints = mix(sampleJoint(p.x), sampleJoint(p.z), smoothstep(0.18, 0.84, n.x.abs()));
  const relief = joints.b.sub(0.5).mul(1.8).add(joints.a.sub(0.5).mul(0.63));
  const shade = steep.mul(surfaceRecipe.rock).mul(relief.clamp(-0.65, 0.8)).add(1);
  const luminance = dot(base, vec3(0.2126, 0.7152, 0.0722));
  const ice = smoothstep(50, 105, p.y).mul(steep).mul(smoothstep(0.24, 0.67, luminance));
  const styled = mix(base, vec3(luminance), surfaceRecipe.chroma)
    .mul(shade)
    .mul(ice.mul(surfaceRecipe.snow).oneMinus());
  return { styled, steep };
}

/** Evaluates ground()'s exact PBR pigment, roughness, AO, and Delta-Normal for top-down RVT baking. */
export function groundRvtBake(
  wet: THREE.Node<"float">,
  shore: THREE.Node<"float">,
  beyond?: THREE.Node<"float">,
  contact?: THREE.Node<"float">,
  sheet: THREE.DataTexture | undefined = filmSheet,
  calm?: THREE.Node<"float">,
  carved?: CarvedGround,
  washed?: THREE.Node<"vec2">,
) {
  const { pigment: rawPigment, normalDelta, roughness, pores } = evalGroundSurface(wet, shore, beyond, contact, sheet, true, true, calm, carved, washed);
  const pigment = photographic ? applyRecipePigment(rawPigment).styled : rawPigment;
  return { pigment, normalDelta, roughness, pores };
}

// Shading only. The surface used for picking and flow stays at the simulated height.
export function ground(wet: THREE.Node<"float">, shore: THREE.Node<"float">, beyond?: THREE.Node<"float">, contact?: THREE.Node<"float">, sheet: THREE.DataTexture | undefined = filmSheet, besideCache = false, calm?: THREE.Node<"float">, carved?: CarvedGround, washed?: THREE.Node<"vec2">) {
  const { base, pigment, incident, normalWorld, roughness, pores, bounce, saturation, mapped } =
    evalGroundSurface(wet, shore, beyond, contact, sheet, false, besideCache, calm, carved, washed);
  const viewNormal = transformNormalToView(normalWorld);
  const kind = beyond ? "ranges" : "terrain";
  // Live WebGPU gameplay applies constant surfaceRecipe directly here (no runtime trial.js
  // dynamic import or material.needsUpdate invalidation). Film/study pages still drive trial.js.
  const inlineRecipe = photographic && !film;
  const shadeWithRecipe = (rawBase: THREE.Node<"vec3">) => {
    const { styled, steep } = applyRecipePigment(rawBase);
    const indirect = vec3(0.72, 0.81, 0.98).mul(surfaceRecipe.fill).mul(steep.mul(0.6).add(0.4));
    const dusk = smoothstep(0.04, 0.8, dot(incident, vec3(0.2126, 0.7152, 0.0722))).oneMinus();
    const bounceLight = vec3(0.95, 0.83, 0.78).mul(surfaceRecipe.bounce).mul(dusk);
    return { pigment: styled, color: styled.mul(incident.add(indirect).add(bounceLight)) };
  };
  if(mapped || (integrated && beyond)){
    const material = new EarthMaterial();
    material.normalNode = viewNormal;
    if (inlineRecipe) {
      const styled = shadeWithRecipe(pigment);
      material.colorNode = styled.color;
      sceneSurfaces.set(material, { kind, base: styled.pigment, normal: normalWorld, roughness });
    } else {
      material.colorNode = pigment.mul(incident);
      sceneSurfaces.set(material, { kind, base: pigment, normal: normalWorld, roughness });
    }
    material.roughnessNode = roughness;
    material.aoNode = pores;
    material.emissiveNode = bounce;
    return material;
  }
  const material = new THREE.MeshPhongNodeMaterial({ shininess: 23 });
  material.normalNode = viewNormal;
  if (inlineRecipe) {
    const styled = shadeWithRecipe(base);
    material.colorNode = styled.color;
    sceneSurfaces.set(material, { kind, base: styled.pigment, normal: normalWorld, roughness: saturation.mul(-.55).add(.85) });
  } else {
    material.colorNode = base.mul(incident);
    sceneSurfaces.set(material, { kind, base, normal: normalWorld, roughness: saturation.mul(-.55).add(.85) });
  }
  if(occlusion) material.emissiveNode = bounce;
  material.specularNode = saturation.mul(.063).add(.002);
  return material;
}
