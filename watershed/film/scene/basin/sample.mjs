// Independently reconstruct the film's B-spline readout from actual worker
// samples at the fixed shutter times. Check these against each renderer export.
import {register} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {landscapeSeed} from '../../../src/view/landscape.ts';
import {start} from '../../../src/view/film-live/timing.ts';
import {shots} from '../shots.mjs';

const [dir,materials]=process.argv.slice(2);
const {version,final,sample}=JSON.parse(readFileSync(join(dir,'selection.json')));
register('./loader.mjs',import.meta.url,{data:sample});
const recipe=JSON.parse(readFileSync(materials)).best.recipe;
const control=process.argv.includes("--control");
globalThis.basinStudy=control?null:{version,recipe:final.recipe,sample};
recipe.formation=globalThis.basinStudy;
if(!control)writeFileSync(join(dir,'combined.json'),JSON.stringify({best:{recipe}},null,2));
const buckets=[];
let heights;
globalThis.self={
  postMessage(m){
    if(m.type==='land')heights=m.terrain;
    else buckets.push({depth:m.sample.depth,current:m.sample.current});
  },
  close(){}
};
await import('../../../src/view/film-live/spring.worker.ts');
self.onmessage({data:landscapeSeed(sample?.seed??777,'basin')});
const hash=a=>createHash('sha256').update(a).digest('hex');
const checks={};
for(const shot of ['ledge','rim','bend']){
  const f=(shots[shot].t-start(true))*10+1e-7;
  const j=Math.floor(f),a=f-j,b=1-a;
  const w=b*b*b/6,z=a*a*a/6,x=(4-6*a*a+3*a*a*a)/6,y=1-w-x-z;
  function mix(key){
    const [p,q,r,s]=buckets.slice(j-1,j+3).map(frame=>frame[key]);
    const out=new p.constructor(p.length);
    for(let i=0;i<out.length;i++){
      const v=w*p[i]+x*q[i]+y*r[i]+z*s[i];
      out[i]=key==='depth'?v:Math.round(v);
    }
    return hash(out);
  }
  checks[shot]={depth:mix('depth'),flow:mix('current'),heights:hash(heights)};
}
writeFileSync(join(dir,control?'control-worker.json':'worker.json'),JSON.stringify(checks,null,2));
console.log(checks);
