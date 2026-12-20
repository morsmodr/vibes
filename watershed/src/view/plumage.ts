import * as THREE from "three/webgpu";
import { attribute, cameraPosition, length, smoothstep, float, mix, positionLocal, varying, vec2, vec3 } from "three/tsl";
import { storm } from "./atmosphere.ts";

// Mantle, flight feathers, upper coverts, bill.
const plumages = {
  eagle:   [0x493326, 0x271f1d, 0x684a34, 0xa37d46],
  chough:  [0x202431, 0x131723, 0x343c4a, 0xf2bf37],
  swallow: [0x1c3044, 0x162032, 0x345167, 0x141718],
  hawk:    [0x684635, 0x412e25, 0x87664b, 0x473e2e],
  vulture: [0x282329, 0x584f4c, 0x443632, 0xb99c83],
  dove:    [0x816c60, 0x443b3f, 0xaa9080, 0x403941],
};
export type Species = keyof typeof plumages;
type Point = [number, number, number];

// Model in half-spans, bill forward (+Z). Separate the long primaries
// only near their tips so there's still a solid silhouette at valley scale.
export function plumage(kind: Species) {
  const eagle = kind === "eagle";
  const hawk = kind === "hawk", vulture = kind === "vulture";
  const dove = kind === "dove", swallow = kind === "swallow";
  const [mantle, flight, covert, beak] = plumages[kind];
  const vertices: number[] = [], colours: number[] = [], joints: number[] = [], index: number[] = [];
  const tint = new THREE.Color();
  function panel(joint: number, colour: number, ...corners: Point[]) {
    const start = joints.length;
    tint.setHex(colour);
    for (const p of corners) {
      vertices.push(...p);
      colours.push(tint.r, tint.g, tint.b);
      joints.push(joint);
    }
    for (let i = 2; i < corners.length; i++) index.push(start, start + i - 1, start + i);
  }

  // Keel, shoulders, nape and crown. A deeper chest than neck keeps the
  // side view legible through a bank.
  const rings = [[-.25,.032,.027,0],[-.055,.082,.078,-.013],[.103,.071,.065,0],
    [.175,.041,.041,.026],[.23,.048,.047,.043],[.27,.029,.027,.04]];
  function rim([z,w,h,y]: number[], i: number): Point {
    return [w*Math.sin(i*Math.PI/4), y+h*Math.cos(i*Math.PI/4), z];
  }
  for (let j = 1; j < rings.length; j++) {
    const a = rings[j-1], b = rings[j];
    for (let i = 0; i < 8; i++) {
      const top = i < 2 || i >= 6;
      const colour = vulture && j >= 4 ? 0x812f24
        : swallow && !top ? (j >= 3 ? 0x994c31 : 0xc6ab8a)
        : eagle && j >= 3 && top ? 0x976235 : top ? covert : mantle;
      panel(0, colour, rim(a,i), rim(a,i+1), rim(b,i+1), rim(b,i));
    }
  }
  const bill: Point = [0,eagle || hawk ? .01 : .035,kind === "chough" ? .37 : .322];
  for (let i = 0; i < 8; i++) panel(0, beak, rim(rings[5],i), rim(rings[5],i+1), bill);

  for (const side of [-1,1]) {
    const at = (x: number, z: number, y = 0): Point => [side*x,y,z];
    // Long secondaries, a shallow camber and a slightly swept wrist.
    const stations = swallow
      ? [[.02,.113,-.13],[.26,.115,-.149],[.51,.21,-.042],[.75,.105,-.06]]
      : vulture
      ? [[.025,.1,-.144],[.32,.099,-.198],[.54,.13,-.152],[.73,.141,-.115]]
      : eagle || hawk
      ? [[.024,.105,-.16],[.29,.102,-.211],[.55,.151,-.171],[.76,.113,-.148]]
      : [[.025,.1,-.15],[.27,.084,-.202],[.54,.18,-.132],[.74,.127,-.115]];
    const wing = stations.map(([x,front,back]) => [
      at(x,front), at(x,front*.6+back*.4,.024), at(x,back,-.017),
    ]);
    for (let i = 1; i < wing.length; i++) {
      const [a,b,c] = wing[i-1], [d,e,f] = wing[i];
      panel(1, dove && i > 1 ? 0xf4edda : i === 3 ? mantle : covert, a,d,e,b);
      panel(1, i === 3 || vulture ? flight : mantle, b,e,f,c);
    }
    if (swallow) {
      panel(1, flight, wing[3][0], at(1,-.18,.018), wing[3][2]);
      // Streamers separate well forward of the tips.
      panel(2, flight, at(0,-.13), at(.045,-.14), at(.175,-.68), at(0,-.32));
      continue;
    }
    const tips = eagle ? [.92,.98,1,.99,.96,.90,.83] : hawk ? [.89,.965,1,.97,.934,.88,.812]
      : vulture ? [.96,1,1,.985,.94,.86] : dove ? [1,.97,.91,.835] : [.92,1,.99,.94,.86];
    const [w,front,back] = stations[3];
    for (let i = 0; i < tips.length; i++) {
      const t = i / tips.length, step = 1 / tips.length;
      const z = front+(back-front)*t;
      const end = z-.026-.038*t;
      const length = tips[i];
      panel(1, flight, at(w-.024,z+.01,.018), at(length-.03,end+.004,.025), at(length,end-.013,.032),
        at(length-.025,end-.19*step,.024), at(w-.024,z-.31*step,-.008));
    }
    const width = hawk ? .19 : eagle ? .134 : .11;
    const end = hawk ? -.405 : dove || eagle ? -.47 : -.56;
    panel(2, hawk ? 0xa94826 : flight, at(0,-.15), at(.045,-.16), at(width,end+.05), at(width*.54,end+.01), at(0,end));
  }
  // Fade a feathered shadow from the centre to the edge. It travels
  // in the same instance as the low bird, outside the cached sun map.
  if (swallow || dove) {
    for (let i = 0; i < 8; i++) {
      const edge = (a: number): Point => [1.45*Math.cos(a),0,.84*Math.sin(a)];
      panel(3,0x08090e,[0,1,0],edge(i*Math.PI/4),edge((i+1)*Math.PI/4));
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.name = kind;
  geometry.setIndex(index);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("plume", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute("joint", new THREE.Float32BufferAttribute(joints, 1));
  return geometry;
}

// Upload only the flight pose. Each wing hinges at the shoulder and wrist,
// with a trailing hand on the recovery stroke and a separate steering tail.
export function featherMaterial() {
  const pose = attribute("pose", "vec4"), angle = attribute("attitude", "vec4");
  const beat = attribute("beat", "vec4");
  const joint = attribute("joint", "float");
  const wing = joint.equal(1).select(1, 0), tail = joint.equal(2).select(1, 0);
  const { x, y, z } = positionLocal;
  const reach = x.abs().sub(.045).max(0).mul(wing);
  const hand = reach.sub(.49).max(0);
  const arm = reach.sub(hand);
  const wrist = beat.y;
  const span = arm.mul(beat.x.cos()).add(hand.mul(wrist.cos()).mul(beat.z.cos()));
  const lift = arm.mul(beat.x.sin()).add(hand.mul(wrist.sin()));
  const u = x.add(span.sub(reach).mul(x.sign())).mul(tail.mul(beat.w).mul(.36).add(1));
  const v = y.add(lift).add(z.mul(tail).mul(beat.w).mul(-.24));
  // Keep the chord from vanishing between samples at a distance.
  // Never enlarge the wingspan or the whole bird to face the camera.
  const far = smoothstep(75,420,length(cameraPosition.sub(pose.xyz)).div(pose.w));
  const w = z.mul(far.mul(.43).add(1)).sub(hand.mul(beat.z.sin()));

  function rotate(a: THREE.Node<"float">, b: THREE.Node<"float">, theta: THREE.Node<"float">) {
    const c = theta.cos(), s = theta.sin();
    return vec2(a.mul(c).sub(b.mul(s)), a.mul(s).add(b.mul(c)));
  }
  const roll = rotate(u, v, angle.z);
  const pitch = rotate(w, roll.y, angle.y);
  const yaw = rotate(pitch.x, roll.x, angle.x);
  const material = new THREE.MeshBasicNodeMaterial({
    side: THREE.DoubleSide, transparent: true, forceSinglePass: true,
  });
  const shadow = attribute("shade","vec4"), onGround = joint.equal(3);
  const offset = rotate(z,x,angle.x).mul(pose.w);
  const projected = vec3(offset.y,0,offset.x).add(shadow.xyz);
  const flying = vec3(yaw.y,pitch.y,yaw.x).mul(pose.w).add(pose.xyz);
  material.positionNode = onGround.select(projected,flying);
  const light = angle.z.add(beat.x.mul(x.sign()).mul(wing)).sin().mul(angle.x.cos()).mul(.42).add(1);
  material.colorNode = varying(attribute("plume","vec3").mul(light)).mul(mix(float(1.2),float(.66),storm));
  material.opacityNode = varying(angle.w.mul(onGround.select(y.mul(shadow.w),1)));
  return material;
}
