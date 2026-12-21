import {inspect} from '../../../film/high-water/gate-flow.js'
import {kernels} from '../../../checks/one-dam/generate.mjs'
import assert from 'node:assert/strict'
const report=[]
let peak=0,firstJet,previous=-1
for(const {tick,step,opening,jets,posts,air,depth,side} of inspect(kernels())){
  assert(step>=previous);previous=step
  assert(!jets||opening>0)
  if(jets)firstJet??=tick
  let integral=0,dry=0,dist=0,front=0;
  for(let k=0;k<air.length;k++){
    if(air[k]&&depth[k]<.08)dry++
    if(Math.abs(k%side-23)>10||k<side*13)continue
    integral+=air[k];dist+=air[k]*(Math.floor(k/side)-12)*.5
    if(air[k]>.10)front=Math.max(front,(Math.floor(k/side)-12)*.5)
  }
  assert.equal(dry,0)
  peak=Math.max(peak,integral)
  if([786,804,810,814,818,824,834,843,855,864,882,900].includes(tick))
    report.push({tick,step,opening:+opening.toFixed(2),jets,posts,area:+(integral*.25).toFixed(2),centroid:+(dist/(integral||1)).toFixed(2),front})
}
console.log(JSON.stringify({firstJet,peakM2:peak*.25,report}))
assert(firstJet>=810&&firstJet<=845&&peak>1)
