import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reference,check} from './natural.mjs';
import {landscapeSeed} from '../../src/view/landscape.ts';
for(const [name,requested,shot] of [['alpine',42,'crest'],['basin',777,'cliffs']]){
  test('independent warm-up and rejection of unverified '+name+' data',()=>{
    const key=landscapeSeed(requested,name);
    const fields=reference(key);
    const m={shot,name,key,requested,provenance:{kind:'natural-warmup/1',scope:'composition-only',actions:[],simulation:'256-cpu'},state:{time:0,title:'Landscape light study'},meshes:[{kind:'water'}],omitted:[],forecast:null};
    const read=k=>Buffer.from(fields[k].buffer);
    assert.equal(check(m,read).key,key);
    assert.throws(()=>check({...m,provenance:undefined},read));
    assert.throws(()=>check({...m,meshes:[{kind:'house'}]},read));
    assert.throws(()=>check({...m,provenance:{...m.provenance,actions:[{}]}},read));
    fields.depth[256]+=1;
    assert.throws(()=>check(m,read),/CPU mismatch in depth/);
  });
}
