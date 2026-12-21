import {riverWaves,writeWaves} from '../../../src/view/river-waves.ts'
import assert from 'node:assert/strict'
const n=42, w=2*n-1, count=n*n, seed=77
function make(hill=false, speed=185){
 const bed=new Float32Array(count), river=new Float32Array(count),current=new Uint8Array(2*count).fill(128)
 for(let i=0;i<count;i++){
  const r=((i%n)-16)**2+(Math.floor(i/n)-20)**2
  bed[i]=hill?.84*Math.exp(-r/4):0;river[i]=1.05-bed[i];current[2*i]=speed
 }
 return {bed,river,current}
}
const flat=make(), calm=make(true,128), bump=make(true)
const s=riverWaves(n,seed), q=riverWaves(n,seed)
assert.equal(s.advance(flat,60).length,0)
assert.equal(s.advance(calm,60).length,0)
const input=structuredClone(bump)
const a=s.advance(bump,60)
assert.deepEqual(input,bump)
q.advance(flat,120)
for(let i=0;i<19;i++)q.advance(bump,3)
assert.deepEqual(q.advance(bump,3),a)
const energy=p=>{
 let up=0,down=0,sq=0
 for(const v of p){const x=(v&524287)%w/2,h=(((v>>>19)&255)-128)/1024
 if(x<13)up+=h*h
 if(x>19)down+=h*h
 sq+=h*h}
 return {up,down,sq}
}
assert(a.length>0)
const b=s.advance(flat,8), c=s.advance(flat,180)
assert(energy(b).down>energy(b).up)
assert(energy(b).sq>0&&energy(c).sq<energy(b).sq*.01)
q.advance({...bump,river:new Float32Array(count)},3)
assert.equal(q.advance(flat,1).length,0)
const view=new Uint8Array(w*w*2), copy=view.slice()
writeWaves(view,a,b,.4);writeWaves(copy,a,b,.4)
writeWaves(view,c,b,.7);writeWaves(view,a,b,.4);assert.deepEqual(copy,view)
console.log(JSON.stringify({calmCells:0,flatMovingCells:0,shoalCells:a.length,forced:energy(a),coasting:energy(b),afterSixSeconds:energy(c),batchExact:true,seekExact:true,dryReset:true,inputsUntouched:true}))
