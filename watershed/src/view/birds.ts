import * as THREE from "three/webgpu";
import { seededRandom } from "../random.ts";
import { clock, storm } from "./atmosphere.ts";
import { bearing, pitch as sunSlope } from "./light.ts";
import { airVelocity } from "./wind.ts";
import { basin, key } from "./place.ts";
import { featherMaterial, plumage, type Species } from "./plumage.ts";

const { sin, cos, PI, abs } = Math;
const { smoothstep, clamp } = THREE.MathUtils;
const tau = PI * 2;
const capacity = 11;
const gravity = 9.81 * .41; // .41 world units per metre
type Ground = (x: number, z: number) => number;

// The .82-unit doorway is about two metres tall. Half-span is measured
// in world units. Frequency is the active beat, not averaged over glides.
const species = {
  eagle:   { span: .44,  hz: 2.35, lift: 37, speed: 5.8, seconds: 19, group: [1,1], orbit: 19 },
  chough:  { span: .166, hz: 4.6,  lift: 30, speed: 6.9, seconds: 14, group: [4,9], orbit: 0 },
  swallow: { span: .065, hz: 7.6,  lift: 7,  speed: 5.2, seconds: 9,  group: [2,5], orbit: 0 },
  hawk:    { span: .27,  hz: 3.1,  lift: 32, speed: 5.5, seconds: 16, group: [1,1], orbit: 14 },
  vulture: { span: .384, hz: 2.6,  lift: 36, speed: 5.2, seconds: 21, group: [1,3], orbit: 23 },
  dove:    { span: .106, hz: 6.3,  lift: 12, speed: 7.3, seconds: 11, group: [3,7], orbit: 0 },
};
// Alternate a travelling flock with local flights. The doves also feed
// low in the canyon, where a player looking closer can see their shadows.
const travellers = basin ? "dove" : "chough";
const local: Species[] = basin ? ["hawk","vulture","dove"] : ["eagle","swallow"];
const kinds = [...new Set<Species>([travellers, ...local])];

type Crossing = { eye: THREE.Vector3; forward: THREE.Vector3; slope: number };

function route(kind: Species, x: number, z: number, ground: Ground, random: () => number, crossing?: Crossing) {
  const { group, lift, speed, orbit } = species[kind];
  const seconds = crossing ? 10 : species[kind].seconds;
  const count = crossing ? 7 + Math.floor(random() * 5)
    : group[0] + Math.floor(random() * (group[1] - group[0] + 1));
  const turn = random() < .5 ? 1 : -1;
  const phase = random()*tau;
  const wind = airVelocity(clock.value, storm.value, new THREE.Vector2());
  const forward = Math.sign(wind.x);
  const center = clamp(x + (random()-.5)*32,-54,54);
  const low = !crossing && (kind === "swallow" || kind === "dove");
  const near = low ? clamp(z+random()*12,-66,70) : clamp(z+60+random()*12,36,93);
  const radius = orbit*(.84+random()*.32);
  const points: THREE.Vector3[] = [];
  const distance = (basin ? 18 : 23) + random()*4;
  const altitude = .164 + random()*.026;
  const direction = random() < .5 ? 1 : -1;
  // Sample the whole pass before takeoff. Spread climbs ahead of ridges
  // and descents beyond them instead of bobbing over individual trees.
  for (let i = 0; i <= seconds*4; i++) {
    const t = i/3, u = t-seconds/2;
    if (crossing) {
      // A curved traverse of the sunlit pass. Pick a corridor once from
      // the arrival bearing. Orbiting later never drags the birds along.
      const { eye, forward: axis, slope } = crossing;
      const along = distance + turn*1.6*u + 2.65*sin(.83*u+phase);
      const across = direction*speed*.82*u;
      const px = eye.x + axis.x*along - axis.z*across - wind.x*seconds/2;
      const pz = eye.z + axis.z*along + axis.x*across - wind.y*seconds/2;
      const height = eye.y + along*(altitude-slope) + .65*sin(.47*u+phase);
      points.push(new THREE.Vector3(px, Math.max(height,ground(px+wind.x*t,pz+wind.y*t)+10), pz));
      continue;
    }
    const a = phase + turn*u*speed/(radius || 1);
    const sweep = kind === "swallow" ? 3.5*sin(u*1.38+phase) : kind === "dove" ? 1.8*sin(u*.6+phase) : 7*sin(u*.52+phase);
    const px = center - wind.x*seconds/2 + (orbit ? radius*sin(a) : forward*speed*u);
    const pz = near - wind.y*seconds/2 + (orbit ? radius*cos(a) : sweep+turn*1.9*u);
    // Estimate the corridor under the moving air mass. The live wind and
    // the ground under each bird are sampled again during flight.
    const gx = px+wind.x*t, gz = pz+wind.y*t;
    let floor = ground(gx,gz);
    const margin = low ? 3 : 6;
    for (let j = 0; j < 8; j++) floor = Math.max(floor, ground(gx+margin*cos(j*PI/4),gz+margin*sin(j*PI/4)));
    points.push(new THREE.Vector3(px, floor+lift, pz));
  }
  for (let i = 1; i < points.length; i++) points[i].y = Math.max(points[i].y,points[i-1].y-.45);
  for (let i = points.length-2; i >= 0; i--) points[i].y = Math.max(points[i].y,points[i+1].y-.45);
  const path = new THREE.CatmullRomCurve3(points, false, "catmullrom");
  const flock = Array.from({ length: count }, (_, i) => ({
    offset: (i%2 ? 1 : -1)*Math.ceil(i/2)*(low ? .68 : kind === "vulture" ? 4 : 1.12), lag: random()*.4+i*(crossing ? .097 : .08),
    level: (random()-.5)*(crossing ? 2.3 : 3), phase: random()*tau, scale: .94+random()*.12,
    progress: 0, height: points[0].y, climb: 0, speed: 1, effort: 0, cycle: random()*tau,
  }));
  return { kind, path, flock, seconds, low, drift: new THREE.Vector2() };
}

// The spline guides the heading. Integrate airspeed and altitude instead
// of pinning birds to its height. Banking spends lift, drag costs speed,
// and descending converts height back into speed. A downstroke adds both.
function fly(bird: ReturnType<typeof route>["flock"][number], dt: number, kind: Species,
    bank: number, rise: number, target: number, time: number) {
  const { orbit, speed, hz } = species[kind];
  const p = bird.phase;
  const burst = orbit ? smoothstep(sin(time*.86+p),kind === "vulture" ? .94 : .8,1)
    : smoothstep(sin(time*2+p),-1,kind === "dove" ? -.36 : .25);
  const recover = smoothstep(target-bird.height,.8,3) + smoothstep(1-bird.speed,.1,.21);
  bird.effort += (Math.min(1,burst+recover)-bird.effort)*(1-Math.exp(-dt*9));
  bird.cycle = (bird.cycle + dt*hz*tau*(1+.027*sin(p))) % tau;
  const thrust = bird.effort*(1-.46*cos(bird.cycle));
  const trim = clamp((target-bird.height)*.18, -.45,.4);
  const lift = gravity*bird.speed**2*cos(bank)*(1+trim+.19*thrust);
  const drag = orbit ? .09 : .24;
  const climb = bird.climb-rise;
  bird.climb += (lift-gravity-1.5*climb)*dt;
  bird.height += bird.climb*dt;
  const drive = thrust*.37 - drag*bird.speed**2 - gravity*climb/(speed*speed);
  bird.speed = clamp(bird.speed + dt*drive,.78,1.23);
  bird.progress += dt*bird.speed;
  return Math.atan2(bird.climb,speed*bird.speed);
}

// Only try a shadow for a low pass over nearby, nearly level ground.
// Re-intersect the sun ray with the edited surface. Suppress missed
// intersections and steep banks where a horizontal footprint would float.
function shadowAt(shade: THREE.InstancedBufferAttribute, index: number, ground: Ground,
    point: THREE.Vector3, floor: number) {
  let h = floor, x = point.x, z = point.z;
  for (let i = 0; i < 3; i++) {
    const run = (point.y-h)/sunSlope;
    x = point.x-bearing*run;
    z = point.z+run;
    h = ground(x,z);
  }
  const miss = abs(point.y-h-(z-point.z)*sunSlope);
  const slope = abs(ground(x+.15,z)-ground(x-.15,z)) + abs(ground(x,z+.15)-ground(x,z-.15));
  const fade = (1-smoothstep(miss+slope,.015,.1))*(1-smoothstep(point.y-h,10,24));
  shade.setXYZW(index,x,h+.041,z,.32*fade);
}

export function createBirds(
  scene: THREE.Scene,
  camera: THREE.Camera,
  focus: THREE.Vector3,
  ground: Ground,
  renderer?: THREE.WebGPURenderer,
) {
  const random = seededRandom(key ^ 0xad9279b1);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const material = featherMaterial();
  const slot = () => new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
  const pose = slot(), attitude = slot(), beat = slot(), shade = slot();
  const shapes = new Map(kinds.map(kind => {
    const geometry = plumage(kind);
    geometry.instanceCount = 0;
    geometry.setAttribute("pose",pose);
    geometry.setAttribute("attitude",attitude);
    geometry.setAttribute("beat",beat);
    geometry.setAttribute("shade",shade);
    return [kind,geometry] as const;
  }));
  const mesh = new THREE.Mesh(shapes.get(travellers),material);
  mesh.name = "Valley birds";
  mesh.renderOrder = 4; // in front of transparent water, behind home symbols
  mesh.layers.set(1); // omit from the overhead home map
  mesh.frustumCulled = false;
  mesh.visible = false;
  // Precompile feather shader off-scene before attaching so renderer.render never
  // encounters an uncompiled or uninitialized instanced geometry during play.
  let compiled = !renderer || still.matches;
  if (renderer && !still.matches) {
    mesh.geometry.instanceCount = 1;
    mesh.visible = true;
    const warm = (scene.userData.warmObject as ((obj: THREE.Object3D) => Promise<void>) | undefined);
    void (warm ? warm(mesh) : renderer.compileAsync(mesh, camera, scene))
      .catch(() => {})
      .finally(() => {
        mesh.geometry.instanceCount = 0;
        mesh.visible = false;
        scene.add(mesh);
        compiled = true;
      });
  } else {
    scene.add(mesh);
  }
  const x = focus.x, z = focus.z;
  const eye = camera.position.clone();
  const forward = focus.clone().sub(eye).setY(0);
  const slope = (eye.y-focus.y)/Math.max(1,forward.length());
  const crossing = { eye, forward: forward.normalize(), slope };
  const air = new THREE.Vector2();
  const here = new THREE.Vector3(), before = here.clone(), after = here.clone();
  let pass: ReturnType<typeof route> | undefined, next = 0, age = -.75;
  return (dt: number) => {
    if (!compiled) return;
    mesh.visible = false;
    if (still.matches) return;
    age += dt;
    if (age < 0) return;
    if (!pass) {
      if (storm.value > .45) { age = -2; return; }
      const traverse = next % 2 === 0;
      const kind = traverse ? travellers : local[(next-1)/2];
      mesh.geometry = shapes.get(kind)!;
      pass = route(kind,x,z,ground,random,traverse ? crossing : undefined);
      next = (next+1) % (2*local.length);
    }
    const { path, kind, flock, seconds } = pass;
    const { span, orbit } = species[kind];
    const alpha = smoothstep(age,0,1.5)*smoothstep(seconds-age,0,1.5)*(1-smoothstep(storm.value,.35,.82));
    if (age >= seconds || storm.value >= .82) {
      pass = undefined;
      age = -3-random()*4;
      if (storm.value >= .82) next -= next % 2;
      return;
    }
    airVelocity(clock.value, storm.value, air);
    pass.drift.addScaledVector(air,dt);
    let count = 0;
    for (const bird of flock) {
      const t = age-bird.lag, p = bird.phase;
      if (t < 0) continue;
      const progress = bird.progress, duration = seconds*4/3;
      path.getPoint(progress/duration,here);
      path.getPoint(Math.max(0,progress-.32)/duration,before);
      path.getPoint((progress+.32)/duration,after);
      const dx = after.x-before.x, dz = after.z-before.z;
      const yaw = Math.atan2(dx,dz);
      const cross = (here.z-before.z)*(after.x-here.x) - (here.x-before.x)*(after.z-here.z);
      const curvature = -2*cross/(.32**2*Math.max(.1,Math.hypot(dx,dz)));
      const bank = clamp(Math.atan2(curvature * bird.speed**2,gravity),-.78,.78);
      const flocking = flock.length > 1;
      const side = bird.offset + (flocking ? .55*sin(t*.91+p) : 0);
      here.x += pass.drift.x + side*cos(yaw);
      here.z += pass.drift.y - side*sin(yaw);
      const floor = ground(here.x,here.z);
      const upwind = ground(here.x-air.x*3,here.z-air.y*3);
      const ridge = clamp((floor-upwind)*.17,-.35,.9);
      const thermal = orbit ? .52+.38*sin(t*.39+p) : .05;
      const rise = ridge + thermal*(1-storm.value);
      const target = here.y + bird.level + (flocking ? .94*sin(t*1.5+p) : .15*t) - storm.value*4;
      const pitch = fly(bird,dt,kind,bank,rise,Math.max(floor+6,target),t);
      here.y = bird.height;
      const distance = camera.position.distanceTo(here);
      const opacity = (1-smoothstep(distance/span,690,1360))*alpha*smoothstep(t,0,.8)*smoothstep(distance,4,15)
        *smoothstep(here.y-floor,4.7,7);
      if (opacity < .005) continue;
      const { cycle, effort } = bird;
      const shoulder = (kind === "vulture" ? .235 : .088) + .034*sin(t*2+p) + effort*(.13+.69*sin(cycle));
      const wrist = (kind === "vulture" ? .19 : .056) + effort*(.91*sin(cycle-.72)-.05);
      const fold = effort*(.32+.29*cos(cycle));
      pose.setXYZW(count,here.x,here.y-.024*effort*sin(cycle),here.z,span*bird.scale);
      const rock = kind === "vulture" ? .19*sin(t*2.5+p) : .065*sin(t*2.1+p);
      attitude.setXYZW(count,yaw,pitch+.045,bank+rock,opacity);
      beat.setXYZW(count,shoulder,wrist,fold,abs(bank)+effort*.22);
      if (pass.low) shadowAt(shade,count,ground,here,floor);
      else if (kind === "dove") shade.setXYZW(count,0,0,0,0);
      count++;
    }
    if (count) {
      mesh.geometry.instanceCount = count;
      if (kind === "swallow" || kind === "dove") shade.needsUpdate = true;
      pose.needsUpdate = attitude.needsUpdate = beat.needsUpdate = true;
      mesh.visible = true;
    }
  };
}
