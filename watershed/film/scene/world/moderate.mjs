// Use exactly the same control and actions for the other end of the dial.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const dir=resolve(process.argv[2]),p=join(dir,'alternate-check');
const read=n=>JSON.parse(readFileSync(join(dir,n+'.json')));
const lock=read('selection'),plan=read('plan');
mkdirSync(p,{recursive:true});
for(const s of plan.review){
  for(const [from,to] of [['control','control'],['moderate','winner']])
    copyFileSync(join(dir,s+'-'+from+'.f32'),join(p,s+'-'+to+'.f32'));
}
writeFileSync(join(p,'selection.json'),JSON.stringify({version:lock.version,dev:plan.review,hold:[],final:{recipe:lock.alternate.recipe}}));
execFileSync(process.execPath,['--experimental-strip-types','--no-warnings',
  fileURLToPath(new URL('../basin/solver.mjs',import.meta.url)),p,'--resume'],{stdio:'inherit'});
const base=read('solver'),alt=read('alternate-check/solver');
assert.equal(base.length,alt.length);
for(const [j,r] of base.entries()){
  assert.deepEqual(alt[j].actions,r.actions);
  assert.equal(r.seed,alt[j].seed);
  if(r.name==='control'){
    assert.deepEqual(r.samples,alt[j].samples);
    assert.deepEqual(r.homes,alt[j].homes);
  }
}
