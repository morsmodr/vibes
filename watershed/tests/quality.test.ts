import assert from "node:assert/strict";
import test from "node:test";
import { configure, nativeRatio, preset } from "../src/view/quality.ts";
import { frameBudget } from "../src/view/resolution.ts";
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

test("Live quality configuration switches cleanly between Performance and Cinematic on WebGPU", () => {
  const perf = configure(true, "performance");
  assert.equal(perf.mode, "performance");
  assert.equal(perf.shadows, 2048);
  assert.equal(perf.full, false);
  assert.equal(perf.adaptive, true);
  assert.equal(perf.waves, false);
  assert.equal(perf.photographic, true);
  assert.equal(perf.cull, true);

  const cin = configure(true, "cinematic");
  assert.equal(cin.mode, "cinematic");
  assert.equal(cin.shadows, 4096);
  assert.equal(cin.full, true);
  assert.equal(cin.adaptive, false);
  assert.equal(cin.waves, true);
  assert.equal(cin.photographic, true);
  assert.equal(cin.cull, true);

  // WebGL2 always stays in performance compatibility mode.
  const gl = configure(false, "cinematic");
  assert.equal(gl.mode, "performance");
  assert.equal(gl.full, false);
  assert.equal(gl.cull, false);
});

test("Adaptive resolution starts native on WebGPU and keeps adapted scale across minor resizes", () => {
  let ratio = 0;
  const stub = { setPixelRatio(r: number) { ratio = r; } } as unknown as Parameters<typeof frameBudget>[0];
  const g = globalThis as unknown as { innerWidth: number; innerHeight: number; devicePixelRatio: number };
  const prev = { w: g.innerWidth, h: g.innerHeight, d: g.devicePixelRatio };
  try {
    g.innerWidth = 1600; g.innerHeight = 900; g.devicePixelRatio = 1;
    const webgpu = frameBudget(stub, 1_440_000, false);
    webgpu.resize();
    assert.equal(webgpu.scale(), 1);
    assert.equal(ratio, 1);
    // Simulate sustained slow frames stepping down two levels (1 -> 0.86)
    webgpu.sample(1000);
    for (let i = 1; i <= 20; i++) webgpu.sample(1000 + i * 25);
    const adapted = webgpu.scale();
    assert(adapted < 1, "expected slow frames to step down");
    // Minor resize (e.g. mobile address bar) must preserve adapted scale
    g.innerHeight = 860;
    webgpu.resize();
    assert.equal(webgpu.scale(), adapted);
    // Gradual multi-step window drag shrinking >25% cumulatively reclaims full sharpness
    for (const [w, h] of [[1520, 820], [1440, 780], [1320, 740], [1200, 680]]) {
      g.innerWidth = w; g.innerHeight = h;
      webgpu.resize();
    }
    assert.equal(webgpu.scale(), 1);
    // Explicit reset() restores native scale after stepping down
    webgpu.sample(2000);
    for (let i = 1; i <= 20; i++) webgpu.sample(2000 + i * 25);
    assert(webgpu.scale() < 1);
    webgpu.reset();
    webgpu.resize();
    assert.equal(webgpu.scale(), 1);
    // WebGL2 conservative start still starts at 0.86 above 850k pixels
    g.innerWidth = 1280; g.innerHeight = 800;
    const webgl = frameBudget(stub, 1_024_000, true);
    webgl.resize();
    assert.equal(webgl.scale(), 0.86);
  } finally {
    g.innerWidth = prev.w; g.innerHeight = prev.h; g.devicePixelRatio = prev.d;
  }
});
