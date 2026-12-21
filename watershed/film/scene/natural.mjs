// Independent CPU reconstruction at the package boundary. Do not rely on
// a shot name, edits counter, post-hoc label or a matching seed alone.
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createWorld} from '../../src/game.ts';
import {packCurrent} from '../../src/view/current.ts';
import {landscapeSeed} from '../../src/view/landscape.ts';
import {shots} from './shots.mjs';

export function reference(key){
  const {sim}=createWorld(256,key);
  const flow=new Uint8Array(sim.depth.length*2);
  packCurrent(sim,flow);
  return {heights:sim.terrain,depth:sim.depth,flow};
}
export function check(m,read) {
  const p=m.provenance;
  assert.equal(p?.kind,'natural-warmup/1');
  assert.equal(p.scope,'composition-only');
  assert.equal(p.simulation,'256-cpu');
  assert.deepEqual(p.actions,[]);
  assert.equal(m.forecast,null);
  assert.deepEqual(m.state,{title:'Landscape light study',time:0});
  assert.ok(Object.hasOwn(shots,m.shot));
  assert.equal(shots[m.shot].landscape,m.name);
  assert.ok(Number.isSafeInteger(m.requested));
  assert.equal(landscapeSeed(m.requested,m.name),m.key);
  assert.deepEqual(m.omitted,[]);
  for (const mesh of m.meshes) assert.ok(['terrain','ranges','tree','stone','water'].includes(mesh.kind));
  const fields=reference(m.key), hashes={};
  for (const [name,values] of Object.entries(fields)){
    const bytes=Buffer.from(values.buffer,values.byteOffset,values.byteLength);
    assert.ok(read(name).equals(bytes),'CPU mismatch in '+name);
    hashes[name]=createHash('sha256').update(bytes).digest('hex');
  }
  return {kind:p.kind,scope:p.scope,key:m.key,hashes};
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const folder=resolve(process.argv[2]);
  const m=JSON.parse(readFileSync(join(folder,'scene.json')));
  const blob=readFileSync(join(folder,'data.bin'));
  const receipt=check(m,key=>{
    const [start,len]=m[key];
    return blob.subarray(start,start+len);
  });
  const dest=join(folder,'natural.json');
  if (existsSync(dest)) assert.deepEqual(JSON.parse(readFileSync(dest)),receipt);
  else writeFileSync(dest,JSON.stringify(receipt,null,2));
  console.log('Verified fresh CPU world',m.key,receipt.hashes.depth);
}
