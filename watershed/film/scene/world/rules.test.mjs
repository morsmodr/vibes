import test from 'node:test';
import assert from 'node:assert/strict';
import {bed,hash,context,assess} from './benchmark.mjs';
import {fields,sculpt,rules,version} from './rules.mjs';
import {carveRivers,generateTerrain} from '../basin/substrate.mjs';
import {readFileSync} from 'node:fs';
const pilot=JSON.parse(readFileSync(new URL('./pilot.json',import.meta.url)));
const b=bed(1259),f=fields(b.natural,b.h,256,b.key,b.net);
const saved=hash(b.h);
test('historical staircase reproduces on both beds',()=>{
  assert.equal(saved,pilot.terrain[1259].control);
  assert.equal(hash(bed(1259,pilot.recipe.formation).h),pilot.terrain[1259].winner);
});
for(const name of Object.keys(rules)){
  test(name+' is local, deterministic and bounded',()=>{
    const config=[[name,1]],a=sculpt(f,config);
    assert.equal(hash(a),hash(sculpt(f,config)));
    assert.notEqual(hash(a),saved);
    assert.equal(hash(sculpt(f,[[name,0]])),saved);
    for(let i=0;i<a.length;i++){
      if(!f.weight[i])assert.equal(a[i],b.h[i]);
      assert.ok(Number.isFinite(a[i]));
    }
    assert.equal(hash(b.h),saved);
    if(name==='sediment'||name==='talus')assert.ok(Math.abs(a.reduce((s,x,i)=>s+x-b.h[i],0))<.005);
  });
}
test('invalid recipes fail closed',()=>{
  for(const x of [null,[[null,0]],[['constructor',1]],[['joint',Infinity]],[['mesa',-1]],Array(13).fill(['joint',1])])
    assert.throws(()=>sculpt(f,x));
});
test('ordered programs affect the simulated bed with matching initial water',()=>{
  const recipe=[['erosion',.4],['caprock',1],['talus',.5]];
  const h=sculpt(f,recipe);
  assert.notEqual(hash(h),hash(sculpt(f,recipe.toReversed())));
  for(const spec of [null,{version,recipe}]){
    globalThis.basinStudy=spec;
    try{
      const y=generateTerrain(256,b.key),net=carveRivers(y,256,b.key);
      assert.equal(hash(y),spec?hash(h):saved);
      assert.deepEqual(net.springs,b.net.springs);
      assert.equal(hash(net.water),hash(b.net.water));
    }finally{delete globalThis.basinStudy;}
  }
});
test('unmodified landscape has zero screening gain',()=>{
  const score=assess([context(777)],[]);
  assert.equal(score.score,0);
  assert.equal(score.failures,0);
});
