// Isolated, CPU-only overhead view. Only store local solver fields in RAM.
// No frame capture. The crossing and step sequence come from the live film.
import {prepare,start,advance} from '../../src/reach/season.ts'
import {resolve} from '../../src/reach/calendar.ts'
import {action,centre,point,index} from '../../src/reach/plan.ts'
import {reachFrame} from '../../src/reach/frame.ts'
import {forecastTime,stride} from '../../src/view/high-water/time.ts'
import {wakeField} from '../../src/view/high-water/wake.ts'
import {STEPS_PER_RUN_SECOND} from '../../src/year.ts'
export const seed=7668520166, first=786, last=900
export function* inspect(kernels){
 const match=resolve(seed,true), site=match.level.sites[0]
 const {run}=prepare(match,kernels),frame=reachFrame(), {river,current}=frame
 if(site.id!==126078||!start(run,action(match,{site:site.id,raised:[0]})))throw Error('Unexpected release plan')
 const c=centre(site), x=c.x-127.5,z=c.y-127.5
 const bodies=[-1,1].map(sign=>{
   const bank=point(site,sign<0?-1:site.length)
   return {x:x+sign*(site.length/2+.43),z,bottom:site.crest-2.224,top:Math.max(.35,run.bed[index(bank)]-site.crest+.28)+site.crest-.006,
       rx:.54,rz:1.4,kind:'post',yaw:0}
 })
 const wake=wakeField(288,seed,bodies,site)
 const side=47, span=27, originX=x-11.5,originZ=z-6
 let prev=first-30
 for(let tick=first;tick<=last;tick+=stride(true,tick)){
   const step=Math.round(forecastTime(true,tick/30,seed)*STEPS_PER_RUN_SECOND)
   advance(run,step-run.played)
   kernels.live.pack(frame.packed)
   const opening=Math.min(1,Math.max(0,(run.played-9599)/108))
   const packed=wake.advance(frame,tick-prev,false,opening)
   prev=tick
   const air=new Float32Array(side*span),depth=new Float32Array(side*span),speed=new Float32Array(side*span)
   for(let j=0;j<span;j++)for(let i=0;i<side;i++){
      const k=i+j*side
      let d=0,u=0,v=0
      for(const h of [0,1]){
        const a=Math.floor(originX+143.5+i/2)+288*(Math.floor(originZ+143.5+j/2)+h*(j&1))
        for(const off of [0,(i&1)]){
          d+=river[a+off]
          u+=current[2*(a+off)]-128;v+=current[2*(a+off)+1]-128
        }
      }
      depth[k]=d*.25;speed[k]=Math.hypot(u,v)/508
   }
   for(const code of packed){
     const p=code&524287,i=p%575-2*(originX+143.5),j=Math.floor(p/575)-2*(originZ+143.5)
     if(i>=0&&i<side&&j>=0&&j<span)air[i+j*side]=(code>>>27)/31
   }
   yield {side,span,tick,step,opening,...wake.stats,air,depth,speed}
 }
}
