// A current-following surface layer. No writes to the dam, terrain or gameplay water.
// World coordinates are X,Z in metres. The outer reach includes the receiving bank.
import {point,type Site} from "../../reach/plan.ts";
export type Flow={bed:Float32Array,river:Float32Array,current:Uint8Array};
export type Body={kind:"tree"|"post"|"house",x:number,z:number,bottom:number,top:number,
  rx:number,rz:number,yaw:number,staff?:boolean,leanX?:number,leanZ?:number};
export const wakeVersion="reach-wakes/1";
const sat=(x:number)=>Math.min(1,Math.max(0,x));
const ramp=(x:number,a:number,b:number)=>{const r=sat((x-a)/(b-a));return r*r*(3-2*r)};
const dt=1/30;
const ring=[-1,-1,0,-1,1,-1,1,0,1,1,0,1,-1,1,-1,0];
type Bubble={x:number,z:number,life:number,driftX:number,driftZ:number,sign:number,amount:number,age:number};

// Two opposing sheets leave each wetted body. Float a cloud of short-lived
// parcels down the actual reach, retaining lateral momentum for a few ticks.
export function wakeField(n:number,seed:number,bodies:Body[],gate?:Site) {
  const w=2*n-1, half=(n-1)*.5, size=w*w;
  if(size>=524288||n<5)throw Error("unsupported wake lattice");
  const lift=new Float32Array(size),air=new Float32Array(size),seen=new Uint8Array(size);
  const ids=new Uint32Array(size),packed=new Uint32Array(size);
  let used=0,tick=0;
  const particles:Bubble[]=[];
  const phase=(i:number)=>((Math.imul(i^seed,0x9e3779b1)>>>8)/16777216)*6.283185;
  const objects=bodies.map((b,i)=>({...b,c:Math.cos(b.yaw),s:Math.sin(b.yaw),phase:phase(i)}));
  // Resolve solid footprints only on the few cells they overlap. The
  // gameplay solver stays independent of these cosmetic obstacles.
  const solid=new Int16Array(n*n);
  const blocks=objects.filter(o=>o.kind!=="tree"&&!o.staff);
  for(let j=0;j<blocks.length;j++){
    const b=blocks[j], r=Math.hypot(b.rx,b.rz)+.75;
    for(let z=Math.max(0,Math.floor(b.z+half-r));z<Math.min(n,b.z+half+r);z++)
      for(let x=Math.max(0,Math.floor(b.x+half-r));x<Math.min(n,b.x+half+r);x++)
        solid[z*n+x]=j+1;
  }
  function inside(x:number,z:number,plan:boolean){
    const id=solid[Math.round(z+half)*n+Math.round(x+half)];
    if(!id)return false;
    const o=blocks[id-1];
    if(plan&&o.kind==="post"||level<o.bottom||level>o.top)return false;
    const u=x-o.x,v=z-o.z;
    return Math.abs(u*o.c-v*o.s)<o.rx&&Math.abs(u*o.s+v*o.c)<o.rz;
  }
  const stats={trees:0,posts:0,houses:0,jets:0,particles:0};
  let water:Flow;
  // Bilinear reconstruction over wet neighbours only. Reject the nearest
  // dry cell so a parcel cannot sample through a ridge into another reach.
  let ux=0,uz=0,h=0,level=0;
  function read(x:number,z:number){
    x+=half;z+=half;
    if(x<1||z<1||x>=n-2||z>=n-2)return false;
    const {river:d,bed,current:v}=water;
    if(d[Math.round(x)+n*Math.round(z)]<.08)return false;
    const i=Math.floor(x)+n*Math.floor(z),a=x-Math.floor(x),b=z-Math.floor(z);
    let wt=0;ux=uz=h=level=0;
    for(let j=0;j<4;j++){
      const k=i+(j&1)+(j>>1)*n;
      if(d[k]<.06)continue;
      const t=((j&1)?a:1-a)*((j&2)?b:1-b);
      wt+=t;ux+=t*(v[k*2]-128);uz+=t*(v[k*2+1]-128);h+=d[k]*t;level+=(bed[k]+d[k])*t;
    }
    if(wt<.25)return false;
    h/=wt;level/=wt;
    const speed=Math.sqrt(ux*ux+uz*uz)/(127*wt);
    const gain=Math.min(2.7/Math.max(.32,1-speed),4.8/Math.max(speed,.01))/(127*wt);
    ux*=gain;uz*=gain;
    return true;
  }
  // Compact deposition with smooth support in half-metre cells. Coverage
  // combines as the union of bubbles, never an unbounded additive stripe.
  function deposit(x:number,z:number,r:number,y:number,foam:number) {
    x=(x+half)*2;z=(z+half)*2;r*=2;
    const inv=1/(r*r),endX=Math.min(w-2,x+r),endZ=Math.min(w-2,z+r);
    for(let j=Math.max(1,Math.ceil(z-r));j<=endZ;j++)for(let i=Math.max(1,Math.ceil(x-r));i<=endX;i++){
      const f=1-((i-x)**2+(j-z)**2)*inv;
      if(f<=0)continue;
      const ix=(i>>1)+(j>>1)*n,d=water.river;
      if(d[ix]<.08||((i&1)&&d[ix+1]<.08)||((j&1)&&d[ix+n]<.08)||((i&j&1)&&d[ix+n+1]<.08))continue;
      const p=j*w+i, k=f*f;
      if(!seen[p]){seen[p]=1;ids[used++]=p}
      lift[p]+=k*y;
      air[p]+=(1-air[p])*Math.min(1,k*foam);
    }
  }
  function emit(x:number,z:number,dx:number,dz:number,strength:number,sign:number,life:number){
    if(strength<.025)return;
    particles.push({x,z,driftX:dx,driftZ:dz,amount:strength,sign,age:0,life});
  }
  function step(plan:boolean,gateOpen:number){
    tick++;
    for(let i=0;i<used;i++){const p=ids[i];lift[p]=air[p]=seen[p]=0}
    used=0;
    stats.trees=stats.posts=stats.houses=stats.jets=0;
    for(let k=0;k<objects.length;k++){
      const o=objects[k];
      if(o.kind==="post"&&!o.staff&&plan)continue;
      // A plinth may still be dry at its centre as water sweeps past a
      // corner. Find the strongest wetted edge in the actual orientation.
      if(o.kind==="tree"||o.staff){
        if(!read(o.x,o.z))continue;
      }else{
        let best=0, u=0,v=0,d=0,s=0;
        for(let j=0;j<8;j++){
          const a=ring[2*j]*(o.rx+.10);
          const b=ring[2*j+1]*(o.rz+.10);
          if(!read(o.x+o.c*a+o.s*b,o.z-o.s*a+o.c*b))continue;
          const energy=(ux*ux+uz*uz)*ramp(level-o.bottom,0,.16)*ramp(h,.08,.32);
          if(energy>best){best=energy;u=ux;v=uz;d=h;s=level}
        }
        if(!best)continue;
        ux=u;uz=v;h=d;level=s;
      }
      const speed=Math.hypot(ux,uz);
      if(speed<.085)continue;
      const wet=ramp(level-o.bottom,0,.16)*(1-ramp(level-o.top,-.06,.12))*ramp(h,.08,.32);
      if(!wet)continue;
      const dx=ux/speed,dz=uz/speed;
      const x=o.x+(o.leanX??0)*(level-o.bottom),z=o.z+(o.leanZ??0)*(level-o.bottom);
      const along=Math.abs(dx*o.c-dz*o.s),cross=Math.abs(dx*o.s+dz*o.c);
      const span=o.rx*cross+o.rz*along, front=o.rx*along+o.rz*cross;
      const a=wet*ramp(speed,.085,1.18)*Math.min(1,.52+span*1.8);
      if(a<.012)continue;
      if(o.kind==="tree")stats.trees++;else if(o.kind==="post")stats.posts++;else stats.houses++;
      // Counter-rotating separation at the two shoulders. Keep the bow
      // anchored while alternate vortices leave with the measured current.
      const beat=Math.sin(o.phase+tick*dt*(o.kind==="tree"?6.2:3.1));
      const small=o.kind==="tree"||o.staff;
      const r=small?.57:.80;
      deposit(x-dx*(front+.12),z-dz*(front+.12),r,.048*a,.48*a);
      for(const side of [-1,1]){
        const rad=side*(span+(small?.10:.24));
        const sx=x-dz*rad,sz=z+dx*rad;
        if(!read(sx,sz))continue;
        const amp=a*(.75+.25*side*beat)*ramp(level-o.bottom,0,.16)*ramp(h,.08,.23);
        deposit(sx,sz,r,-.023*amp,.55*amp);
        const tree=small;
        const outward=side*(.74+.34*amp);
        if((tick+k)%(tree?3:2)===0)emit(sx,sz,-dz*outward,dx*outward,
          amp*(tree?1:1.28),side*beat,(tree?.92:1.66)+.32*amp);
      }
    }
    if(gate&&!plan&&gateOpen>0){
      const dx=gate.dy?gate.direction:0,dz=gate.dx?gate.direction:0;
      const off=dx+n*dz;
      for(let j=0;j<gate.length;j++){
        // The gate withdraws towards positive local X. A closed section
        // cannot seed an aerated jet. The outlet is driven by the solve.
        const aperture=sat(gateOpen*(gate.length+.24)-j);
        if(!aperture)continue;
        const q=point(gate,j),x=q.x-127.5,z=q.y-127.5;
        if(!read(x,z))continue;
        const speed=ux*dx+uz*dz;
        if(speed<.20)continue;
        const i=Math.round(x+half)+n*Math.round(z+half);
        const {bed,river:d,current:v}=water;
        if(d[i-off]<.08||d[i+off]<.08)continue;
        const jump=Math.max(0,bed[i-off]+d[i-off]-bed[i+off]-d[i+off]);
        const froude=speed/Math.sqrt(9.81*Math.max(.10,d[i+off]));
        const lateral=dz?1:n, axis=dz?1:0;
        const shear=Math.abs(v[2*(i+lateral)+axis]-v[2*(i-lateral)+axis])/127;
        const head=ramp(jump,.018,.21);
        const turbulence=sat(.8*head+.68*ramp(froude,.52,1.30)+.32*ramp(shear,.1,.42));
        const power=aperture*(1-.86*ramp(Math.min(d[i+off],d[i-off]),.86,1.58))*turbulence*ramp(speed,.20,1.05)*ramp(h,.10,.34);
        if(power<.02)continue;
        stats.jets++;
        const noise=phase(j+401)+tick*.24;
        const reach=.64+.38*Math.min(froude,1.6)+.22*Math.cos(noise);
        const ax=x+dx*reach,az=z+dz*reach;
        deposit(ax,az,.91,.052*power*Math.sin(noise),.82*power);
        for(let strand=0;strand<2;strand++){
          const t=noise+strand*2.78,side=Math.sin(t);
          const spread=side*.55;
          emit(ax-dz*spread,az+dx*spread,.42*dx-dz*side,.42*dz+dx*side,
            power*(.54+.32*Math.sin(t*1.5)),Math.cos(t),.8+.55*power);
        }
      }
    }
    let alive=0;
    for(const b of particles){
      if(b.age>=b.life||!read(b.x,b.z))continue;
      const x=b.x+dt*(ux+b.driftX),z=b.z+dt*(uz+b.driftZ);
      if(!read(x,z)||inside(x,z,plan))continue;
      b.x=x;b.z=z;b.driftX*=.946;b.driftZ*=.946;b.age+=dt;
      const age=b.age/b.life,amount=b.amount*(1-age)**1.45;
      deposit(x,z,.54+.29*age,.020*amount*b.sign*Math.cos(age*8),amount*.36);
      particles[alive++]=b;
    }
    particles.length=alive;stats.particles=alive;
  }
  function advance(f:Flow,steps:number,planning=false,opening=0){
    water=f;
    for(let k=0;k<steps;k++)step(planning,opening);
    let len=0;
    for(let k=0;k<used;k++){
      const p=ids[k],a=Math.round(air[p]*31),q=Math.round(Math.min(.075,Math.max(-.075,lift[p]))*1024);
      if(a||q)packed[len++]=p|((128+q)<<19)|(a<<27);
    }
    return packed.slice(0,len);
  }
  return {advance,stats};
}
