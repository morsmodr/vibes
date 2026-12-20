import * as THREE from "three/webgpu";
import { attribute, mix, positionLocal, texture, uniform, vec3 } from "three/tsl";
import type { Farm } from "../farms.ts";
import { seededRandom } from "../random.ts";
import { field, groundLight } from "./atmosphere.ts";
import { basin } from "./place.ts";
import { layout, type Plot } from "./plot.ts";

// Leaf, sunlit tips and the cut or shaded earth between rows.
const palette = {
  rye: [0xc49a41, 0xf3d17a, 0x856644],
  hay: [0x83a14b, 0xdbbb66, 0x778246],
  vines: [0x527432, 0x9cb54a, 0x9f7956],
  maize: [0x688937, 0xcac560, 0x88543a],
  chile: [0x386537, 0x739342, 0x97634b],
  alfalfa: [0x398361, 0x60aa66, 0x865b39],
};
type Vertex = [number, number, number];

function cropMaterial() {
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: .5 });
  // Every crop has the same vertex layout. Reuse the compiled graph while
  // binding the health, stress and water of this particular field per draw.
  const state = uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => object!.userData.cropState);
  const growth = state.x, stress = state.y, wet = state.z;
  const cover = attribute("canopy", "vec3");
  material.positionNode = positionLocal.add(vec3(0, cover.y.mul(growth.sub(1)), 0));
  const base = attribute("color", "vec3");
  const tint = mix(base, vec3(.31,.145,.048), cover.x.mul(stress));
  // A mipmapped grain breaks up the soil and feathers its last few
  // inches back to the native ground. Leave flood coverage to the water.
  const grit = texture(field, positionLocal.xz.mul(.31));
  const surface = tint.mul(grit.g.mul(.88).add(grit.a.mul(.62)).add(.25)).mul(wet.mul(-.55).add(1));
  material.opacityNode = cover.z.add(grit.b.sub(.5).mul(.86));
  material.colorNode = surface.mul(groundLight.mul(.41).add(.58));
  material.emissiveNode = surface.mul(cover.x.mul(.14).add(.055));
  return material;
}
const material = cropMaterial();

// Let the valley's initial compile pass include the shared field shader.
// Match the attribute layout without drawing a field or building any rows.
export function primeCrops(scene: THREE.Scene) {
  const geometry = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "color", "canopy"]) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute([0, 0, 0], 3));
  }
  geometry.setIndex([0]);
  geometry.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.cropState = new THREE.Vector3();
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.onAfterRender = () => { mesh.visible = false; };
  scene.add(mesh);
}

export function cropMesh(plot: Plot, elevation: (x: number, y: number) => number) {
  const { crop } = plot;
  const random = seededRandom(plot.seed);
  const { point, rows, row } = layout(plot);
  const [leaf, tip, soil] = palette[crop];
  const positions: number[] = [], colors: number[] = [], canopy: number[] = [], indices: number[] = [];
  const color = new THREE.Color();
  // All detail is batched with the bed. Retain the height above each
  // root so a later earth edit can reseat the entire field in one pass.
  const heights: number[] = [];
  function vertex([u, v, h]: Vertex, paint: number, shade: number, living: boolean, margin = 1) {
    const { x, y } = point(u, v);
    color.setHex(paint).multiplyScalar(shade);
    colors.push(color.r, color.g, color.b);
    positions.push(x, 0, y);
    canopy.push(living ? 1 : 0, living ? h : 0, margin);
    heights.push(h);
    return heights.length - 1;
  }
  function quad(a: Vertex, b: Vertex, c: Vertex, d: Vertex, paint: number, living = false) {
    const shade = .91 + random() * .18;
    const first = vertex(a, paint, shade * .68, living);
    vertex(b, paint, shade * .68, living);
    vertex(c, paint, shade * 1.22, living);
    vertex(d, paint, shade * 1.22, living);
    indices.push(first, first+1, first+2, first, first+2, first+3);
  }
  // A low irregular crown for foliage, a rolled windrow or a stacked rick.
  function mound(u: number, v: number, a: number, b: number, base: number, h: number, paint: number, living = true) {
    const count = h > .8 ? 9 : 5;
    const ring = (i: number, width: number, z: number): Vertex => {
      const angle = 2 * Math.PI * i / count;
      return [u + a * width * Math.cos(angle), v + b * width * Math.sin(angle), z];
    };
    for (let j = 0; j < count; j++) {
      const shoulder = base + h * .56;
      quad(ring(j, 1, base), ring(j+1, 1, base), ring(j+1, .83, shoulder), ring(j, .83, shoulder), paint, living);
      quad(ring(j, .83, shoulder), ring(j+1, .83, shoulder), ring(j+1, .05, base+h), ring(j, .05, base+h), paint, living);
    }
  }
  function pole(u: number, v: number, h: number) {
    for (let i = 0; i < 4; i++) {
      const corner = (j: number, z: number): Vertex => [u + .014 * Math.cos(j*Math.PI/2), v + .017 * Math.sin(j*Math.PI/2), z];
      quad(corner(i, -.04), corner(i+1, -.04), corner(i+1, h), corner(i, h), 0x885630);
    }
  }

  // Sculpt the furrows and shoulders in the same coordinates as the preview.
  const sections = 24, bands = 8 * rows;
  for (let j = 0; j <= bands; j++) for (let i = 0; i <= sections; i++) {
    const u = 2*i/sections-1, v = 2*j/bands-1;
    const phase = (v/1.78 + .5) * rows;
    const ridge = .5 - .5 * Math.cos(phase * Math.PI * 2);
    const edge = Math.max(Math.abs(u), Math.abs(v));
    const cover = edge < .94 && ridge > (crop === "alfalfa" ? .07 : crop === "hay" ? .04 : .32);
    const h = .036 + (cover ? ridge * (crop === "chile" ? .13 : .065) : 0);
    const shade = (.64 + .43*ridge) * (.87 + .28*random());
    const k = vertex([u, v, h], cover ? leaf : soil, shade, cover, Math.min(1, (1-edge)*7));
    if (i && j) indices.push(k-sections-2, k-1, k, k-sections-2, k, k-sections-1);
  }
  for (let i = 0; i < rows; i++) {
    const v = row(i);
    const count = crop === "vines" ? 10 : 15;
    if (crop === "hay" || crop === "rye" || crop === "alfalfa") {
      // Continuous curved swaths. The crown rolls into the shoulder and
      // the irregular edge carries stray stems and flower heads.
      const rye = crop === "rye", hay = crop === "hay";
      const width = rye ? .081 : hay ? .059 : .162;
      const height = rye ? .55 : hay ? .25 : .24;
      let previous = 0;
      for (let j = 0; j <= 48; j++) {
        const u = (j/48 - .5) * 1.78;
        const center = v + (random()-.5)*.024;
        const h = height * (.82 + .28*random());
        const start = heights.length;
        for (let k = -2; k <= 2; k++) {
          const edge = Math.abs(k)/2;
          const z = center + width*k*.5;
          const top = h*(1-edge*edge) + .045;
          const paint = (hay || (rye && edge < .8)) ? tip : leaf;
          const m = vertex([u, z, top], paint, (.85 + .33*random()) * (1-.43*edge), true);
          if (j && k > -2) indices.push(previous+k+1, m-1, m, previous+k+1, m, previous+k+2);
        }
        previous = start;
        if (j && rye) for (let k = 0; k < 3; k++) {
          const z = center + (random()-.5)*width;
          const x = u - .037*random();
          quad([x-.006,z,h*.68],[x+.007,z,h*.68],[x+.016,z,h+.12],[x+.007,z,h+.18*random()+.06],tip,true);
        }
        if (hay) quad([u-.02,v,.075],[u,v,.09],[u+.027,center,h+.053],[u+.02,center,h+.06],0xf0c779,true);
        if (!hay && !rye && random()<.23) mound(u,center,.014,.017,h,.083,0x99799c);
      }
      continue;
    }
    if (crop === "vines") {
      for (let j = 0; j <= 4; j++) {
        const u = -.89 + .445*j;
        pole(u, v, .96);
        if (j) for (const h of [.39, .77])
          quad([u-.445,v,h], [u,v,h], [u,v,h+.03], [u-.445,v,h+.03], 0x745539);
      }
    }
    for (let j = 0; j < count; j++) {
      const u = ((j+.5)/count-.5)*1.78;
      const z = v + (random()-.5)*.035;
      const size = .8 + .35*random();
      if (crop === "vines" || crop === "chile") {
        const vine = crop === "vines";
        if (vine) quad([u-.012,z,0],[u+.012,z,0],[u+.018,z,.56],[u,z,.56],0x65422b);
        mound(u,z,vine ? .117 : .065,.08,vine ? .33 : .13,(vine ? .54 : .4)*size,random() < .25 ? tip : leaf);
        if (random() < .75) mound(u+.03,z+.052,.04,.05,vine ? .54 : .26,.21*size,tip);
        if (!vine && random() < .32) {
          quad([u,z+.085,.23],[u+.007,z+.085,.23],[u+.029,z+.07,.43],[u+.008,z+.07,.44],0xe44524,true);
        }
      } else if (crop === "maize") {
        const h = 1.03*size;
        quad([u-.008,z,0],[u+.008,z,0],[u+.004,z,h],[u-.004,z,h],leaf,true);
        for (const side of [-1,1]) {
          const end = z + side*.096;
          quad([u-.018,z,.26],[u+.018,z,.26],[u+.02,end,h*.69],[u-.02,end,h*.69],leaf,true);
          quad([u,z,.51],[u,z+.028,.51],[u+side*.06,z+.01,h*.86],[u+side*.08,z,h*.81],tip,true);
        }
        quad([u-.006,z,h-.07],[u+.006,z,h-.07],[u+.024,z,h+.12],[u-.02,z,h+.15],0xf1cd78,true);
      }
    }
  }
  if (crop === "hay") for (const [u, v] of [[-.59,row(1)],[.49,row(3)]]) {
    pole(u,v,1.37);
    mound(u,v,.14,.16,0,1.19,0xd4a450);
  }
  // Break the perimeter with small clumps of native grass and gravel.
  for (let i = 0; i < 94; i++) {
    const s = i%2 ? 1 : -1;
    const a = random()*1.94-.97, b = (.94 + .1*random())*s;
    const [u,v] = i%4 < 2 ? [a,b] : [b,a];
    if (basin && random() < .7) mound(u,v,.024,.018,-.02,.09,0xc49972,false);
    else quad([u-.024,v,0],[u+.024,v,0],[u+.022,v,.08+random()*.17],[u+.012,v,.12],basin ? 0xb19c63 : 0x82934d);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  const position = new THREE.Float32BufferAttribute(positions, 3);
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("canopy", new THREE.Float32BufferAttribute(canopy, 3));
  const mesh = new THREE.Mesh(geometry, material);
  const state = new THREE.Vector3(.6, 0, 0);
  mesh.userData.cropState = state;
  mesh.name = crop;
  mesh.receiveShadow = true;
  function seat() {
    for (let i = 0; i < heights.length; i++) position.setY(i, heights[i] + elevation(position.getX(i), position.getZ(i)));
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  function update(farm: Farm, ease: number, depth: number) {
    const flooded = farm.state === "flooded", dead = farm.state === "dead";
    state.x += ((dead ? .11 : (.24 + .76*farm.health) * (flooded ? .64 : 1)) - state.x) * ease;
    state.y += ((dead ? 1 : (1-farm.health) * (farm.state === "dry" ? .92 : .35)) - state.y) * ease;
    state.z += ((flooded ? 1 : Math.min(1,depth*3)) - state.z) * ease;
  }
  return { mesh, seat, update };
}
