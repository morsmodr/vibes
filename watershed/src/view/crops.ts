import * as THREE from "three/webgpu";
import { attribute, float, int, mix, modelPosition, positionLocal, positionWorld, smoothstep, texture, uniform, varying, vec3 } from "three/tsl";
import type { DepthAt } from "./water.ts";
import type { Farm } from "../farms.ts";
import { seededRandom } from "../random.ts";
import { plantBreeze } from "./wind.ts";
import { clock, field, groundLight, storm } from "./atmosphere.ts";
import { basin } from "./place.ts";
import { layout, type Plot } from "./plot.ts";

// Leaf, sunlit tips and the cut or shaded earth between rows.
const palette = {
  rye: [0xa58f4e, 0xd8c184, 0x7d6a48],
  hay: [0x748f46, 0xbdb46c, 0x6b7a3f],
  vines: [0x527432, 0x9cb54a, 0x9f7956],
  maize: [0x688937, 0xcac560, 0x88543a],
  chile: [0x386537, 0x739342, 0x97634b],
  alfalfa: [0x398361, 0x60aa66, 0x865b39],
};
type Vertex = [number, number, number];

// Use the same four depth samples as the river grid around each root.
// Interpolate saturation, not water height: one deep cell should not
// blacken a whole bed, and only the water surface can show a flood.
function saturation(n: number, cell: number, depthAt: DepthAt) {
  const p = positionWorld.xz.div(cell).add((n-1)/2).clamp(0, n-1);
  const uv = p.fract();
  const sample = (dx: number, dy: number) =>
    smoothstep(.01, .26, depthAt(int(p.x.add(dx).min(n-1)), int(p.y.add(dy).min(n-1))));
  return varying(mix(mix(sample(0,0), sample(1,0), uv.x), mix(sample(0,1), sample(1,1), uv.x), uv.y));
}

function cropMaterial(n: number, cell: number, depthAt?: DepthAt) {
  const material = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: .5 });
  // Every crop has the same vertex layout. Reuse the compiled graph while
  // binding the health, stress and water of this particular field per draw.
  const state = uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => object!.userData.cropState);
  const growth = state.x, stress = state.y;
  const wet = state.z.max(depthAt ? saturation(n, cell, depthAt) : float(0));
  const cover = attribute("canopy", "vec3");
  // Beds are translated to the site. Sample the gust in valley space so
  // neighbouring stands and fields move together. Timbers have zero reach.
  const breeze = plantBreeze(positionLocal.xz.add(modelPosition.xz), clock, storm);
  const bend = breeze.mul(cover.y.mul(growth).pow(2)).mul(.052);
  material.positionNode = positionLocal.add(vec3(bend.x, cover.y.mul(growth.sub(1)), bend.y));
  const base = attribute("color", "vec3");
  const spent = mix(vec3(.37,.204,.067), vec3(.154,.089,.046), wet);
  const tint = mix(base, spent, cover.x.mul(stress));
  // A mipmapped grain breaks up the soil and feathers its last few
  // inches back to the native ground. Leave flood coverage to the water.
  const grit = texture(field, positionLocal.xz.mul(.31));
  const shade = wet.mul(mix(float(.55), float(.27), cover.x)).oneMinus();
  const surface = tint.mul(grit.g.mul(.88).add(grit.a.mul(.62)).add(.25)).mul(shade);
  material.opacityNode = cover.z.add(grit.b.sub(.5).mul(.86));
  material.colorNode = surface.mul(groundLight.mul(.41).add(.58));
  material.emissiveNode = surface.mul(cover.x.mul(.14).add(.055));
  return material;
}

// Let the valley's initial compile pass include the shared field shader.
// Match the attribute layout without drawing a field or building any rows.
export function primeCrops(scene: THREE.Scene, n: number, cell: number, depthAt?: DepthAt) {
  const material = cropMaterial(n, cell, depthAt);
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
  return material;
}

export function cropMesh(plot: Plot, material: THREE.MeshLambertNodeMaterial, elevation: (x: number, y: number) => number) {
  const { crop } = plot;
  const random = seededRandom(plot.seed);
  const { point, rows, row } = layout(plot);
  const [leaf, tip, soil] = palette[crop];
  const positions: number[] = [], colors: number[] = [], canopy: number[] = [], indices: number[] = [];
  const color = new THREE.Color();
  const verge = new THREE.Color(basin ? 0xc69160 : 0x6b7c3e);
  // All detail is batched with the bed. Retain the height above each
  // root so a later earth edit can reseat the entire field in one pass.
  const heights: number[] = [];
  function vertex([u, v, h]: Vertex, paint: number, shade: number, living: boolean, margin = 1) {
    const { x, y } = point(u, v);
    color.setHex(paint);
    if (margin < 1) color.lerp(verge, 1 - margin);
    color.multiplyScalar(shade);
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
    // Round the corners and wander along the sides. No plough cuts a perfect
    // rectangle, and the bed has to run out into the grass around it.
    const edge = (Math.abs(u)**5 + Math.abs(v)**5) ** .2;
    const roughness = .045*Math.sin(7*u + 4*v + plot.seed) + .03*Math.sin(13*v - 5*u + plot.seed*1.7);
    const margin = THREE.MathUtils.smoothstep(1 - edge + roughness, -.02, .24);
    const grass = crop === "alfalfa" || crop === "hay";
    const cover = margin > .78 && ridge > (grass ? .07 : .44);
    const planted = cover && (grass || crop === "rye");
    const h = .022 + margin * (.014 + (cover ? ridge * (crop === "chile" ? .13 : .065) : 0));
    // A shaded root line under individual plants, lighter furrows between.
    const shade = (grass ? .64 + .43*ridge : .94 - .38*ridge) * (.87 + .28*random());
    const k = vertex([u, v, h], planted ? leaf : soil, shade, planted, margin);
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
      // Leave a narrow headland to turn on. Vary how far each row
      // reaches, tapering the stalks into the grass at both ends.
      const shift = .055 * Math.cos(plot.seed + i*3.7);
      let previous = 0;
      for (let j = 0; j <= 48; j++) {
        const u = (j/48 - .5) * 1.73 + shift;
        const center = v + (random()-.5)*.024;
        const end = THREE.MathUtils.smoothstep(Math.min(j,48-j), 0, 7);
        const h = height * (.82 + .28*random()) * (.19 + .81*end);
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
        if (hay) quad([u-.02,v,.075],[u,v,.09],[u+.027,center,h+.053],[u+.02,center,h+.06],0xcfc083,true);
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
        const h = 1.17*size;
        quad([u-.008,z,0],[u+.008,z,0],[u+.004,z,h],[u-.004,z,h],leaf,true);
        for (const side of [-1,1]) {
          const end = z + side*.108;
          const elbow = z + side*.069;
          quad([u-.014,z,.26],[u+.014,z,.26],[u+.027,elbow,h*.68],[u-.027,elbow,h*.68],leaf,true);
          quad([u-.027,elbow,h*.68],[u+.027,elbow,h*.68],[u+.017,end,h*.61],[u+.01,end,h*.61],leaf,true);
          quad([u,z,.51],[u,z+.028,.51],[u+side*.06,z+.01,h*.86],[u+side*.08,z,h*.81],tip,true);
        }
        quad([u-.006,z,h-.07],[u+.006,z,h-.07],[u+.024,z,h+.12],[u-.02,z,h+.15],0xf1cd78,true);
      }
    }
  }
  if (crop === "hay") for (const [u, v] of [[-.59,row(1)],[.49,row(3)]]) {
    // Cut hay stays on the drying pole as the surrounding meadow changes.
    pole(u,v,1.37);
    mound(u,v,.14,.16,0,1.19,0xc5994d,false);
    mound(u,v,.11,.13,.58,.66,0xdfb666,false);
  }
  // Cluster native growth and stones on the margins, leaving gaps
  // between them. They neither grow nor wither with the planted crop.
  for (let i = 0; i < 21; i++) {
    const side = i%2 ? 1 : -1;
    const along = random()*1.74-.87;
    const width = .055 + random()*.095;
    for (let j = 0; j < 5; j++) {
      const a = THREE.MathUtils.clamp(along + (random()-.5)*width*2, -.97, .97);
      const b = (.91 + random()*.084)*side;
      const [u, v] = i%4 < 2 ? [a,b] : [b,a];
      if (j === 0 || (basin && j === 2)) {
        const r = .012 + .018*random();
        const paint = basin ? 0xc79467 : 0x999582;
        quad([u-r,v,-.04], [u,v-r,.01], [u+r,v,.02], [u,v,r*4], paint);
        quad([u-r,v,-.04], [u,v+r,.01], [u+r,v,.02], [u,v,r*4], paint);
      } else {
        const h = .08 + random()*(basin ? .19 : .27);
        const tint = basin ? (j%2 ? 0xa59a60 : 0xc5a363) : (j%2 ? 0xa8a958 : 0x6d843e);
        const lean = (random()-.5)*.05;
        quad([u-.013,v,0], [u+.013,v,0], [u+lean+.006,v+.014,h], [u+lean,v+.012,h*.93], tint);
        quad([u,v-.014,0], [u,v+.014,0], [u-.01,v+lean,h*.8], [u-.01,v+lean-.005,h*.86], tint);
      }
    }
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
  function update(farm: Farm, ease: number) {
    const flooded = farm.state === "flooded", dead = farm.state === "dead";
    state.x += ((dead ? (farm.cause === "drowned" ? .045 : .16) : (.24 + .76*farm.health) * (flooded ? .64 : 1)) - state.x) * ease;
    state.y += ((dead ? 1 : (1-farm.health) * (farm.state === "dry" ? 1.18 : .5)) - state.y) * ease;
    // Damp soil also reflects rain or nearby irrigation without requiring
    // standing water. Receding floods leave a darker bed while it dries.
    const moisture = farm.cause === "drowned" ? .84 : flooded ? .68 : farm.state === "damp" ? .31 : 0;
    state.z += (moisture - state.z) * ease;
  }
  return { mesh, seat, update };
}
