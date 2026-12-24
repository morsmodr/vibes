import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cross, float, instanceIndex, positionLocal, smoothstep, uniform, uv, varying, vec3 } from "three/tsl";
import { seededRandom } from "../random.ts";
import { clock, storm } from "./atmosphere.ts";
import { key, study } from "./place.ts";
import { rainVelocity } from "./wind.ts";

// Tile one volume around the eye. The drops stay in world space through
// an orbit and vanish before crossing the far side of the tile.
const span = 96;
const count = 8192;
const firstDrop = .08, densityRange = .8;

export function fallingRain(scene: THREE.Scene, camera: THREE.Camera, renderer: THREE.WebGPURenderer) {
  const plane = new THREE.PlaneGeometry();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(plane.index);
  geometry.setAttribute("position", plane.attributes.position);
  geometry.setAttribute("uv", plane.attributes.uv);
  geometry.instanceCount = count;
  const random = seededRandom(key ^ 0xd434eb);
  const seeds = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  for (let i = 0; i < count; i++) seeds.setXYZW(i, random(), random(), random(), random());
  geometry.setAttribute("drop", seeds);

  const air = uniform(new THREE.Vector2());
  const drift = uniform(new THREE.Vector2());
  const drop = attribute("drop", "vec4");
  const speed = drop.w.mul(5).add(12);
  const travel = vec3(drift.x, clock.mul(speed).negate(), drift.y);
  const delta = drop.xyz.add(travel.sub(cameraPosition).div(span)).fract().sub(.5).mul(span);
  const distance = delta.length();

  // A short exposure along the actual trajectory. Foreshortening takes
  // care of overhead views and a soft edge keeps thin streaks from flashing.
  const velocity = vec3(air.x, speed.negate(), air.y);
  const across = cross(delta, velocity);
  const side = across.div(across.length().max(.01));
  const width = distance.mul(.0016).add(.012);
  const trail = velocity.mul(positionLocal.y.mul(.029));
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  material.positionNode = cameraPosition.add(delta).add(trail).add(side.mul(positionLocal.x.mul(width)));
  const fade = smoothstep(6, 17, distance).mul(smoothstep(28, 47, distance).oneMinus());
  // Bring successive drops in softly as the cloud cover thickens.
  const onset = float(instanceIndex).mul(densityRange / count).add(firstDrop);
  const active = smoothstep(0, .12, storm.sub(onset));
  const strength = active.mul(storm.mul(.09).add(.085));
  const edge = uv().sub(.5).abs().mul(2).oneMinus();
  material.colorNode = vec3(.65, .75, .86);
  material.opacityNode = varying(fade.mul(strength).mul(drop.w.mul(.5).add(.5)))
    .mul(edge.x).mul(smoothstep(0, .6, edge.y));

  const rain = new THREE.Mesh(geometry, material);
  rain.name = "Falling rain";
  rain.frustumCulled = false;
  rain.layers.set(1); // leave the overhead home map clear
  camera.layers.enable(1);
  rain.renderOrder = 4;

  // Compile off-scene after landing, before the first shower. The still
  // landscape viewer needs its weather synchronously on its first frame.
  function attach() {
    rain.visible = false;
    scene.add(rain);
  }
  if (study) attach();
  else {
    const warm = (scene.userData.warmObject as ((obj: THREE.Object3D) => Promise<void>) | undefined);
    void (warm ? warm(rain) : renderer.compileAsync(rain, camera, scene)).catch(error => {
      console.warn("Falling back to first-shower compilation", error);
    }).then(attach);
  }

  return (dt: number, still: boolean) => {
    if (!rain.parent) return;
    rain.visible = !still && storm.value > firstDrop;
    if (!rain.visible) return;
    geometry.instanceCount = Math.min(count, Math.ceil(count * (storm.value - firstDrop) / densityRange));
    rainVelocity(clock.value, storm.value, air.value);
    // Integrate the changing wind instead of multiplying it by the age
    // of the scene, which would throw drops sideways on every gust.
    if (dt < 1) drift.value.addScaledVector(air.value, dt);
  };
}
