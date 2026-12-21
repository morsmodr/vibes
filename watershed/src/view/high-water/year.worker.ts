// Cache only the intervals we see. All skipped time still runs on the game's clock.
import { riverWaves } from "../river-waves.ts";
import { width } from "../../reach/domain.ts";
import { prepare, advance, start } from "../../reach/season.ts";
import { resolve } from "../../reach/calendar.ts";
import { action } from "../../reach/plan.ts";
import { outfalls } from "../../reach/outfalls.ts";
import { loadKernels } from "../../reach/kernel.ts";
import { packReach, reachFrame } from "../../reach/frame.ts";
import { withTerrainSnapshot } from "../../terrain.ts";
import { STEPS_PER_RUN_SECOND } from "../../year.ts";
import { forecastTime, bounds, casts, stride } from "./time.ts";

self.onmessage = async ({data: seed}:MessageEvent<number>) => {
  try {
    const m = resolve(seed,true), basin = seed === 7668520166;
    if (m.level.seed !== seed || (!basin && !casts[seed])) throw Error("Unscouted valley");
    const kernels = await loadKernels();
    let original:Float32Array | undefined;
    const {run,sim,mesh} = withTerrainSnapshot(h=>original=h,()=>prepare(m,kernels));
    const site = m.level.sites[basin ? 0 : 1];
    const plan = action(m,{site:site.id,raised:basin?[0]:casts[seed].raised});
    const frame = reachFrame();
    const snapshot = () => {
      frame.depth.set(sim.depth);
      if (kernels?.live.pack) kernels.live.pack(frame.packed);
      else packReach(sim.reach.sim,frame.depth.buffer);
      return {game:run.game,buffer:frame.depth.buffer,step:run.played};
    };
    self.postMessage({type:"land",original,mesh,outer:sim.reach.sim.terrain.slice(),terrain:run.bed,
      outlets:outfalls(sim.reach),site,plan,phases:run.phases,initial:snapshot()});
    const still = reachFrame(frame.depth.buffer.slice(0));
    if(!start(run,plan)) throw Error("Invalid film plan");
    const [first,last]=bounds(basin);
    let previous=-1, prior=first*30-30;
    let waves=riverWaves(width,seed);
    for(let tick=first*30; tick<=last*30; tick+=stride(basin,tick)){
      const t=tick/30;
      const step=Math.round(forecastTime(basin,t,seed)*STEPS_PER_RUN_SECOND);
      if(step<previous) throw Error("Clock reversed");
      if(step!==previous){
        advance(run,step-run.played);
        self.postMessage({type:"sample",...snapshot()});
        previous=step;
      }
      // The editorial jump to a different season must not carry a stale wake.
      if(!basin && tick===240){ waves=riverWaves(width,seed); prior=tick-30; }
      const ripple=waves.advance(!basin && tick<240?still:frame,tick-prior);
      prior=tick;
      self.postMessage({type:"tick",tick,ripple},{transfer:[ripple.buffer]});
    }
    self.postMessage({type:"ready"});
  } catch(error){ self.postMessage({type:"failed",error:String(error)}); }
  self.close();
};
