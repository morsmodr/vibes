// Shared, opt-in visual relief. The caller supplies immutable landscape
// heights and a time-independent exclusion weight for every attachment.
const ease = x => (x=Math.min(1,Math.max(0,x)),x*x*(3-2*x));
const mix = (a,b,k) => a+(b-a)*k;
function sample(h, n, x, z) {
  x=Math.min(n-1.001,Math.max(0,x+(n-1)/2));
  z=Math.min(n-1.001,Math.max(0,z+(n-1)/2));
  const i=Math.floor(x), j=Math.floor(z), a=j*n+i;
  return mix(mix(h[a],h[a+1],x-i),mix(h[a+n],h[a+n+1],x-i),z-j);
}

// Lift a connected spine over a divide, narrowing toward the crest.
// Fold one flank more than the other, then incise secondary hanging valleys.
function spine(x,z,p) {
  const bend=8*Math.sin(z*.024+p)+3*Math.sin(z*.061+x*.029-p);
  const axis=x+.24*z+bend;
  const main=axis+10*Math.sin(axis*.031+p)+4*Math.sin(z*.043+p);
  const u=Math.sin(main*.036+p);
  const fork=Math.sin(axis*.106-.043*z+1.9*p+.52*Math.sin(z*.074));
  const keel=Math.abs(u)*(.78+.16*fork);
  const notch=Math.abs(Math.sin(.182*axis-.059*z+p+.6*fork));
  return 1.14-2.35*keel+.17*fork-.24*(1-ease(notch/.32));
}

export function sculpt(g, {local, heights, mask, key, amount=1, cirque=false}) {
  const n=Math.sqrt(heights.length), phase=(key%191)*.72;
  const {position:p,normal}=g.attributes;
  const original=normal.array.slice();
  const weight=new Float32Array(p.count);
  const at=(x,z)=>sample(heights,n,x,z);
  let changed=0,maxDelta=0,minimum=0;
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),edge=Math.max(Math.abs(x),Math.abs(z));
    let dy,w;
    if(local){
      w=ease((y-9)/12)*ease((125-edge)/14)*mask(x,z);
      if(!w) continue;
      // Compare the longitudinal valley profile with its enclosing walls.
      // A broad, low trough loses small knolls. Erode less at a divide.
      const slide=.18+.13*Math.cos(z*.037+phase);
      function mean(r) {
        const centre=at(x,z);
        return (4*centre+2*(at(x-r,z)+at(x+r,z)+at(x-slide*r,z+r)+at(x+slide*r,z-r))
          +at(x-r,z+r)+at(x+r,z+r)+at(x-r,z-r)+at(x+r,z-r))/16;
      }
      const soft=.45*mean(4)+.35*mean(8)+.20*mean(13);
      const axis=(at(x-slide*9,z+9)+at(x+slide*9,z-9)+2*soft)/4;
      const flank=.25*(at(x-24,z)+at(x+24,z)+at(x-33,z)+at(x+33,z));
      const wall=ease((axis-flank+3.2)/7.4);
      const region=spine(x,z,phase);
      const crest=ease((axis-13)/23);
      const mass=(.46+wall*.58)*region+wall*.74-.28;
      const target=axis+mass*(2.3+7.4*crest);
      dy=(target-y)*.84+(y-mean(2))*.37;
      if(cirque) {
        // Run a lower, longer shoulder down each divide. Work in the
        // downhill frame and leave room for the stream at its foot.
        const u=x+slide*z+3*Math.sin(z*.061+phase);
        const axisRidge=1-Math.min(1,1.35*Math.abs(Math.sin(u*.046+phase)));
        const comb=ease((axis-flank+1.5)/6)*.5+.5*axisRidge;
        const scour=(1-comb)*(1-comb);
        const detail=(y-mean(2))*.62+(.32-Math.abs(Math.sin(.27*u+.092*z)))*crest;
        dy=axis-y + (comb*(3.5+8*crest)-scour*3.8-1.2)+detail;
      }
      dy=Math.max(-.27*y,Math.min(13,dy));
    } else {
      // The distant mesh has larger triangles. Shape whole mountain
      // groups first. Keep the pass open and let individual peaks stand apart.
      w=ease((edge-146)/48)*ease((990-edge)/350)*ease((y-28)/47);
      if(!w) continue;
      const scale=1.45+ease((edge-170)/220)*1.18;
      const ridge=spine(x/scale,z/scale,phase);
      const crown=ease((y-63)/60);
      const joint=Math.abs(Math.sin(x*.076+z*.021+y*.013+.48*Math.sin(z*.059)+phase));
      dy=(8+20*crown)*ridge+13*crown-6*(1-ease(joint/.45));
      if(cirque) {
        const comb=spine((x+.15*z)/2.3,z/2.6,phase+.9);
        const saddle=(1-ease((edge-170)/100));
        const erode=1-ease(joint/.54);
        dy=(.61*ridge+.39*comb)*(9+21*crown)+crown*7-5*erode-
          saddle*(9-5*Math.sin(.044*x+phase));
      }
    }
    const delta=dy*w*amount;
    p.setY(i,y+delta);
    weight[i]=w;
    maxDelta=Math.max(maxDelta,delta);
    minimum=Math.min(minimum,delta);
    changed++;
  }
  if(!changed) throw Error('No exposed Alpine relief');
  g.computeVertexNormals();
  for(let i=0;i<p.count;i++){
    const a=i*3,w=weight[i];
    if(!w)normal.setXYZ(i,original[a],original[a+1],original[a+2]);
    else if(w<1){
      const x=mix(original[a],normal.getX(i),w),y=mix(original[a+1],normal.getY(i),w),z=mix(original[a+2],normal.getZ(i),w);
      const len=Math.hypot(x,y,z)||1;
      normal.setXYZ(i,x/len,y/len,z/len);
    }
  }
  for(const attr of [p,normal]){attr.clearUpdateRanges();attr.needsUpdate=true}
  g.computeBoundingBox();g.computeBoundingSphere();
  return {changed,minimum,maxDelta};
}
