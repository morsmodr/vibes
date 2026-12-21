import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {forecastTime} from '../../../src/view/high-water/time.ts'
const {shots,edit,pose}=new Function(readFileSync('film/high-water/cut.js','utf8')+';return {shots,edit,pose}')()
let layers=[],counts=Array(10).fill(0),blend=[],rows=[]
for(let f=0;f<1080;f++){
 const {a,b,ai,bi,mix}=edit(f)
 const js=[...(mix<1?[ai]:[]),...(mix>0?[bi]:[])]
 if(js.length===2)blend.push(f)
 layers.push(js)
 for(const j of js){
  const t=j<5?a:b,seed=j<5?20280403:7668520166
  const step=Math.round(forecastTime(j>=5,t,seed)*48)
  if([809,810,834,855,900,945,1079,0,402].includes(f))rows.push({f,j,t,step})
  counts[j]++
  for(const tall of [false,true]){
   const p=pose(j,t,tall);assert(p.length===7&&p.every(Number.isFinite))
  }
 }
}
console.log(JSON.stringify({counts,blend,rows,layers}))
