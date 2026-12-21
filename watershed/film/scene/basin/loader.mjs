// Redirect only the creation of the initial world in this process.
export async function resolve(specifier,context,next){
  if(specifier==='./terrain.ts' && context.parentURL===new URL('../../../src/game.ts',import.meta.url).href)
    return {url:new URL('../world/adapter.mjs',import.meta.url).href,shortCircuit:true};
  return next(specifier,context);
}
import {readFileSync} from 'node:fs';
import {sampleAction} from '../world/action.mjs';
let trial;
export function initialize(value){trial=value;}
export async function load(url,context,next){
  if(trial&&url===new URL('../../../src/view/film-live/spring.worker.ts',import.meta.url).href){
    return {format:'module-typescript',source:sampleAction(readFileSync(new URL(url),'utf8'),trial),shortCircuit:true};
  }
  return next(url,context);
}
