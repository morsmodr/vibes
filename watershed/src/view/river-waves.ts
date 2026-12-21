// One-way detail solver. Inputs are the game's coupled display fields in
// metre cells, including its real gates and banks. No writes to WaterSim.
// Two half-metre intervals per face. Only active wet patches are advanced.
type Reach = {bed: Float32Array, river: Float32Array, current: Uint8Array};
export const waveVersion = "river-waves/1";
export const metresPerCode = 1 / 1024;
const sat=(v:number)=>Math.min(1,Math.max(0,v));
const dt=1/30;
export function riverWaves(n:number, seed:number) {
  const w=2*n-1, length=w*w;
  if(length>=524288 || n<5)throw Error("unsupported river lattice");
  const field=()=>new Float32Array(length);
  let eta=field(), velocity=field(), foam=field();
  let next=field(), acceleration=field(), white=field();
  const c2=field(), ux=field(), uz=field(), input=field(), loss=field(), cap=field();
  const phase=field(), rate=field(), packet=new Uint32Array(length);
  let cells=new Uint32Array(length), prior=new Uint32Array(length);
  let count=0, tick=0;
  for (let i=0;i<length;i++){
    let h=Math.imul(i^seed,0x9e3779b1);
    h=Math.imul(h^h>>>16,0x7feb352d);h^=h>>>15;
    phase[i]=(h&65535)*(Math.PI/32768);
    rate[i]=.137+((h>>>16)&255)*.00065;
  }
  // Reduced linear wave equation on the moving reach:
  // D eta / Dt = v, D v / Dt = div(c² grad eta) - damping*v + forcing.
  // Bound speed at depth to represent only the short surface band. The
  // long pressure waves and all water volumes belong to the bulk solve.
  function update({bed,river,current}:Reach) {

    for(let z=1;z<n-1;z++) for(let x=1;x<n-1;x++){
      const i=z*n+x,d=river[i];
      if(d<.04)continue;
      const u=(current[2*i]-128)/127, v=(current[2*i+1]-128)/127;
      const speed=Math.sqrt(u*u+v*v);
      const transport=2.7/Math.max(.42,1-speed);
      const gain=Math.min(transport,3.7/Math.max(.01,speed));
      const l=i-1,r=i+1,b=i-n,f=i+n;
      // The directional bed change is larger at a constriction or shoal
      // than on a uniform grade. Cross-flow shear sheds wakes downstream.
      const dx=(bed[r]-bed[l])*.5, dz=(bed[f]-bed[b])*.5;
      const rise=Math.abs(u*dx+v*dz);
      const relief=Math.abs(bed[l]+bed[r]+bed[b]+bed[f]-4*bed[i]);
      const curl=Math.abs(current[2*r+1]-current[2*l+1]-current[2*f]+current[2*b])/254;
      const compression=Math.max(0,(current[2*l]-current[2*r]+current[2*b+1]-current[2*f+1])/254);
      const froude=speed*gain/Math.sqrt(9.81*Math.max(.08,d));
      const reach=sat(1.28/(d+.38));
      const turbulence=sat((rise*1.5+Math.min(.8,relief)*speed*.74+curl*.83+compression*1.6)*reach);
      const work=sat(speed*2.35)*turbulence*(.23+.77*sat(froude));
      for(let j=0;j<4;j++){
        const sx=j&1,sz=j>>1,p=(z*2+sz)*w+x*2+sx;
        // Never interpolate a wave across a dry face or unopened sill.
        if((sx&&river[r]<.04)||(sz&&river[f]<.04)||(j===3&&river[f+1]<.04))continue;
        const h=j===0?d:j===3?(d+river[r]+river[f]+river[f+1])*.25:(d+river[sx?r:f])*.5;
        cells[count++]=p;
        c2[p]=9.81*Math.min(.68,h)*4;
        cap[p]=Math.min(.115,Math.max(0,h-.07)*.19);
        loss[p]=Math.exp(-dt*(1.24+1.7/(1+h*6)+1.1*speed));
        input[p]=work;
        ux[p]=u*gain*dt*2; uz[p]=v*gain*dt*2;
      }
    }
  }
  // Shared face weight is zero at dry neighbours: a reflecting boundary.
  // Advect only across wet faces. The clipped speed keeps the sum of
  // the two upwind Courant numbers below .36 at 30 Hz.
  function step() {
    tick++;
    for(let j=0;j<count;j++){
      const p=cells[j],h=eta[p],v=velocity[p],a=foam[p],c=c2[p];
      const l=p-1,r=p+1,b=p-w,f=p+w;
      const restoring=Math.min(c,c2[l])*(eta[l]-h)+Math.min(c,c2[r])*(eta[r]-h)
        +Math.min(c,c2[b])*(eta[b]-h)+Math.min(c,c2[f])*(eta[f]-h);
      const x=ux[p]>0?l:r,z=uz[p]>0?b:f;
      const ax=c2[x]?Math.abs(ux[p]):0, az=c2[z]?Math.abs(uz[p]):0, stay=1-ax-az;
      const incoming=stay*h+ax*eta[x]+az*eta[z];
      const momentum=stay*v+ax*velocity[x]+az*velocity[z];
      // Signed, zero-mean vortex forcing with fixed spatial phase. No noise
      // on a flat, evenly moving sheet. Weak low-frequency restoring force
      // prevents the small surface band from developing a standing bias.
      const source=input[p]*3.65*Math.sin(phase[p]+tick*rate[p]);
      const vel=(momentum+dt*(restoring-4*h+source))*loss[p];
      const limit=cap[p];
      const y=Math.min(limit,Math.max(-limit,incoming+dt*vel));
      next[p]=y;
      acceleration[p]=Math.abs(y)>=limit ? 0 : vel;
      const breaking=sat((-restoring*.35+Math.abs(vel)*1.3-.09))*input[p];
      white[p]=Math.min(.94,(stay*a+ax*foam[x]+az*foam[z])*.953+breaking*.24);
    }
    const e=eta;eta=next;next=e;
    const v=velocity;velocity=acceleration;acceleration=v;
    const a=foam;foam=white;white=a;
  }
  function advance(frame:Reach,steps:number){
    // Clear memory left by a shoreline retreat. A re-wetted site starts calm.
    const old=count;
    for(let j=0;j<old;j++) c2[cells[j]]=0;
    const tmp=prior;prior=cells;cells=tmp;count=0;
    update(frame);
    for(let j=0;j<old;j++){
      const i=prior[j];
      if(c2[i]===0) eta[i]=velocity[i]=foam[i]=next[i]=white[i]=acceleration[i]=0;
    }
    for(let s=0;s<steps;s++)step();
    let used=0;
    for(let k=0;k<count;k++){
      const i=cells[k],v=Math.round(eta[i]/metresPerCode),a=Math.round(foam[i]*31);
      if(v||a) packet[used++]=i|((v+128)<<19)|(a<<27);
    }
    return packet.slice(0,used);
  }
  return {advance, width:w, get active(){return count}, get steps(){return tick},
    get allocatedBytes(){return length*17*4}};
}

// Sparse cache for random access. The texture is one RG8 pair per site.
// Linear interpolation uses the exact pair of solver samples in the viewer.
export function writeWaves(dst:Uint8Array, a:Uint32Array,b:Uint32Array,t:number) {
  new Uint16Array(dst.buffer,dst.byteOffset,dst.length/2).fill(128);
  function add(source:Uint32Array,k:number){
    if(k<=0)return;
    for(let j=0;j<source.length;j++){
      const word=source[j],i=(word&524287)*2;
      dst[i]+=Math.round((((word>>>19)&255)-128)*k);
      dst[i+1]=Math.min(255,dst[i+1]+Math.round((word>>>27)*(255/31)*k));
    }
  }
  add(a,1-t);add(b,t);
}
