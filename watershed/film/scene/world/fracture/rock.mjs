import {shape as previous} from '../tail/geology.mjs';
import {fade,blur,block} from '../../basin/model.mjs';
export const version='basin-joints/1';
const sat=(v,k)=>Math.max(-k,Math.min(k,v));
const rand=(x,y,s)=>{const t=Math.sin(x*127.1+y*311.7+s)*43758.54;return t-Math.floor(t)};

// Anisotropic fracture cells. The nearest two nuclei define a physical
// distance to the joint, with a different setback on each side.
function plate(u,v,phase){
 let d=Infinity,e=Infinity,ax,ay,bx,by,id;
 for(let i=Math.floor(u)-1;i<=Math.floor(u)+1;i++)for(let j=Math.floor(v)-1;j<=Math.floor(v)+1;j++){
  const x=i+.2+.6*rand(i,j,phase),y=j+.2+.6*rand(i,j,phase+13);
  const r=(u-x)**2+(v-y)**2;
  if(r<d){e=d;bx=ax;by=ay;d=r;ax=x;ay=y;id=rand(i,j,phase+27)}
  else if(r<e){e=r;bx=x;by=y}
 }
 return [(e-d)/Math.max(.01,2*Math.hypot(ax-bx,ay-by)),id];
}

// Accumulate dry contributing area on the input bed. Rework weak parallel
// rills into the surrounding fan, leaving convergent washes incised.
function washes(f,out,amount){
 if(!amount)return;
 const {n,h,mask}=f,area=new Float32Array(h.length).fill(1);
 const order=Uint32Array.from(h,(_,i)=>i).sort((a,b)=>h[b]-h[a]);
 const offsets=[-1,1,n,-n,n+1,n-1,1-n,-1-n];
 for(const i of order){
  if(i<n||i>=h.length-n||!(i%n)||i%n===n-1)continue;
  let best=0,to=i;
  for(const d of offsets){
   const slope=(h[i]-h[i+d])*(Math.abs(d)===1||Math.abs(d)===n?1:Math.SQRT1_2);
   if(slope>best){to=i+d;best=slope}
  }
  if(to!==i)area[to]+=area[i];
 }
 const halo=blur(mask,n,3),target=h.slice(),path=new Float32Array(h.length);
 for(let i=0;i<h.length;i++)path[i]=fade((Math.log2(area[i])-4.8)/3.5);
 const cover=blur(path,n,1);
 for(let k=0;k<4;k++){
  const old=target.slice();
  for(let i=n+1;i<h.length-n-1;i++){
   if(mask[i]||h[i]>13||i%n<2||i%n>n-3)continue;
   let sum=0,w=0;
   for(const d of offsets){
    const dy=old[i+d]-old[i],a=1/(1+dy*dy*.7);
    sum+=dy*a;w+=a;
   }
   target[i]+=sum/w*.87;
  }
 }
 for(let i=0;i<h.length;i++){
  if(mask[i]||h[i]>=13)continue;
  const x=i%n,z=i/n|0;
  const w=fade((13-h[i])/5)*fade((Math.min(x,z,n-x-1,n-z-1)-2)/6)*(1-halo[i]);
  const channel=fade(cover[i]*2.7+path[i]*.45);
  const delta=(target[i]-h[i])*(1-channel)-.13*channel;
  out[i]+=amount*w*sat(delta,.60);
 }
}
export function shape(f,recipe){
 const {parent,design:p}=recipe;
 for(const [key,max] of Object.entries({cut:1.5,scale:18,breakup:1.5,wash:1.15,facet:1.2}))
  if(!Number.isFinite(p[key])||p[key]<0||p[key]>max)throw Error('Invalid '+key);
 if(p.scale<4)throw Error('Invalid spacing');
 if(p.bench!==undefined&&(!Number.isFinite(p.bench)||p.bench<0||p.bench>1.5))throw Error('Invalid bench');
 const src=previous(f,parent),out=src.slice();
 const {n,spec,weight}=f,c=Math.cos(spec.strike),s=Math.sin(spec.strike);
 const avg=blur(src,n,2),broad=blur(src,n,5);
 for(let i=4*n;i<src.length-4*n;i++){
  if(!weight[i]||i%n<4||i%n>n-5)continue;
  const x=i%n-128,z=(i/n|0)-128,h=src[i];
  const u=c*x+s*z,v=c*z-s*x,phase=spec.phase;
  const dip=h+f.tilt[i]*.8;
  const cap=spec.beds[3].top*(parent.brief.valley.depth==='high'?1:.82);
  const top=fade((dip-cap+5)/6);
  const [gap,id]=plate((u+top*2.2)/p.scale,(v+.14*u-top*1.6)/(.76*p.scale),phase);
  const joint=1-fade(gap*p.scale/1.7);
  const density=block(u/25,v/30,phase+7);
  const slope=Math.hypot(avg[i+1]-avg[i-1],avg[i+n]-avg[i-n])*.5;
  const w=weight[i]*fade((h-10)/8)*fade((slope+.22)/1.05);
  // Unequal roofs and pocketed recesses disrupt continuous stair treads.
  const lip=cap+1.9*(density-.5)+2.8*(id-.5);
  const ledge=Math.exp(-((dip-lip+3.6)**2)/9);
  const split=joint*(2.1+3.7*density)*(.52+.48*top);
  const shift=p.cut*((id-.52)*6.6*(1-.5*joint)-split);
  const wall=p.breakup*(sat((avg[i]-broad[i])*.9,2.7)-ledge*3.7*fade((.92-id)*1.7));
  const faceting=p.facet*(.52*(avg[i]-h)+.48*sat(h-broad[i],2));
  let form=shift+wall+faceting;
  if(p.bench){
   // One interrupted strut per formation. A varying contact replaces
   // a portion of the column with a shelf above an eroded recess.
   const datum=lip-5.1+2.6*(density-.5)+2*(id-.5);
   const y=dip-datum,band=fade((y+7)/5)*(1-fade((y-2)/6));
   const trim=(2.25-y)*band*fade((y+1.2)/2.5)-2.6*band*fade(-y/3);
   const visibility=.25+.75*fade(1.6*density-.46*joint);
   form=form*(1-.42*band)+p.bench*visibility*trim;
  }
  out[i]=Math.max(8,Math.min(59.9,h+w*sat(form,7.4)));
 }
 if(p.bench){
  const h=out.slice();
  for(let i=n;i<h.length-n;i++)if(weight[i]){
   const max=Math.max(h[i-1],h[i+1],h[i-n],h[i+n]);
   out[i]=Math.min(h[i],max+.78);
  }
 }
 washes(f,out,p.wash);
 return out;
}
