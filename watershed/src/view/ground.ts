import { basin } from "./place.ts";
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, dot, float, length, mix, normalWorldGeometry, normalize, positionWorld, sin, smoothstep, texture, transformNormalToView, vec2, vec3 } from "three/tsl";
import { field, groundLight, storm } from "./atmosphere.ts";
import { fractures } from "./stone.ts";

// Shading only. The surface used for picking and flow stays at the simulated height.
export function ground(wet: THREE.Node<"float">, shore: THREE.Node<"float">) {
  const p = positionWorld, n = normalWorldGeometry;
  const close = smoothstep(105, 335, length(p.sub(cameraPosition))).oneMinus();
  const turf = attribute("color", "vec3");
  const noise = texture(field, p.xz.mul(0.017).add(p.y.mul(0.009))).r.sub(0.5);
  const grain = texture(field, p.xz.mul(0.117).add(p.y.mul(0.036))).r.sub(0.5);
  // Tilt the bedding planes across the catchment. Split them along joints,
  // with a second, finer scale of debris on the benches and beaches.
  const bend = noise.mul(2.8).add(grain.mul(0.32));
  const plane = p.xz.add(bend);
  const weights = n.mul(n);
  const fold = p.y.add(p.x.mul(0.14)).sub(p.z.mul(0.045)).add(noise.mul(2.3)).add(grain.mul(0.46));
  // Weight each projection by the squared normal. Read the finer rubble
  // from above only, where it settles on benches and in the channel.
  const top = texture(fractures, plane.mul(0.034));
  const side = texture(fractures, vec2(p.z.add(bend), fold.mul(2.45)).mul(0.027));
  const face = texture(fractures, vec2(p.x.add(bend), fold.mul(2.45)).mul(0.027));
  const slab = top.mul(weights.y).add(side.mul(weights.x)).add(face.mul(weights.z));
  const chip = texture(fractures, plane.mul(0.179).add(slab.b.mul(0.008)));
  const patch = noise.mul(0.44).add(grain.mul(0.26)).add(slab.a.sub(0.5).mul(0.09));
  const rock = smoothstep(0.054, 0.175, n.y.oneMinus()
    .add(patch.mul(smoothstep(0.005, 0.086, n.y.oneMinus()).mul(0.81).add(0.19))))
    .mul(smoothstep(31, 46, p.y).oneMinus()).mul(close.mul(0.65).add(0.35));
  const strata = sin(fold.mul(2.6)).mul(0.138).add(sin(fold.mul(5.5)).mul(0.096));
  const mineral = slab.a.mul(0.52).add(strata).add(0.205).add(grain).clamp();
  const beds = mix(basin ? vec3(0.21, 0.045, 0.019) : vec3(0.056, 0.072, 0.084),
    basin ? vec3(0.96, 0.39, 0.145) : vec3(0.54, 0.46, 0.34), mineral);
  const relief = slab.b.mul(1.36).add(chip.b.mul(0.54)).sub(0.082).max(0.09);
  const stone = beds.mul(mix(float(1), relief, close)).mul(storm.mul(-0.36).add(1));

  // Grain size varies across the bank. Blend small stones and silt
  // through the larger cobbles instead of tiling every wet cell alike.
  const sand = texture(fractures, p.xz.mul(vec2(0.497, 0.671)).add(grain.mul(0.09)));
  const coarse = smoothstep(-0.11, 0.19, noise.add(grain).add(slab.a.sub(0.5).mul(0.3)));
  const bar = smoothstep(0.09, 0.68, shore.add(grain.mul(0.64)).add(sand.a.sub(0.5).mul(0.24)));
  const gravel = mix(sand, chip, coarse.mul(0.79));
  const gritColor = mix(basin ? vec3(0.32, 0.135, 0.062) : vec3(0.165, 0.141, 0.108),
    basin ? vec3(0.95, 0.62, 0.29) : vec3(0.73, 0.68, 0.53),
    smoothstep(0.03, 0.92, gravel.a.add(noise).add(grain))).mul(gravel.b.add(0.36));
  const sheltered = smoothstep(-0.17, 0.14, noise.add(grain.mul(0.55)).add(n.x.mul(0.18)));
  const tint = mix(vec3(0.34, 0.66, 0.68), vec3(1.24, 1.07, 0.71), sheltered);
  // Fine, wind-combed turf. Keep the hard mineral boundaries off the meadow
  // even at the closest orbit, where the gravel spans several pixels.
  const blades = texture(field, p.xz.mul(vec2(0.41, 0.26)).add(grain.mul(1.01)).add(noise.mul(0.74)));
  const grass = turf.mul(mix(vec3(1), tint.mul(blades.r.sub(0.5).mul(0.84).add(1)), close));
  const bank = basin ? mix(grass, vec3(0.085, 0.23, 0.09), smoothstep(0.02, 0.4, shore)) : grass;
  const mud = wet.mul(bar.oneMinus()).mul(0.73);
  const soil = mix(bank, vec3(0.11, 0.071, 0.046), mud);
  const land = mix(mix(soil, gritColor, bar), stone, rock);

  // Project the slopes of the blended layers onto the local tangent plane.
  const a = top.rg.sub(0.5).mul(weights.y);
  const b = side.rg.sub(0.5).mul(weights.x);
  const c = face.rg.sub(0.5).mul(weights.z);
  const joint = vec3(a.x.add(c.x), b.y.add(c.y).mul(1.5), a.y.add(b.x));
  const grit = gravel.rg.sub(0.5).mul(rock.mul(0.56).add(bar.mul(0.67)));
  const fine = grit.add(blades.gb.sub(0.5).mul(rock.oneMinus()).mul(0.32));
  const gradient = joint.mul(rock.mul(1.67)).add(vec3(fine.x, 0, fine.y));
  const tangent = gradient.sub(n.mul(dot(n, gradient)));
  const material = new THREE.MeshStandardNodeMaterial();
  material.normalNode = transformNormalToView(normalize(n.add(tangent.mul(close))));
  material.colorNode = land.mul(groundLight).mul(wet.mul(-0.44).add(1));
  material.roughnessNode = mix(float(0.95), float(0.46), wet.max(rock.mul(storm)));
  return material;
}
