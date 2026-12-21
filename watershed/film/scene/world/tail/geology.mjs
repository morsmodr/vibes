import {blur,block,fade} from '../../basin/model.mjs';
import {compile} from '../scenario.mjs';
import {sculpt} from '../rules.mjs';

export const version='basin-members/1';
const clamp=(a,b,x)=>Math.max(a,Math.min(b,x));
// A district uses broad upland relief, never the current flood height.
// Correlated weak and resistant beds share a warped, gently dipping datum.
export function members(f){
  const {n,h,spec}=f;
  const mean=blur(blur(h,n,12),n,9);
  const regional=blur(Float32Array.from(h,(v,i)=>(v-mean[i])**2),n,12);
  const arrays=['relief','shift','joint','panel','variation','slope','low','upper','wear'];
  const m=Object.fromEntries(arrays.map(k=>[k,new Float32Array(h.length)]));
  const c=Math.cos(spec.strike),s=Math.sin(spec.strike);
  for(let i=0;i<h.length;i++)if(f.weight[i]){
    const x=i%n-128,z=(i/n|0)-128,u=x*c+z*s,v=z*c-x*s;
    const wave=Math.sin(.033*u+.012*v+spec.phase);
    const field=Math.cos(.021*u-.044*v+spec.phase*.6);
    const r=clamp(27,43,mean[i]+1.34*Math.sqrt(regional[i])-6);
    const slope=Math.hypot(h[i-1]-h[i+1],h[i-n]-h[i+n])*.5;
    m.relief[i]=r;
    m.low[i]=10+.30*r+1.2*wave;
    m.upper[i]=m.low[i]+.38*r+1.4*field;
    m.shift[i]=f.tilt[i]*.7+1.1*wave;
    m.variation[i]=field;
    m.panel[i]=block((u+.22*v)/9,(v-.12*u)/7,spec.phase+19)-.5;
    m.wear[i]=.25+.75*fade(f.extent[i]*1.4+.20*field);
    m.joint[i]=f.crack[i]*(.5+.5*fade((1+wave)*.7));
    m.slope[i]=slope;
  }
  // A hard protected bank next to a compressed plateau produces needles.
  // Feather vertical displacement with distance to the original dry edge.
  const distance=Float32Array.from(f.weight,w=>w?12:0);
  for(let i=n;i<h.length-n;i++)if(distance[i])distance[i]=1+Math.min(distance[i-1],distance[i-n],11);
  for(let i=h.length-n-1;i>=n;i--)if(distance[i])distance[i]=Math.min(distance[i],1+distance[i+1],1+distance[i+n]);
  m.edge=Float32Array.from(distance,d=>fade(d/6));
  return m;
}
// An erodible foot below a resistant lip. Vary thickness as well as
// strength. Fade to the surrounding profile rather than quantizing height.
function bed(y,contact,thick,resistance){
  const t=(y-contact)/thick;
  if(t< -1||t>1)return 0;
  return thick*resistance*(fade((t+.62)/.76)-.5-.50*t)*(1-fade((Math.abs(t)-.4)/.6));
}
export function sculptMembers(f,m,recipe){
  const {brief,profile,p}=recipe;
  if(!Number.isFinite(p.slabs??0)||(p.slabs??0)<0||p.slabs>1.6)throw Error('Invalid slab displacement');
  compile(brief,profile);
  for(const k of ['lip','joint','retreat','talus','mix','breaks'])
    if(!Number.isFinite(p[k])||p[k]<0||p[k]>1)throw Error('Invalid '+k);
  const {h,n,weight}=f,moderate=brief.valley.depth==='moderate';
  const ratio=moderate?.718:1.025;
  const out=h.slice();
  for(let i=0;i<h.length;i++)if(weight[i]){
    const w=weight[i]*m.edge[i],wall=fade((m.slope[i]-.35)/1.8);
    const lift=(ratio-1)*Math.max(0,h[i]-12);
    const joint=m.joint[i];
    const blockOffset=f.slip[i]*.68+m.panel[i]*.32;
    const recess=wall*(p.joint*joint*2.35-p.breaks*blockOffset*3.2);
    // Sample across the local slope. The weak bed retreats laterally
    // and exposes the lip above it. Bounded to less than one cell.
    const low=12+(m.low[i]-12)*ratio,upper=12+(m.upper[i]-12)*ratio;
    const height=h[i]+lift+m.shift[i]-recess;
    const t=(height-low)/(upper-low);
    const weak=fade((t-.06)/.32)*(1-fade((t-.50)/.42));
    const retreat=p.retreat*weak*(.72+.24*m.variation[i]+.22*joint);
    const tangent=clamp(.5,4,m.slope[i]);
    const y=height-retreat*tangent;
    const width=moderate?5.2:6.3;
    const a=bed(y,low,width*(1-.12*m.variation[i]),1-.54*m.wear[i]);
    const b=bed(y,upper,width*(1+.16*m.variation[i]),.4+.60*m.wear[i]);
    const shoulder=(a+b)*(1-.75*joint*p.joint);
    // Local contrast arrests rounding on the short steep faces after
    // compression. It is strongest away from fracture tips.
    const shear=wall*Math.tanh(f.relief[i]*.72)*(moderate?1.18:.48)*p.mix;
    out[i]=clamp(9,59.5,h[i]+w*(lift-recess-retreat*tangent+p.lip*shoulder+shear));
  }
  if(p.slabs){
    // Sample displaced terrain normal to the face. Convex panels keep
    // more of the resistant bed and cut the exposed foot behind a joint.
    const src=out.slice();
    for(let i=2*n;i<h.length-2*n;i++)if(weight[i]&&m.edge[i]){
      const gradX=(src[i+1]-src[i-1])*.5,gradZ=(src[i+n]-src[i-n])*.5;
      const slope=Math.hypot(gradX,gradZ);
      if(slope<.65)continue;
      const z=i/n|0,x=i%n;
      if(x<3||x>n-4||z<3||z>n-4)continue;
      const upper=12+(m.upper[i]-12)*ratio;
      const position=src[i]+m.shift[i]-upper;
      const recess=fade((position+10)/5)*(1-fade((position+5)/4));
      const block=1.65*m.panel[i]+1.3*f.slip[i]-.55*m.joint[i];
      const shift=clamp(-1.65,1.4,p.slabs*(block*(.8+.55*recess)-.55*recess));
      const px=x+shift*gradX/slope,pz=z+shift*gradZ/slope;
      const a=Math.floor(px),b=Math.floor(pz),u=px-a,v=pz-b,j=b*n+a;
      const moved=(1-v)*((1-u)*src[j]+u*src[j+1])+v*((1-u)*src[j+n]+u*src[j+n+1]);
      const w=weight[i]*m.edge[i]*fade((slope-.65)/1.25);
      out[i]+=w*clamp(-4.4,4.4,moved-src[i]);
    }
  }
  const talus=p.talus?sculpt({...f,h:out},[['talus',p.talus]]):out;
  const z=talus.slice();
  for(let i=n;i<h.length-n;i++)if(weight[i]){
    const max=Math.max(talus[i-1],talus[i+1],talus[i-n],talus[i+n]);
    z[i]=Math.min(talus[i],max+.83);
  }
  return z;
}
export const shape=(f,recipe)=>sculptMembers(f,members(f),recipe);
