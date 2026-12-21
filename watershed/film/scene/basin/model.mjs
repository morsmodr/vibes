// The pilot operates on the eroded substrate BEFORE springs and the year.
// Both the offline search and the film worker use this module.
import {seededRandom} from '../../../src/random.ts';
import {landscapeOf} from '../../../src/view/landscape.ts';
import {carveRivers} from '../../../src/terrain.ts';

export const version='basin-formation/3';
export const knobs=['beds','split','apron','drain'];
const sat=t=>Math.max(0,Math.min(1,t));
export function fade(t){t=sat(t);return t*t*(3-2*t);}
export function formation(seed){
  const r=seededRandom(seed^0x49e320);
  const strike=.2+1.1*r(), dip=.019+.029*r(), phase=r()*20;
  const ledge=20+4*r(), cap=ledge+12+4*r();
  return {strike,dip,phase,joints:10+7*r(),beds:[
    {name:'apron',top:10,resistance:.18},
    {name:'lower sandstone',top:ledge,resistance:.89},
    {name:'recessive bed',top:ledge+4+r()*2,resistance:.25},
    {name:'upper sandstone',top:cap,resistance:1},
    {name:'cap',top:cap+10+r()*4,resistance:.72},
    {name:'plateau',top:61,resistance:.42}
  ]};
}

export function blur(h,n,r){
  let src=h;
  for(const step of [1,n]){
    const dst=new Float32Array(h.length);
    for(let i=0;i<h.length;i++){
      const x=step===1?i%n:Math.floor(i/n);
      let total=0;
      for(let j=-r;j<=r;j++) total+=src[i+step*Math.max(-x,Math.min(n-1-x,j))];
      dst[i]=total/(2*r+1);
    }
    src=dst;
  }
  return src;
}

export function joint(x,offset){
  const a=Math.floor(x);
  let d=1;
  for(let k=a-1;k<=a+1;k++){
    const h=Math.sin(38.932*k+offset)*9245.15;
    d=Math.min(d,Math.abs(x-k-.15-.7*(h-Math.floor(h))));
  }
  return 1-fade(d/.23);
}

// Tiling, tilted fault blocks with an approximately one-cell weathered
// boundary. Adjacent units share a contact but retreat independently.
export function block(u,v,phase){
  const x=Math.floor(u),z=Math.floor(v);
  const a=fade((u-x-.4)*5),b=fade((v-z-.4)*5);
  function cell(i,j){
    const r=Math.sin((x+i)*127.1+(z+j)*311.7+phase)*43758.54;
    return r-Math.floor(r);
  }
  return (1-b)*((1-a)*cell(0,0)+a*cell(1,0))+b*((1-a)*cell(0,1)+a*cell(1,1));
}

export function basis(h,n,seed){
  if(n!==256 || landscapeOf(seed)!=='basin') throw Error('Expected 256-cell Basin');
  const spec=formation(seed), {strike,dip,phase,beds,joints}=spec;
  const c=Math.cos(strike),s=Math.sin(strike);
  const floor=blur(blur(h,n,3),n,2), catchment=h.slice();
  // An initial routing pass marks channels. Setbacks follow the wash
  // rather than a fixed band down the centre. Re-route after uplift.
  carveRivers(catchment,n,seed);
  const wash=blur(blur(Float32Array.from(h,(v,i)=>Math.min(1,(v-catchment[i])*2)),n,6),n,3);
  const retreat=new Float32Array(h.length), strength=retreat.slice();
  const lines=new Float32Array(h.length), damage=lines.slice(), weight=lines.slice();
  for(let i=0;i<h.length;i++){
    const x=i%n-127.5, z=(i/n|0)-127.5;
    const u=x*c+z*s, v=z*c-x*s;
    const roll=.6*Math.sin(v*.048+phase)+.37*Math.sin(.073*u+.04*v);
    lines[i]=dip*u+roll;
    const a=joint((u+roll*.78)/joints,phase),b=joint((v+.15*u-.4*roll)/(joints*1.5),phase+47);
    damage[i]=Math.max(a,b*.85)*(.7+.3*Math.sin(.072*v-.031*u+phase));
    if(i<n || i>=n*(n-1))continue;
    const panel=block((u+roll)/joints,(v+.13*u)/(.77*joints),phase);
    const ledges=block((u+.11*v)/32,(v+1.7*roll)/24,phase+3);
    const pocket=block((u+.15*v)/6,(v-.17*u)/8,phase+9);
    const slope=Math.hypot(floor[i+1]-floor[i-1],floor[i+n]-floor[i-n])*.5;
    const wall=fade((slope-.15)/1.25);
    retreat[i]=wall*((panel-.5)*6.3+(pocket-.5)*1.6-1.45*damage[i]);
    strength[i]=.57+.43*fade(ledges*1.5-.12);
    weight[i]=fade((h[i]-9)/9)*fade((126-Math.max(Math.abs(x),Math.abs(z)))/10)
      *fade((99-z)/26);
  }
  return recipe=>{
    for(const k of knobs) if(!Number.isFinite(recipe[k])||recipe[k]<0||recipe[k]>1)
      throw Error('Invalid formation weight '+k);
    const start=performance.now(),out=h.slice();
    for(let i=0;i<h.length;i++){
      if(!weight[i]) continue;
      const broad=h[i]+recipe.beds*.68*(floor[i]-h[i]);
      const setback=recipe.drain*wash[i]*9;
      const broken=recipe.split*damage[i];
      const crack=retreat[i]*(.75*recipe.beds+.25*recipe.split)-2.2*broken;
      const y=broad+lines[i]-setback+crack;
      let lo=0,bed=beds[0];
      for(const unit of beds){
        bed=unit;
        if(y<=bed.top)break;
        lo=unit.top;
      }
      // A broad shoulder above a compact cliff, with quieter intermediate
      // units. Break the bench locally where a joint breaches its edge.
      const thickness=bed.top-lo, t=sat((y-lo)/thickness);
      const wall=fade((t-.14)/.49);
      // Leave a tilted bench under each strong bed. Alternate concave
      // and resistant intervals while keeping the profile monotone.
      const shoulder=fade((t-.62)/.24);
      const profile=bed.resistance<.4 ? .54*t+.46*shoulder : wall;
      const ledge=(profile-t)*thickness*Math.max(.7,bed.resistance)*strength[i]*(1-.56*broken);
      out[i]=Math.min(58,h[i]+weight[i]*(broad-h[i]+recipe.beds*ledge-setback+crack));
    }
    if(recipe.apron){
      // Loose debris travels downhill across several cells. Limit transport
      // to the foot of steep faces and stop before the playable flats.
      const deposits=new Float32Array(h.length);
      for(let i=n+1;i<h.length-n-1;i++){
        if(!weight[i]||out[i]>33) continue;
        let foot=i;
        for(const d of [-n,n,-1,1]) if(out[i+d]<out[foot]) foot=i+d;
        const drop=out[i]-out[foot];
        if(drop<1.25) continue;
        let j=foot;
        for(let k=0;k<6;k++){
          if(!weight[j]||out[j]<10)break;
          let next=j;
          for(const d of [-n,n,-1,1]) if(out[j+d]<out[next]) next=j+d;
          if(out[j]-out[next]<.83 || k===5){
            const amount=Math.min(.9,(drop-1.25)*.38)*weight[j]*weight[i]*recipe.apron;
            deposits[j]+=amount;deposits[i]-=amount;
            break;
          }
          j=next;
        }
      }
      const spread=blur(deposits,n,1);
      for(let i=0;i<out.length;i++)out[i]+=weight[i]*spread[i];
    }
    return {ground:out,ms:performance.now()-start};
  };
}

export function generate(h,n,seed,config){
  if(config.version!==version) throw Error('Unknown generator');
  return basis(h,n,seed)(config.recipe).ground;
}
