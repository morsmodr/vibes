// Lighting for land seen at a distance. Rock, soil and snow are rough and never
// metal, and nothing here reflects a surrounding. This keeps the two parts of
// three's standard model that show on such ground, the diffuse light and the
// broad glint of each lamp, and leaves out the rest, which was costing up to a
// tenth of a frame. The two must match, for they meet on open ground.
import * as THREE from "three/webgpu";
import { diffuseColor, float, normalView, positionViewDirection } from "three/tsl";

class EarthLighting extends THREE.LightingModel {
  constructor(private roughness: THREE.Node<"float">) {
    super();
  }

  override direct({ lightDirection, lightColor, reflectedLight }: THREE.LightingModelDirectInput) {
    const toward = lightDirection as THREE.Node<"vec3">, colour = lightColor as THREE.Node<"vec3">;
    const half = toward.add(positionViewDirection).normalize();
    const nl = normalView.dot(toward).clamp(), nv = normalView.dot(positionViewDirection).clamp();
    const nh = normalView.dot(half).clamp(), away = positionViewDirection.dot(half).clamp().oneMinus();
    const fresnel = away.mul(away).mul(away).mul(away).mul(away).mul(0.96).add(0.04);
    const alpha = this.roughness.mul(this.roughness), a2 = alpha.mul(alpha);
    const spread = nh.mul(nh).mul(a2.oneMinus()).oneMinus();
    const shade = (n: THREE.Node<"float">) => n.mul(n).mul(a2.oneMinus()).add(a2).sqrt();
    const seen = float(0.5).div(nl.mul(shade(nv)).add(nv.mul(shade(nl))).max(1e-4));
    const lit = colour.mul(nl).mul(1 / Math.PI).toVar();
    const { directDiffuse, directSpecular } = reflectedLight as unknown as { directDiffuse: THREE.Node<"vec3">; directSpecular: THREE.Node<"vec3"> };
    directDiffuse.addAssign(lit.mul(diffuseColor.rgb).mul(fresnel.oneMinus()));
    directSpecular.addAssign(lit.mul(fresnel.mul(seen).mul(a2).div(spread.mul(spread))));
  }

  override indirect(builder: THREE.NodeBuilder) {
    const { ambientOcclusion, irradiance, reflectedLight } = builder.context as unknown as {
      ambientOcclusion: THREE.Node<"float">; irradiance: THREE.Node<"vec3">; reflectedLight: { indirectDiffuse: THREE.Node<"vec3"> };
    };
    // The glint of the whole sky takes about a twentieth from the soil's own colour.
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(diffuseColor.rgb).mul(0.95 / Math.PI).mul(ambientOcclusion));
  }
}

export class EarthMaterial extends THREE.MeshLambertNodeMaterial {
  roughnessNode: THREE.Node<"float"> = float(0.85);

  override setupLightingModel() {
    return new EarthLighting(this.roughnessNode) as unknown as THREE.PhongLightingModel;
  }
}
