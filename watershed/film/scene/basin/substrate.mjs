// This adapter only replaces game.ts imports inside the isolated study.
export * from '../../../src/terrain.ts';
import {generateTerrain as original,carveRivers as carve} from '../../../src/terrain.ts';
import {generate} from './model.mjs';
import {version,sculpt,fields} from '../world/rules.mjs';
const study=()=>typeof __BASIN_FORMATION__==='undefined'?globalThis.basinStudy:__BASIN_FORMATION__;

export function generateTerrain(n,seed){
  const h=original(n,seed), spec=study();
  return spec&&spec.version!==version?generate(h,n,seed,spec):h;
}

export function carveRivers(h,n,key,count){
  const spec=study();
  if(spec?.version!==version)return carve(h,n,key,count);
  const natural=h.slice(), drainage=carve(h,n,key,count);
  h.set(sculpt(fields(natural,h,n,key,drainage),spec.recipe));
  return drainage;
}
