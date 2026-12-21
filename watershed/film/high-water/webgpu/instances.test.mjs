import assert from 'node:assert/strict'
import {instanceData} from '../../scene/instances.js'
const src=new Float32Array(48)
for(let i=0;i<3;i++){src[i*16+5]=1;src[i*16+12]=i}
src[21]=0
const input={userData:{blades:true},instanceMatrix:{array:src},instanceColor:{array:Float32Array.of(1,0,0,0,1,0,0,0,1)},count:3}
const out=instanceData(input)
assert.equal(out.count,2)
assert.deepEqual(Array.from(out.colors),[1,0,0,0,0,1])
assert.equal(out.mats.length,32)
assert.equal(out.mats[28],2)
assert.equal(src[28],1)
assert.equal(instanceData({...input,userData:{}}).count,3)
