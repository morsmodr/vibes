// Local read-only instrumentation of the game's successive erosion stages.
import {register} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {landscapeSeed} from '../../../../src/view/landscape.ts';
const url=new URL('../../../../src/terrain.ts',import.meta.url);
export async function load(id,ctx,next){
  if(id!==url.href)return next(id,ctx);
  const before=readFileSync(url,'utf8');
  const after=before.replace('erode(h, n, seed);','globalThis.trace.raw=h.slice();erode(h,n,seed);')
    .replace('// Repeated runoff','globalThis.trace.drops=h.slice(); // Repeated runoff');
  if(!after.includes('trace.drops'))throw Error('Erosion implementation drift');
  return {format:'module-typescript',shortCircuit:true,source:after};
}
export function ripple(h,mask){
  // Cross-valley transects through bare lowland. Remove linear trend,
  // measure profile roughness and correlation at lags 2..16.
  const diffs=new Float64Array(17),sums=diffs.slice();
  let power=0,count=0;
  for(let i=256*105;i<256*240;i++){
    if(i%256<4||i%256>236||!mask[i])continue;
    const d=2*h[i]-h[i-2]-h[i+2];
    count++;power+=d*d;
    for(let j=2;j<=16;j++)if(mask[i+j]){
      const e=2*h[i+j]-h[i+j-2]-h[i+j+2];
      diffs[j]+=2*d*e;sums[j]+=d*d+e*e;
    }
  }
  const ac=Array.from(diffs,(v,i)=>v/(sums[i]||1)),peak=Math.max(...ac.slice(5));
  return {count,rms:Math.sqrt(power/Math.max(1,count)),lag:ac.indexOf(peak),peak,ac};
}
if(process.argv[1]===new URL(import.meta.url).pathname&&process.argv[2]){
  register(import.meta.url);
  const {generateTerrain,carveRivers}=await import(url);
  const records=[];
  for(const seed of [684395129,3598589127,31217829,583720632,2849695172,4121689204,3882143006,1259]){
    globalThis.trace={};
    const key=landscapeSeed(seed,'basin'),h=generateTerrain(256,key);
    const incision=h.slice();
    carveRivers(h,256,key);
    const mask=Uint8Array.from(h,(y,i)=>+(y<9&&y===incision[i]&&[2,-2,1,-1].every(j=>h[i+j]===incision[i+j]&&h[i+j]<9)));
    const row={seed};
    for(const [k,a] of Object.entries({...globalThis.trace,incision,final:h}))row[k]=ripple(a,mask);
    records.push(row);
    console.log(seed,...[row.raw,row.drops,row.incision,row.final].map(x=>[x.rms.toFixed(3),x.lag,x.peak.toFixed(2)].join('/')));
  }
  writeFileSync(process.argv[2],JSON.stringify(records,null,2));
}
