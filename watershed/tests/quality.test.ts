import assert from "node:assert/strict";
import test from "node:test";
import { nativeRatio, preset } from "../src/view/quality.ts";
import { interval, mergeWake, surface } from "../src/view/flowDetail.ts";
import { STEPS_PER_SECOND } from "../src/game.ts";
import { RULE_STEPS } from "../src/tuning.ts";
import { resolve } from "../src/reach/calendar.ts";

test("The scene chooses complete or allocated geometry before any draw", () => {
  const full = preset("cinematic",true);
  assert.equal(full.shadows,4096);
  assert(full.waves && !full.allocation && !full.adaptive);
  const fast = preset("performance",true);
  assert(fast.allocation && fast.adaptive && fast.photographic && !fast.waves);
  assert.deepEqual(preset("cinematic",false),preset("performance",false));
  assert.equal(preset("cinematic",false).mode,"performance");
  assert.equal(nativeRatio(390,844,3,full.limit,8192),3);
  assert.equal(nativeRatio(3840,2160,2,full.limit,8192),1);
  assert.equal(nativeRatio(16384,128,2,full.limit,8192),.5);
});

test("Bank support is checked again when the displayed water retreats", () => {
  const pixels = new Uint8Array(98).fill(128);
  const wakes = new Uint8Array(98).fill(136);
  const depth = new Float32Array(16).fill(1);
  const i=3+3*7;
  depth[10]=0;
  mergeWake(pixels,wakes,new Uint32Array([i]),depth,4);
  assert.equal(pixels[2*i],128);
  assert.equal(wakes[2*i+1],0);
  depth[10]=1;
  wakes[2*i]=136;
  mergeWake(pixels,wakes,new Uint32Array([i,i]),depth,4);
  assert.equal(pixels[2*i],136);
});

test("Dropping render packets cannot change the worker surface or its inputs", () => {
  assert.equal(interval%RULE_STEPS,0);
  assert.equal(STEPS_PER_SECOND/interval,30);
  const site=resolve(7668520166,true).level.sites.find(s=>s.id===126078)!;
  const n=32, current=new Uint8Array(2*n*n).fill(128);
  for(let i=0;i<n*n;i++)current[2*i]=194;
  const f={current,bed:new Float32Array(n*n),river:new Float32Array(n*n).fill(.74)};
  f.bed[17*n+16]=.42;
  const original=structuredClone(f);
  const body={kind:"tree" as const,x:1,z:1,bottom:-.2,top:1.8,rx:.32,rz:.32,yaw:0};
  const a=surface(n,42,[body],site), b=surface(n,42,[body],site);
  const history=Array.from({length:30},(_,i)=>a(f,(i+1)*interval));
  for(let i=0;i<history.length;i++){
    const now=b(f,(i+1)*interval);
    if(i%5===4)assert.deepEqual(now,history[i]);
  }
  assert(history.at(-1)!.waves.length>0);
  assert(history.at(-1)!.wake.length>0);
  assert.deepEqual(f,original);
});
