import { basin } from "./place.ts";
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, float, length, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, vec3 } from "three/tsl";
import { field, groundLight, storm } from "./atmosphere.ts";

// One material across the seam. Rock cuts expose folded beds, talus collects
// below them and gravel is visible on the shallow side of a river bend.
export function ground(wet: THREE.Node<"float">, shore: THREE.Node<"float">) {
  const p = positionWorld;
  const slope = normalWorldGeometry.y.oneMinus();
  const turf = attribute("color", "vec3");
  const noise = texture(field, p.xz.mul(0.026).add(p.y.mul(0.014))).r.sub(0.5);
  const grain = texture(field, p.xz.mul(0.22).add(p.y.mul(0.17))).r.sub(0.5);
  const close = smoothstep(70, 285, length(p.sub(cameraPosition))).oneMinus();
  const rock = smoothstep(0.09, 0.28, slope.add(noise.mul(0.22)).add(grain.mul(0.14)))
    .mul(smoothstep(31, 46, p.y).oneMinus());
  const fold = p.y.add(p.x.mul(0.14)).sub(p.z.mul(0.045)).add(noise.mul(1.65));
  const ledge = smoothstep(0.46, 0.98, sin(fold.mul(4.1).add(grain)));
  const beds = mix(basin ? vec3(0.21, 0.045, 0.019) : vec3(0.12, 0.133, 0.128),
    basin ? vec3(0.96, 0.39, 0.145) : vec3(0.46, 0.38, 0.255),
    sin(fold.mul(1.6)).mul(0.22).add(0.49).add(grain));
  const stone = beds.mul(float(1).sub(ledge.mul(0.56).mul(close))).mul(storm.mul(-0.4).add(1));
  const shoreMix = smoothstep(0.18, 0.81, shore.add(noise.mul(0.32)));
  const gravel = mix(vec3(0.14, 0.105, 0.062), vec3(0.72, 0.6, 0.38),
    smoothstep(-0.14, 0.18, grain.add(noise)));
  const grass = turf.mul(noise.mul(0.32).add(grain.mul(0.39)).mul(close).add(1));
  const bank = basin ? mix(grass, vec3(0.085, 0.23, 0.09), smoothstep(0.02, 0.4, shore)) : grass;
  const land = mix(bank, stone, rock.mul(close.mul(0.5).add(0.5)));
  const material = new THREE.MeshStandardNodeMaterial();
  material.colorNode = mix(land, gravel, shoreMix.mul(rock.oneMinus())).mul(groundLight)
    .mul(wet.mul(-0.44).add(1));
  material.roughnessNode = mix(float(0.95), float(0.46), wet.max(rock.mul(storm)));
  return material;
}
