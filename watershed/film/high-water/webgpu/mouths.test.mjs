import {mouthHistory,extendWater} from '../../../src/view/downstream.ts'
import * as T from 'three/webgpu'
import {reachFrame} from '../../../src/reach/frame.ts'
import {bounds,forecastTime,stride} from '../../../src/view/high-water/time.ts'
import {outfalls} from '../../../src/reach/outfalls.ts'
import {STEPS_PER_RUN_SECOND} from '../../../src/year.ts'
import {prepare,start,advance} from '../../../src/reach/season.ts'
import {resolve} from '../../../src/reach/calendar.ts'
import {action} from '../../../src/reach/plan.ts'
import {kernels} from '../../../checks/one-dam/generate.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
for(const basin of [false,true]){
 const name=basin?'basin':'alpine', seed=basin?7668520166:20280403
 const k=kernels(),m=resolve(seed,true),{run,sim}=prepare(m,k),frame=reachFrame()
 const outlets=outfalls(sim.reach),next=mouthHistory(outlets)
 function init(){
  const g=new T.PlaneGeometry(287,287,287,287)
  const draw=extendWater(g,outlets)
  return {draw,src:g.attributes.sourceCell.array}
 }
 const normal=init(),film=init()
 const [first,last]=bounds(basin), timeline=[]
 k.live.pack(frame.packed)
 assert(start(run,action(m,{site:basin?126078:115940,raised:[basin?0:2]})))
 for(let tick=first*30;tick<=last*30;tick+=stride(basin,tick)){
  const step=Math.round(forecastTime(basin,tick/30,seed)*STEPS_PER_RUN_SECOND)
  if(step!==run.played){advance(run,step-run.played);k.live.pack(frame.packed)}
  normal.draw(frame.river)
  const controls=next(frame.river)
  const strip=normal.src.slice(288*288*2)
  timeline.push({tick,controls,strip})
 }
 let diff=0
 for(const {tick,controls,strip} of timeline.reverse()){
  film.draw(frame.river,controls)
  assert.deepEqual(film.src.subarray(288*288*2),strip)
  if(process.argv[2] && tick===(basin?945:402)){
   const root=process.argv[2]+'/'+name
   const s=JSON.parse(readFileSync(root+'/scene.json'))
   const [,idx,size]=s.meshes.find(m=>m.kind==='water').attrs.sourceCell
   const buf=readFileSync(root+'/data.bin').subarray(idx,idx+size)
   const source=new Float32Array(Uint8Array.from(buf).buffer)
   for(let i=0;i<source.length;i++)if(source[i]!==film.src[i])diff++
  }
 }
 console.log(JSON.stringify({name,samples:timeline.length,exactReverse:true,outlets:outlets.length,changeVsPlayback:diff}))
}
