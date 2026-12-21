// Optional, deterministic visual relief. Neither the water solver nor the
// editing grid ever sees this mesh. Evaluate once per posed study frame.
import {uniform, dot, vec3, vec2, mix, smoothstep, positionWorld, normalWorldGeometry,
  texture, float, Fn, If} from 'three/tsl';
import {surfaces} from '../../src/view/scene.ts';
import {field} from '../../src/view/atmosphere.ts';
import {fractures} from '../../src/view/stone.ts';
import {buildGeology} from './geology.js';
import {basin, key} from '../../src/view/place.ts';

function smooth(t) {
  t = Math.min(1, Math.max(0, t));
  return t*t*(3-2*t);
}

function terrainOffsets(mesh, depth) {
  const {position, normal} = mesh.geometry.attributes;
  const original = position.array.slice(), norms = normal.array.slice();
  const offset = new Float32Array(position.count);
  const n = Math.sqrt(depth.length), phase = key % 101;
  const local = surfaces.get(mesh.material).kind === 'terrain';
  // Avoid moving any contact with the river, vegetation or the mesh join.
  for (let i=0; i<position.count; i++) {
    const x=position.getX(i), y=position.getY(i), z=position.getZ(i);
    const edge=Math.max(Math.abs(x),Math.abs(z));
    const weight=smooth((y-12)/12)*smooth((.85-normal.getY(i))/.44)*
      (local?smooth((122-edge)/12):smooth((edge-134)/38));
    if (!weight) continue;
    if (local) {
      const cell = Math.floor(n/2 + z)*n + Math.floor(n/2 + x);
      let wet = false;
      for (let j=-2;j<=2;j++) for (let k=-2;k<=2;k++) wet ||= depth[cell+j*n+k]>.001;
      if (wet) continue;
    }
    // Recesses in weaker beds turn around the same contour. The split
    // planes of the Alpine massifs instead dip steeply across the divide.
    const fault=Math.sin(.204*x-.167*z+phase+.73*Math.sin(.113*z+.041*x));
    const joint=Math.sin(.36*z+.17*x+phase+.51*fault);
    const bed=y+.051*x-.024*z+.31*fault;
    const section=basin ? Math.sin(1.52*bed)+.42*Math.sin(.71*bed+.35)
                         : Math.sin(.49*x+.18*z+.19*y+fault);
    const notch=1-smooth(Math.abs(joint)*3.4);
    const scale=local ? .78 : 2.4;
    offset[i]=scale*weight*(.55*Math.tanh(section*2)-.89*notch);
  }
  return amount=>{
    position.array.set(original);
    normal.array.set(norms);
    if (amount) {
      for (let i=0;i<offset.length;i++) position.array[i*3+1]+=offset[i]*amount;
      mesh.geometry.computeVertexNormals();
      for (let i=0;i<offset.length;i++) {
        const w=Math.min(1, Math.abs(offset[i])*3);
        for(let j=i*3;j<i*3+3;j++) normal.array[j]=norms[j]*(1-w)+normal.array[j]*w;
      }
      mesh.geometry.normalizeNormals();
    }
    position.clearUpdateRanges();
    normal.clearUpdateRanges();
    position.needsUpdate=normal.needsUpdate=true;
  };
}

export function prepare(valley, options={}) {
  const rock=uniform(0), fill=uniform(0), chroma=uniform(0);
  const section=uniform(0), shadeLift=uniform(0), snow=uniform(0);
  const reshape=[], painted=new Set();
  const hemi=valley.scene.children.find(o=>o.isHemisphereLight);
  const initial=hemi.intensity;
  valley.scene.traverse(o=>{
    const mat=o.material, s=surfaces.get(mat);
    if (!['terrain','ranges'].includes(s?.kind)) return;
    // The indirect gameplay mesh and its full shadow caster share material.
    if (painted.has(mat)) return;
    painted.add(mat);
    reshape.push(options.fixed ? ()=>{} : terrainOffsets(o,valley.depth));
    const p=positionWorld, n=normalWorldGeometry;
    const steep=smoothstep(.08,.57,n.y.oneMinus()).mul(smoothstep(4,17,p.y));
    // Sample both cliff projections in world units. Explicit mip levels
    // prevent the export atlas from changing the shader's texture scale.
    const bed=p.y.add(p.x.mul(.051)).sub(p.z.mul(.024));
    const axis=bed.mul(basin ? .067:.032);
    const sample=x=>texture(fractures,vec2(x.add(p.y.mul(basin ? .022:.36)).mul(.051),axis)).level(float(1));
    const joints=mix(sample(p.x),sample(p.z),smoothstep(.18,.84,n.x.abs()));
    const relief=joints.b.sub(.5).mul(1.8).add(joints.a.sub(.5).mul(.63));
    const shade=steep.mul(rock).mul(relief.clamp(-.65,.8)).add(1);
    const luminance=dot(s.base,vec3(.2126,.7152,.0722));
    // Interrupt beds at joints. Skip weather lookup when section stripes are disabled and cirque is off.
    const weather=options.cirque
      ? texture(field,p.xz.mul(.0067).add(bed.mul(.0019))).level(float(1)).r
      : float(.5);
    const stripe=basin ? Fn(()=>{
      const out=float(1).toVar();
      If(section.abs().greaterThan(.001),()=>{
        const w=options.cirque ? weather : texture(field,p.xz.mul(.0067).add(bed.mul(.0019))).level(float(1)).r;
        const line=bed.add(joints.a.mul(.49)).add(w.sub(.5).mul(2.7));
        const hard=line.mul(1.56).sin().add(line.mul(.65).sin().mul(.61));
        const lip=smoothstep(.56,1.2,hard).mul(joints.a.mul(.55).add(.55));
        const recess=smoothstep(-1.25,-.55,hard).oneMinus();
        out.assign(lip.mul(.91).sub(recess.mul(.48)).mul(steep).mul(section)
          .mul(smoothstep(.25,.65,w)).add(1));
      });
      return out;
    })() : float(1);
    const ice=smoothstep(50,105,p.y).mul(steep).mul(smoothstep(.24,.67,luminance));
    let pigment=mix(s.base,vec3(luminance),chroma).mul(shade).mul(stripe)
      .mul(ice.mul(snow).oneMinus());
    if(options.cirque && !basin) {
      // Wind-blown shoulders catch snow where the ice can stand. Break
      // through old snow on exposed, near-vertical granite.
      const grade=n.y.add(n.x.mul(.11)).sub(n.z.mul(.055));
      const ledge=grade.add(relief.mul(.14)).add(weather.sub(.5).mul(.35));
      const hold=smoothstep(.32,.77,ledge);
      const zone=smoothstep(48,95,p.y.add(weather.sub(.5).mul(40)));
      const drift=zone.mul(hold);
      const stone=vec3(.143,.17,.195).mul(shade).mul(joints.g.mul(.68).add(.57));
      const veil=vec3(.77,.858,.93).mul(shade.mul(.23).add(.77));
      pigment=mix(mix(pigment,stone,zone.mul(hold.oneMinus()).mul(.64)),veil,drift.mul(.86));
    }
    const incident=mat.colorNode.div(s.base.max(.0001));
    // Preserve the spectral skylight instead of multiplying dark
    // surfaces by highly saturated shadow colour a second time.
    const indirect=vec3(.72,.81,.98).mul(fill).mul(steep.mul(.6).add(.4));
    const dusk=smoothstep(.04,.8,dot(incident,vec3(.2126,.7152,.0722))).oneMinus();
    const bounce=vec3(.95,.83,.78).mul(shadeLift).mul(dusk);
    mat.colorNode=pigment.mul(incident.add(indirect).add(bounce));
    surfaces.set(mat,{...s,base:pigment});
    mat.needsUpdate=true;
  });
  if (reshape.length!==2) throw Error('Expected both landscape surfaces');
  let prev, geology;
  return recipe=>{
    if (recipe.geology) {
      if(recipe.carve) throw Error('Choose a single displacement model');
      if(prev) for(const shape of reshape) shape(0);
      geology ??= buildGeology(valley,basin,key);
      geology(recipe.geology);
      prev=undefined;
    } else if (recipe.carve!==prev) {
      for(const shape of reshape) shape(recipe.carve);
      prev=recipe.carve;
    }
    section.value=recipe.section ?? 0;
    shadeLift.value=recipe.bounce ?? 0;
    snow.value=recipe.snow ?? 0;
    rock.value=recipe.rock;
    fill.value=recipe.fill;
    chroma.value=recipe.chroma;
    hemi.intensity=initial*(1+recipe.fill*.65);
    valley.scene.userData.invalidateShadows?.();
  };
}
