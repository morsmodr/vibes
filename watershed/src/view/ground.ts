import { basin, key } from "./place.ts";
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, dot, float, length, mix, normalWorldGeometry, normalize, positionWorld, smoothstep, texture, transformNormalToView, varying, vec2, vec3 } from "three/tsl";
import { field, groundLight, storm } from "./atmosphere.ts";
import { fractures } from "./stone.ts";

// Shading only. The surface used for picking and flow stays at the simulated height.
export function ground(wet: THREE.Node<"float">, shore: THREE.Node<"float">, beyond?: THREE.Node<"float">) {
  const p = positionWorld, n = normalWorldGeometry;
  const close = smoothstep(145, 520, length(p.sub(cameraPosition))).oneMinus();
  const turf = attribute("color", "vec3");
  // One broad displacement across the entire catchment. Rotate the
  // finer layers independently so their repeat axes never line up.
  const axis = vec2(p.x.mul(0.8).sub(p.z.mul(0.6)), p.x.mul(0.6).add(p.z.mul(0.8)));
  const basinUV = axis.mul(0.0024).add(vec2((key % 97) / 97, (key % 31) / 31));
  // Both wavelengths span many cells. Interpolate the displacement
  // across a triangle instead of chaining these reads per fragment.
  const valley = varying(vec2(texture(field, basinUV).level(float(0)).r,
    texture(field, p.xz.mul(0.0031)).level(float(0)).r).sub(0.5));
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
  // Sub-cell rubble and grass disappear on the widening outer mesh.
  // Reuse the filtered rock and relief samples there.
  const chip = texture(fractures, axis.add(valley.mul(9.4)).mul(0.163).add(noise.mul(0.18)));
  const patch = noise.mul(0.44).add(grain.mul(0.26)).add(slab.a.sub(0.5).mul(0.09));
  const rock = smoothstep(0.048, 0.145, n.y.oneMinus()
    .add(patch.mul(smoothstep(0.005, 0.086, n.y.oneMinus()).mul(0.81).add(0.19))))
    .mul(smoothstep(31, 46, p.y).oneMinus()).mul(close.mul(0.65).add(0.35));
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

  // Grain size varies across the bank. Blend small stones and silt
  // through the larger cobbles instead of tiling every wet cell alike.
  // Sample shingle in stable world space. Warping the fine grains with
  // the same displacement as the strata blurs them on steep banks.
  const sand = beyond ? chip : texture(fractures, axis.mul(vec2(0.24, 0.31)).add(valley.mul(0.87)).add(noise.mul(0.23)));
  const coarse = smoothstep(-0.11, 0.19, noise.add(grain).add(slab.a.sub(0.5).mul(0.3)));
  const deposit = smoothstep(-0.13, 0.18, wash.sub(spur.mul(0.63)).add(noise).add(grain.mul(0.63)));
  const bar = smoothstep(0.038, 0.72, shore.add(grain.mul(0.66)).add(sand.a.sub(0.5).mul(0.31)))
    .mul(deposit.mul(0.43).add(0.57));
  const gravel = mix(sand, chip, coarse.mul(basin ? 0.38 : 0.67));
  const gritColor = mix(basin ? vec3(0.117, 0.072, 0.038) : vec3(0.102, 0.086, 0.066),
    basin ? vec3(0.53, 0.44, 0.35) : vec3(0.73, 0.68, 0.53),
    smoothstep(0.03, 0.92, gravel.a.mul(0.54).add(noise).add(grain).add(deposit.mul(0.33)))).mul(gravel.b.mul(1.78).sub(0.06).max(0.21));
  const sheltered = smoothstep(-0.17, 0.17, noise.add(wash).add(spur.mul(0.56)).add(n.x.mul(0.18)));
  const tint = mix(vec3(0.49, 0.698, 0.9), vec3(1.04, 0.944, 0.89), sheltered);
  // Let the finer texture follow soil exposure. Keep the cellular
  // pattern of the pebbles out of the continuous turf.
  const blades = beyond ? reliefMap : texture(field, axis.mul(vec2(0.036, 0.051)).add(valley.mul(0.53)).add(noise.mul(0.17)));
  const flecks = blades.a.sub(0.5).mul(0.76).add(grain.mul(0.59)).add(sand.b.sub(0.631).mul(0.84));
  const grass = turf.mul(mix(vec3(1), tint.mul(flecks.add(1)), close));
  // Uneven sandy washes and raised gravel benches. Meander with the
  // local contours, keeping low silty fans away from the cliff faces.
  let bank = grass;
  if (basin) {
    const contour = wash.add(spur.mul(0.68)).add(noise.mul(0.54)).add(grain.mul(0.14))
      .sub(p.y.mul(0.027)).add(flecks.mul(0.053));
    const fan = smoothstep(0.02, 0.115, contour.add(0.082).abs()).oneMinus();
    const sandTone = vec3(0.57, 0.427, 0.315).mul(flecks.mul(0.42).add(1));
    const bench = mix(grass, sandTone, fan.mul(0.64).add(0.14));
    const scrub = smoothstep(0.045, 0.63, shore.add(grain.mul(0.73)).add(noise.mul(0.34)));
    bank = mix(bench, vec3(0.061, 0.109, 0.065), scrub.mul(0.78));
  }
  // A damp fringe under the gravel, broken by the same grains as the bed.
  // It retreats with the soil's drying time after the river drops.
  const stain = smoothstep(0.008, 0.5, wet.add(grain.mul(0.32)).add(gravel.a.sub(0.5).mul(0.18)))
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
  const grit = gravel.rg.sub(0.5).mul(rock.mul(0.56).add(bar.mul(1.26)));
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
    const exposure = smoothstep(0.04, 0.41, grade.add(grain.mul(0.27)));
    const gully = reliefMap.a.sub(0.5);
    const cleft = reliefMap.gb.sub(0.5);
    const outcrop = exposure.mul(0.54).add(gully.mul(1.19)).add(0.68);
    const ridge = basin ? mix(vec3(0.165, 0.048, 0.033), vec3(0.56, 0.23, 0.101), seam)
      : mix(vec3(0.046, 0.071, 0.097), vec3(0.32, 0.275, 0.224), mineral);
    let bed = mix(land, ridge, exposure.mul(0.81)).mul(outcrop);
    if (!basin) {
      const frost = p.y.add(gully.mul(51)).add(wash.mul(41)).add(slab.b.sub(0.63).mul(48)).sub(grade.mul(83));
      bed = mix(bed, vec3(0.83, 0.9, 1), smoothstep(53, 67, frost));
    }
    land = mix(land, bed, outer);
    detail = detail.add(vec3(cleft.x, gully, cleft.y).mul(outer.mul(exposure.mul(0.77).add(0.23))));
  }
  const scarp = smoothstep(6, 24, p.y).mul(smoothstep(0.05, 0.35, n.y.oneMinus()));
  const fissure = slab.b.sub(0.63);
  const ribs = vec3(c.x, b.y.add(c.y).mul(0.61), b.x);
  detail = detail.add(ribs.mul(scarp.mul(basin ? 2.25 : 3.2)));
  land = land.mul(fissure.mul(basin ? 1.68 : 2.17).clamp(-0.59, 0.58).mul(scarp).add(1));
  if (basin) {
    const layers = bedding.a.sub(0.5);
    land = land.mul(layers.mul(scarp).mul(0.94).add(1));
    detail = detail.add(vec3(0, bedding.b.sub(0.5).mul(scarp).mul(0.74), 0));
  }
  // Flatten exposed benches and steepen the lip below them without
  // changing any positions, including where the two meshes meet.
  const lip = smoothstep(11, 37, p.y).mul(smoothstep(0.59, 0.94, n.y).sub(0.43));
  const normal = basin ? normalize(n.add(vec3(0, lip.mul(0.53), 0))) : n;
  const tangent = detail.sub(normal.mul(dot(normal, detail)));
  const material = new THREE.MeshPhongNodeMaterial({ shininess: 23 });
  material.normalNode = transformNormalToView(normalize(normal.add(tangent)));
  material.colorNode = land.mul(basin ? groundLight.mul(vec3(0.81, 0.96, 1.13)) : groundLight).mul(wet.max(stain).mul(-0.47).add(1));
  material.specularNode = vec3(wet.max(stain).max(rock.mul(storm)).mul(0.063).add(0.002));
  return material;
}
