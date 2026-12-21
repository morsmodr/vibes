import {shape as members} from '../tail/geology.mjs';
import {fade,blur} from '../../basin/model.mjs';
export const version='basin-contacts/1';

// Flood inward from immutable ground. A cell may drain through an edge,
// never through a diagonal crack. A slight grade drains a filled hollow.
export function spill(h,n,editable){
 const seen=new Uint8Array(h.length),q=new Int32Array(h.length);
 const out=h.slice();
 let size=0;
 function push(i){
  let j=size++;
  while(j>0){
   const p=(j-1)>>1;
   if(out[q[p]]<=out[i])break;
   q[j]=q[p];j=p;
  }
  q[j]=i;seen[i]=1;
 }
 const dirs=[1,-1,n,-n];
 for(let i=0;i<h.length;i++)if(!editable[i]&&dirs.some(d=>editable[i+d]))push(i);
 while(size){
  const a=q[0],last=q[--size];
  let j=0;
  while(j*2+1<size){
   let k=j*2+1;
   if(k+1<size&&out[q[k+1]]<out[q[k]])k++;
   if(out[q[k]]>=out[last])break;
   q[j]=q[k];j=k;
  }
  q[j]=last;
  for(const d of dirs){
   const b=a+d;
   if(!editable[b]||seen[b])continue;
   out[b]=Math.min(59.9,Math.max(out[b],out[a]+.045));
   push(b);
  }
 }
 return out;
}

// Align an abrasive pass with local contours. De-emphasize fine corrugation
// on broad exposed panels. Only split rock along converging side washes.
export function shape(f,{parent,design}){
 const {plane,cap,split}=design;
 for(const x of [plane,cap,split])if(!Number.isFinite(x)||x<0||x>1)throw Error('Invalid contact parameter');
 const {n,h,weight,mask}=f;
 const src=members(f,parent),out=src.slice(),wide=blur(src,n,3),halo=blur(mask,n,10);
 const editable=Uint8Array.from(src,(v,i)=>+(weight[i]>0&&v>15));
 const r=parent.brief.valley.depth==='high'?1:.72;
 for(let i=0;i<src.length;i++)if(editable[i]){
  const y=src[i],w=weight[i]*fade((y-15)/5);
  const dx=wide[i+1]-wide[i-1],dz=wide[i+n]-wide[i-n];
  const len=Math.max(.01,Math.hypot(dx,dz)),x=i%n,z=i/n|0;
  let sum=0,total=0;
  for(const d of [-3,-2,-1,1,2,3]){
   const a=Math.round(x+d*dz/len),b=Math.round(z-d*dx/len);
   const dh=src[a+b*n]-y,t=1/(1+(dh/(5*r))**2);
   sum+=dh*t;total+=t;
  }
  const face=fade((len-.6)/2.3),recess=fade((wide[i]-y-.5)/3);
  const tributary=fade(halo[i]*4)*recess;
  const cut=split*tributary*face*f.crack[i]*4.3;
  // A single resistant horizon inclines across the watershed. Erode the
  // weaker bed below and bevel the lip on the plateau side.
  const t=(y-12-f.tilt[i]*.65)/r-26;
  const contact=(3.4*fade((t+2)/3)-1.7-.21*t)*(1-fade((Math.abs(t)-4)/6));
  const crown=fade((t-2)/9)*fade((y-wide[i])/3);
  const change=plane*(sum/total)*(1-.8*tributary)+r*cap*(contact-.4*crown*(t-7))-cut;
  out[i]=Math.min(59.5,Math.max(15,y+w*change));
 }
 return spill(out,n,editable);
}
