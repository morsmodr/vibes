import * as THREE from "three/webgpu";
import { attribute, cameraPosition, cameraWorldMatrix, length, mix, positionLocal, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import { clock, cloudOffset, field, storm } from "./atmosphere.ts";
import { basin } from "./place.ts";

// One draw for the village. Sample the plume more closely near the flue.
// Each sample represents a fixed age, so no particle ever resets on screen.
const SAMPLES = 24;
export function chimneySmoke(scene: THREE.Scene, homes: number) {
  const plane = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(plane.index);
  geometry.setAttribute("position", plane.attributes.position);
  geometry.setAttribute("uv", plane.attributes.uv);
  geometry.instanceCount = homes * SAMPLES;
  const sources = new THREE.InstancedBufferAttribute(new Float32Array(geometry.instanceCount * 4), 4);
  const ages = new THREE.InstancedBufferAttribute(new Float32Array(geometry.instanceCount), 1);
  for (let i = 0; i < ages.count; i++) {
    const u = (i % SAMPLES + .5) / SAMPLES;
    ages.setX(i, u * (.48 + .52 * u));
  }
  geometry.setAttribute("hearth", sources);
  geometry.setAttribute("age", ages);

  const hearth = attribute("hearth", "vec4"), t = attribute("age", "float");
  const phase = hearth.x.mul(.63).add(hearth.z.mul(.47));
  const lifetime = basin ? 2.25 : 2.8;
  const birth = clock.sub(t.mul(lifetime));
  // Moving cloud texture coordinates run opposite to world-space motion.
  // Hot air rises almost vertically before the breeze carries it away.
  const breeze = cloudOffset(birth).sub(cloudOffset(clock)).mul(360);
  const drift = breeze.mul(t.mul(.51).add(.08)).mul(storm.mul(.86).add(1));
  const curl = birth.mul(2.45).add(phase).add(birth.mul(.76).add(phase).sin().mul(.55));
  const eddies = vec2(curl.sin().add(curl.mul(2.37).sin().mul(.35)), curl.mul(1.41).cos()).mul(t.mul(.28));
  const offset = drift.add(eddies);
  const rise = t.mul(basin ? 2.18 : 2.85).mul(storm.mul(-.29).add(1));
  const width = t.mul(.82).add(t.mul(t).mul(.87)).add(.235);
  const billow = curl.mul(1.57).sin().mul(.15).add(1);
  const size = width.mul(billow).mul(storm.mul(.25).add(1));
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
  const facing = cameraWorldMatrix.mul(vec4(positionLocal.xy.mul(size), 0, 0)).xyz;
  material.positionNode = hearth.xyz.add(vec3(offset.x, rise, offset.y)).add(facing);

  // Let the last wisp drift away when a home floods. Reuse the fine cloud
  // noise to soften the edges without adding a sprite sheet or a new clock.
  const alive = smoothstep(0, .3, birth.sub(hearth.w)).oneMinus();
  const near = smoothstep(135, 280, length(cameraPosition.sub(hearth.xyz))).oneMinus();
  const draft = birth.mul(1.17).add(phase).sin().mul(.15).add(.87);
  const density = smoothstep(.06, 1, t).oneMinus().mul(billow).mul(draft).mul(alive).mul(near);
  const flow = varying(vec2(phase.mul(.17), birth.mul(.092)));
  const noise = texture(field, uv().mul(.18).add(flow)).a.sub(.5);
  const radius = length(uv().sub(.5)).add(noise.mul(.13));
  const soft = smoothstep(.01, .49, radius).oneMinus();
  material.opacityNode = varying(density).mul(soft).mul(soft).mul(storm.mul(-.35).add(1)).mul(basin ? .078 : .115);
  const ash = basin ? vec3(.75, .68, .6) : vec3(.72, .76, .78);
  material.colorNode = mix(ash, vec3(.47, .52, .58), storm);
  const smoke = new THREE.Mesh(geometry, material);
  smoke.name = "Chimney smoke";
  smoke.frustumCulled = false;
  smoke.renderOrder = 3;
  smoke.layers.set(1); // omit from the overhead home map
  scene.add(smoke);

  // XYZ holds the world-space outlet, W the last time it emitted smoke.
  return (id: number, flue: THREE.Vector3, lost: boolean, still: boolean) => {
    const first = id * SAMPLES;
    const last = sources.getW(first);
    const end = !lost ? 1e9 : still ? -lifetime - 1 : Math.min(last, Math.fround(clock.value));
    if (last === end && sources.getY(first) === Math.fround(flue.y)
      && sources.getX(first) === Math.fround(flue.x) && sources.getZ(first) === Math.fround(flue.z)) return;
    for (let i = first; i < first + SAMPLES; i++) sources.setXYZW(i, flue.x, flue.y, flue.z, end);
    sources.needsUpdate = true;
  };
}
