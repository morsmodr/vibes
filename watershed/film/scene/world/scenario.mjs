import {sculpt} from './rules.mjs';
export const version='basin-brief/1';
export function compile(brief,profile){
  const {schema,landscape,geology,landform,valley,river,erosion,homes}=brief;
  if(schema!=='watershed.brief/1'||landscape!=='basin'||geology!=='layered_sandstone'||
    landform!=='grand_canyon'||valley.openness!=='medium'||!['moderate','high'].includes(valley.depth)||
    river.routing!=='preserve'||river.spring_count!==3||erosion!=='mature'||homes!==5)
    throw Error('Unsupported direction');
  const {cap,stretch,limit}=profile;
  if(![cap,stretch,limit].every(Number.isFinite)||cap<0||cap>1||stretch<0||stretch>.12||limit<.4||limit>2)
    throw Error('Invalid profile');
  return {version,recipe:{brief,profile}};
}
// One dry-wall transform. Preserve original incisions and floodplain elevations.
// Local tip retreat uses a snapshot to avoid scan-order erosion.
export function shape(f,{brief,profile}){
  compile(brief,profile);
  const {cap,stretch,limit}=profile;
  const h=sculpt(f,[['caprock',cap]]);
  const change=brief.valley.depth==='high'?stretch:-.265;
  for(let i=0;i<h.length;i++)if(f.weight[i]){
    const lift=change*Math.max(0,h[i]-12)*f.weight[i];
    h[i]=Math.min(59.5,h[i]+lift);
  }
  const y=h.slice();
  for(let i=0;i<h.length;i++)if(f.weight[i]){
    const adjacent=Math.max(h[i-1],h[i+1],h[i-f.n],h[i+f.n]);
    y[i]-=Math.max(0,h[i]-adjacent-limit)*f.weight[i];
  }
  return y;
}
