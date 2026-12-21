import * as contacts from './contacts/model.mjs';
import * as joints from './fracture/rock.mjs';
// Keep the historical adapters callable without changing their algorithms.
export * from '../basin/substrate.mjs';
import * as pilot from '../basin/substrate.mjs';
import * as game from '../../../src/terrain.ts';
import * as prior from './scenario.mjs';
import * as members from './tail/geology.mjs';
import {fields} from './rules.mjs';
function spec(){
  const v=typeof __BASIN_FORMATION__==='undefined'?globalThis.basinStudy:__BASIN_FORMATION__;
  const generator=[prior,members,joints,contacts].find(g=>g.version===v?.version);
  return generator?f=>generator.shape(f,v.recipe):null;
}
export function generateTerrain(n,key){
  return (spec()?game:pilot).generateTerrain(n,key);
}
export function carveRivers(h,n,key,count){
  const program=spec();
  if(!program)return pilot.carveRivers(h,n,key,count);
  const natural=h.slice(),net=game.carveRivers(h,n,key,count);
  h.set(program(fields(natural,h,n,key,net)));
  return net;
}
