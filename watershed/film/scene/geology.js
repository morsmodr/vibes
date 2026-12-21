// One evaluated mesh for all study renderers. Preserve the solver,
// index buffers, shoreline, instance footprints and range join.
import {surfaces} from '../../src/view/scene.ts';

function ease(x) {
  x=Math.min(1,Math.max(0,x));
  return x*x*(3-2*x);
}

export function exclusion(valley,protectWater=true) {
  const n=Math.sqrt(valley.depth.length);
  const mask=new Float32Array(n*n).fill(1);
  function stamp(x,z,r) {
    const cx=Math.floor(x+n/2), cz=Math.floor(z+n/2), size=Math.ceil(r+3);
    for(let j=Math.max(0,cz-size);j<=Math.min(n-1,cz+size);j++)
      for(let i=Math.max(0,cx-size);i<=Math.min(n-1,cx+size);i++) {
        const w=ease((Math.hypot(i-cx,j-cz)-r)/2);
        mask[j*n+i]=Math.min(mask[j*n+i],w);
      }
  }
  // Match createWater's positive offset branch. Rain below this threshold
  // is tucked under the bank. Protect every incident quad plus a buffer.
  for(let i=0;i<n*n;i++) if(protectWater&&valley.depth[i]>.06) stamp(i%n-n/2,Math.floor(i/n)-n/2,2.25);
  valley.scene.traverse(o=>{
    if(!o.isMesh) return;
    const a=o.geometry.attributes, m=o.matrixWorld.elements;
    if(a.pane || a.canopy) stamp(m[12],m[14],a.pane?6:9);
    if(!o.isInstancedMesh || !['stone','tree'].includes(surfaces.get(o.material)?.kind)) return;
    const b=o.instanceMatrix.array;
    for(let i=0;i<o.count*16;i+=16) {
      const x=b[i+12], y=b[i+13], z=b[i+14];
      stamp(m[0]*x+m[4]*y+m[8]*z+m[12],m[2]*x+m[6]*y+m[10]*z+m[14],1.8);
    }
  });
  return (x,z)=>mask[Math.floor(z+n/2)*n+Math.floor(x+n/2)];
}

// Jittered joint planes with continuous distance across cell boundaries.
function cut(t,seed,width) {
  let d=1;
  for(let i=Math.floor(t)-1;i<=Math.floor(t)+1;i++) {
    const v=Math.sin(i*123.19+seed)*4171.31;
    d=Math.min(d,Math.abs(t-i-.15-.7*(v-Math.floor(v))));
  }
  return 1-ease(d/width);
}

const beds=[-6,1,8,16.4,23,26,35.2,43,51,59,69,82,91,108,125,142,170,210];
function terrace(h) {
  // Side slopes approach a bench gradually, then steepen through the
  // weaker unit. Monotone within each interval, continuous across contacts.
  const i=beds.findIndex(y=>y>h);
  if(i<1) return 0;
  const span=beds[i]-beds[i-1], u=(h-beds[i-1])/span;
  return span*(ease((u-.24)/.52)-u);
}

function area(a,i,j,k) {
  return (a[j]-a[i])*(a[k+2]-a[i+2])-(a[k]-a[i])*(a[j+2]-a[i+2]);
}

// Bound lateral erosion using the actual projected area of incident faces.
// A reduction at one edge can affect its neighbour, so test until stable.
function limitSlopes(index,xyz,out) {
  for(let pass=0;pass<24;pass++) {
    let done=true;
    for(let t=0;t<index.length;t+=3) {
      const i=3*index[t], j=3*index[t+1], k=3*index[t+2];
      const before=area(xyz,i,j,k);
      if(!before || area(out,i,j,k)/before>=.44) continue;
      done=false;
      for(const v of [i,j,k]) for(const axis of [v,v+2]) out[axis]=(out[axis]+xyz[axis])*.5;
    }
    if(done) return;
  }
  throw Error('Could not preserve cliff orientation');
}

function basis(mesh,local,mask,basin,seed) {
  const g=mesh.geometry, {position:p,normal:n}=g.attributes;
  const xyz=p.array.slice(), normals=n.array.slice();
  const sides=new Float32Array(p.count*2);
  const weights=new Float32Array(p.count), terms=new Float32Array(xyz.length);
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i),z=p.getZ(i),y=p.getY(i),edge=Math.max(Math.abs(x),Math.abs(z));
    const w=ease((y-(basin?6:10))/(basin?12:15))*
      (local?ease((126-edge)/8)*mask(x,z):ease((edge-140)/33)*ease((910-edge)/320));
    if(!w) continue;
    weights[i]=w;
    const a=.83*x-.56*z, b=.56*x+.83*z;
    const warp=Math.sin(b*.073+seed)+.52*Math.sin(a*.092+b*.037);
    const far=local?0:ease((edge-128)/215);
    const j=i*3;
    if(basin) {
      const h=y+.051*x-.024*z+.39*warp;
      function fractures(size,k) {
        const joint=cut((a+1.1*warp)/(13*size),seed,.22);
        const cross=cut((b-.8*warp)/(19*size),seed+72,.16);
        terms[j+1]+=k*(.47-3.8*Math.max(joint,.79*cross));
        terms[j+2]+=k*(.52-2.7*cut((b+.4*a+.12*y+warp)/(10*size),seed-7,.32))
          *(.42+.58*ease((.98-n.getY(i))/.58));
      }
      terms[j]=terrace(h);
      fractures(1,1-far);
      fractures(4,far*2);
      if(local) {
        // Cut into the wall instead of lifting steep triangles along Y.
        // Compound recesses wrap around outcrops with the tilted section.
        const bed=.31*terrace(h)+.47*terrace(h*1.97+1);
        const lip=Math.tanh(bed*1.6);
        const recess=cut((a-.23*b+warp)/6,seed+13,.29);
        const side=(lip*.33-.41*recess+.15*terms[j+2])*ease((.9-n.getY(i))/.58);
        sides[2*i]=n.getX(i)*side;
        sides[2*i+1]=n.getZ(i)*side;
        terms[j+2]*=.18;
      }
    } else {
      // Oblique folds rise to a sharp crest. Two sets of splits cut
      // across them. Blend frequencies in place as the outer mesh coarsens.
      const crown=ease((y-55)/75);
      function relief(s,k) {
        const u=(a+.28*y+2.4*warp)/(29*s), v=(b-.11*y+1.3*warp)/(18*s);
        terms[j]+=k*(1.45-3.5*Math.abs(Math.sin(Math.PI*u)));
        terms[j+1]+=k*(.42-2.45*cut(v,seed+11,.27));
        terms[j+2]+=k*(.58-2.8*cut((a+.21*b+.06*y+warp)/(11*s),seed,.36));
      }
      relief(1,1-far);
      relief(4,far*(1+1.9*crown));
      terms[j]+=(local?3:22)*ease((y-(local?32:88))/(local?20:60));
    }
  }
  return ([structure,joints,erosion])=>{
    p.array.set(xyz);
    n.array.set(normals);
    if(structure || joints || erosion) {
      for(let i=0,j=0;i<p.count;i++,j+=3) {
        p.array[j+1]+=weights[i]*(terms[j]*structure+terms[j+1]*joints+terms[j+2]*erosion);
        p.array[j]+=weights[i]*erosion*sides[2*i];
        p.array[j+2]+=weights[i]*erosion*sides[2*i+1];
      }
      if(basin && local && erosion) limitSlopes(g.index.array,xyz,p.array);
      g.computeVertexNormals();
      for(let i=0;i<p.count;i++) {
        const j=i*3,w=weights[i];
        if(w===0) n.setXYZ(i,normals[j],normals[j+1],normals[j+2]);
        else if(w<1) {
          const x=normals[j]*(1-w)+w*n.getX(i), y=normals[j+1]*(1-w)+w*n.getY(i);
          const z=normals[j+2]*(1-w)+w*n.getZ(i), length=Math.hypot(x,y,z)||1;
          n.setXYZ(i,x/length,y/length,z/length);
        }
      }
    }
    // Ranges.patch queues only its seam. A first upload can leave that
    // partial range pending. This study replaces both arrays in full.
    p.clearUpdateRanges();
    n.clearUpdateRanges();
    p.needsUpdate=n.needsUpdate=true;
    g.computeBoundingSphere();
    g.computeBoundingBox();
  };
}

export function buildGeology(valley,basin,seed) {
  const mask=exclusion(valley), apply=[];
  valley.scene.traverse(o=>{
    const kind=surfaces.get(o.material)?.kind;
    if(kind==='terrain'||kind==='ranges') apply.push(basis(o,kind==='terrain',mask,basin,seed));
  });
  return settings=>{
    const v=settings[basin?'basin':'alpine'];
    if(!Array.isArray(v)||v.length!==3||v.some(x=>!Number.isFinite(x)||x<0||x>1))
      throw Error('Expected three geology weights in [0,1]');
    for(const f of apply) f(v);
  };
}

export {MeshStandardNodeMaterial,Color} from 'three/webgpu';
