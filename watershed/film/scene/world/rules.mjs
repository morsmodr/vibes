// Each version is a program on a seeded, carved heightfield. No view, mutable
// water, or renderer enters the operators. Float32 outputs use world units.
import {blur,block,joint,fade,formation} from '../basin/model.mjs';
import {landscapeOf} from '../../../src/view/landscape.ts';
export const version='basin-drainage/1';

// Channel cuts, filled basins and source cells plus two rings of dry buffer.
export function drainage(natural,h,n,{water,springs}){
  let mask=Float32Array.from(h,(y,i)=>+(natural[i]!==y||water[i]>0));
  for(const i of springs)mask[i]=1;
  for(let pass=0;pass<2;pass++){
    const tmp=mask.slice();
    for(let i=n+1;i<h.length-n-1;i++)if(mask[i]&&i%n&&i%n<n-1)
      for(let z=-n;z<=n;z+=n)tmp.fill(1,i+z-1,i+z+2);
    mask=tmp;
  }
  return mask;
}
export function stratify(spec,u,v){
  return spec.dip*u+.6*Math.sin(v*.048+spec.phase)+.37*Math.sin(.073*u+.04*v);
}
export function fault(spec,u,v){
  return block(u/spec.joints,(v+.13*u)/(.77*spec.joints),spec.phase)-.5;
}
export function fractures(spec,u,v){
  return Math.max(joint(u/spec.joints,spec.phase),.85*joint((v+.15*u)/(1.5*spec.joints),spec.phase+47));
}

export function fields(natural,h,n,key,network){
  if(n!==256||landscapeOf(key)!=='basin'||h.length!==n*n)throw Error('Basin 256 required');
  const spec=formation(key),c=Math.cos(spec.strike),s=Math.sin(spec.strike);
  const mask=drainage(natural,h,n,network), edge=blur(mask,n,3), broad=blur(h,n,2);
  const channels=['weight','tilt','slip','crack','extent','relief','strength','grade'];
  const f=Object.fromEntries(channels.map(k=>[k,new Float32Array(h.length)]));
  for(let i=n+1;i<h.length-n-1;i++){
    const x=i%n-127.5,z=(i/n|0)-127.5;
    const u=x*c+z*s,v=z*c-x*s;
    f.tilt[i]=stratify(spec,u,v);
    f.weight[i]=(1-mask[i])*fade((h[i]-9)/7)*fade((125-Math.max(Math.abs(x),Math.abs(z)))/8)
      *fade((98-z)/25)*(1-edge[i]);
    if(!f.weight[i])continue;
    f.slip[i]=fault(spec,u,v);
    f.crack[i]=fractures(spec,u,v);
    f.extent[i]=block(u/39,v/33,spec.phase+3);
    f.relief[i]=h[i]-broad[i];
    f.grade[i]=Math.hypot(broad[i-1]-broad[i+1],broad[i-n]-broad[i+n])*.5;
    f.strength[i]=.4+.6*fade(f.extent[i]*1.7);
  }
  return {h,n,key,mask,spec,...f};
}

// One laterally persistent contact per district. Blend the two possible
// horizons by resistance, never snap elevations to a repeating grid.
function scarp(y,top,width){
  const d=y-top;
  if(Math.abs(d)>width)return 0;
  return (width*.41*Math.tanh(d*.95)+width*.13)*(1-fade(Math.abs(d)/width));
}
function cap(f,i,y){
  const t=y+f.tilt[i],a=fade((f.extent[i]-.28)/.39);
  return (1-a)*scarp(t,f.spec.beds[1].top-2,6)+a*scarp(t,f.spec.beds[3].top-3,8);
}
function move(f,h,amount,talus){
  const delta=new Float32Array(h.length);
  for(let i=0;i<h.length;i++){
    if(!f.weight[i]||(talus&&h[i]>33))continue;
    let j=i;
    for(let k=0;k<(talus?5:1);k++){
      let to=j;
      for(const d of [-1,1,-f.n,f.n])if(f.weight[j+d]&&h[j+d]<h[to])to=j+d;
      if(h[j]-h[to]<(talus?1.3:.35))break;
      j=to;
    }
    if(i===j)continue;
    const mass=amount*Math.min(talus?.65:.27,(h[i]-h[j])*.12)*f.weight[i]*f.weight[j];
    delta[i]-=mass;delta[j]+=mass;
  }
  for(let i=0;i<h.length;i++)h[i]+=delta[i];
}

// Registered op names and strengths are serialized. Add new code explicitly,
// never execute code embedded in a candidate file.
const displace=fn=>(f,h,a)=>{
  const {weight}=f;
  for(let i=0;i<h.length;i++)if(weight[i])
    h[i]=Math.min(60,Math.max(9,h[i]+a*weight[i]*fn(f,i,h[i])));
};
export const rules=Object.freeze({
  caprock:displace(cap),
  fault:displace((f,i)=>f.slip[i]*3.4*fade(f.grade[i])),
  joint:displace((f,i)=>-2.5*f.crack[i]*fade(f.grade[i])),
  erosion:displace((f,i)=>-f.relief[i]*(1-.6*f.strength[i])),
  retreat:displace((f,i)=>-2.2*(1-f.strength[i]+f.crack[i]*.5)*fade(f.grade[i])),
  // Local contrast steepens exposed shoulders without adding a second bed.
  cliff:displace((f,i)=>2.4*Math.tanh(.9*f.relief[i])*fade(f.grade[i])),
  mesa:displace((f,i,y)=>fade((y-24)/9)*fade(f.extent[i]*1.8)*(f.spec.beds[3].top-f.tilt[i]-y)),
  butte:displace((f,i,y)=>fade((y-19)/8)*fade((f.slip[i]-.18)*4)*fade(f.extent[i])*5),
  canyon:displace((f,i)=>-3*fade(f.grade[i])*fade(-f.relief[i])),
  talus:(f,h,a)=>move(f,h,a,true),
  sediment:(f,h,a)=>move(f,h,a,false)
});
export function sculpt(f,ops){
  if(!Array.isArray(ops)||ops.length>12)throw Error('Expected up to 12 operations');
  const out=f.h.slice();
  for(const op of ops){
    if(!Array.isArray(op)||op.length!==2||!Object.hasOwn(rules,op[0])||typeof op[0]!=='string'||
       !Number.isFinite(op[1])||op[1]<0||op[1]>1)throw Error('Unknown rule or invalid strength');
    if(op[1])rules[op[0]](f,out,op[1]);
  }
  return out;
}
