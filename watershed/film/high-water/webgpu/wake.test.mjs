import {wakeField} from "../../../src/view/high-water/wake.ts"
import {writeWaves} from "../../../src/view/river-waves.ts"
import assert from 'node:assert/strict'
const n=288, w=n*2-1, mid=(n-1)/2
const pose={kind:"post",bottom:-1,top:1.8,x:0,z:0,rx:.48,rz:.75,yaw:0}
const seed=777
function channel(u=194,d=1){
 const current=new Uint8Array(2*n*n).fill(128)
 for(let i=0;i<n*n;i++)current[2*i]=u
 return {current,bed:new Float32Array(n*n),river:new Float32Array(n*n).fill(d)}
}
function score(out){
 let behind=0,front=0,above=0,below=0,peak=0
 for(const q of out){
  const p=q&524287, x=p%w*.5-mid,z=Math.floor(p/w)*.5-mid, a=(q>>>27)/31
  if(x>1.5)behind+=a
  if(x< -1.5)front+=a
  if(z<0)above+=a
  if(z>0)below+=a
  peak=Math.max(peak,a)
 }
 return {behind,front,above,below,peak}
}
const sim=()=>wakeField(n,seed,[pose])
const f=channel(),raw=structuredClone(f)
const gt=sim(),a=gt.advance(f,36),b=score(a)
assert.deepEqual(f,raw);assert(b.behind>1&&b.front===0&&b.above>1&&b.below>1)
const backwards=score(sim().advance(channel(62),36))
assert(backwards.front>1&&backwards.behind===0)
const twin=sim();for(let k=0;k<11;k++)twin.advance(f,3)
assert.deepEqual(twin.advance(f,3),a)
const stop=gt.advance(channel(128),5)
assert(stop.length&&gt.advance(channel(128),65).length===0)
for(const v of [channel(128),channel(204,0),channel(199,4)])assert.equal(sim().advance(v,36).length,0)
assert.equal(sim().advance(f,36,true).length,0)
const blocked=channel()
for(let i=0;i<n;i++)blocked.river[i*n+145]=0
assert.equal(score(sim().advance(blocked,55)).behind,0)
const site={x:125,y:127,dx:1,dy:0,direction:1,length:6}
const g=wakeField(n,seed,[],site), release=channel(128,.58)
for(let i=0;i<n*n;i++){
 release.current[2*i+1]=182
 if(Math.floor(i/n)<143)release.river[i]+=.25
}
assert.equal(g.advance(release,20,false,0).length,0)
const early=g.advance(release,12,false,.31)
assert(g.stats.jets===2&&early.length)
const open=g.advance(release,18,false,1)
assert(g.stats.jets===6&&open.length>early.length)
const cold=wakeField(n,seed,[],site)
assert(!cold.advance(channel(128),18,false,1).length)
const mild=channel(128,1.6)
for(let i=0;i<n*n;i++)mild.current[2*i+1]=144
assert(!cold.advance(mild,10,false,1).length)
const pixels=new Uint8Array(w*w*2);writeWaves(pixels,open,open,0)
const double=pixels.slice();writeWaves(double,early,open,1)
assert.deepEqual(double,pixels)
const bright=Uint32Array.of((128<<19)|(31<<27))
writeWaves(double,bright,bright,.5)
assert.equal(double[1],255)
const pier={...pose,kind:'house',rx:2,rz:1.4}
const bank=channel()
for(let i=142;i<=145;i++)for(let j=143;j<=144;j++)bank.river[i+j*n]=0
const house=wakeField(n,seed,[pier])
assert(house.advance(bank,45).length&&house.stats.houses===1)
const tree=wakeField(n,seed,[{...pose,rx:.07,rz:.07,kind:"tree",leanX:.1}])
assert(tree.advance(f,42,true).length)
const flipped=structuredClone(release)
for(let i=0;i<n*n;i++)flipped.current[2*i+1]=74
assert(!wakeField(n,seed,[],site).advance(flipped,28,false,1).length)
assert.throws(()=>wakeField(400,1,[]))
console.log(JSON.stringify({dryCentreWetEdges:true,peakBlend:double[1],opposedDischarge:0,reversal:true,symmetricObstacle:b,backwards,calm:0,dry:0,submerged:0,acrossBarrier:0,closed:0,partialCells:early.length,fullCells:open.length,settled:0,deterministic:true,unchangedSource:true}))
