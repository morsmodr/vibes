import { wakeField, wakeVersion } from "./wake.ts";
import { contacts } from "./contact.ts";
import { mouthHistory } from "../downstream.ts";
import {active,look,captureShape,syncFoot,readGlass,syncGlass} from "./preview.ts";
import * as T from "three/webgpu";
import { ivec2, textureLoad } from "three/tsl";
import { createStage } from "../stage.ts";
import { createLand, floatTexture } from "../filmLand.ts";
import { createMarkers } from "../markers.ts";
import { writeWaves } from "../river-waves.ts";
import { createWater, currentTexture } from "../water.ts";
import { buildDam } from "../dam.ts";
import { clearing, clock, storm } from "../atmosphere.ts";
import { fallingRain } from "../rain.ts";
import { key, basin } from "../place.ts";
import { bounds, forecastTime, stride } from "./time.ts";
import { width } from "../../reach/domain.ts";
import { reachFrame } from "../../reach/frame.ts";
import { section, type State } from "../../reach/season.ts";
import { index, point, type Site, type Start } from "../../reach/plan.ts";
import type { Survey } from "../../reach/survey.ts";
import type { Outlet } from "../../reach/outfalls.ts";
import { rainAt, WEATHER, type Phase } from "../../weather.ts";

type Sample={game:State,buffer:ArrayBuffer,step:number};
type Land={type:"land",terrain:Float32Array,outer:Float32Array,original:Float32Array,
  site:Site,plan:Start,phases:Phase[],mesh:Survey,outlets:Outlet[],initial:Sample};
type Message=Land | ({type:"sample"} & Sample) | {type:"tick",tick:number,ripple:Uint32Array} | {type:"ready"} | {type:"failed",error:string};
const status=(s:string)=>document.body.dataset.status=s;
const ripples=new Map<number,Uint32Array>();
const samples=new Map<number,Sample>();
const [first,last]=bounds(basin);
const worker=new Worker(new URL("./year.worker.ts",import.meta.url),{type:"module"});
let latest:Sample;
function pending<T>(){
  let resolve!: (value:T)=>void;
  const promise=new Promise<T>(ok=>resolve=ok);
  return {resolve,promise};
}
const ready=pending<void>();
const survey=pending<Land>();
function failed(e:unknown){status("Error · "+String(e)); console.error(e)}
worker.onerror=e=>failed(e.message);
worker.onmessage=({data}:MessageEvent<Message>)=>{
  if(data.type==="land")survey.resolve(data);
  if(data.type==="sample")latest=data;
  if(data.type==="failed")failed(data.error);
  if(data.type==="tick"){
    ripples.set(data.tick,data.ripple);
    samples.set(data.tick,latest);
    status("Solving year · "+Math.round((data.tick/30-first)/(last-first)*100)+"%");
  }
  if(data.type==="ready")ready.resolve();
};
status("Surveying catchment");
worker.postMessage(key);
async function open(){
  const canvas=document.querySelector("canvas")!;
  const gpu=!location.search.includes("cpu") && !!await navigator.gpu?.requestAdapter().catch(()=>null);
  const {renderer,camera,scene,controls,setRain}=await createStage(canvas,gpu);
  controls.dispose();
  delete scene.userData.frameValley;
  const sun=scene.children.find((o):o is T.DirectionalLight=>o instanceof T.DirectionalLight)!;
  const fill=scene.children.find((o):o is T.HemisphereLight=>o instanceof T.HemisphereLight)!;
  fill.color.setRGB(.65,.79,1); fill.intensity=.94;
  sun.color.setRGB(1,.78,.49);
  renderer.toneMapping=T.NeutralToneMapping;
  camera.near=.25;
  function fit(){
    renderer.setPixelRatio(Math.min(devicePixelRatio,Math.sqrt(1500000/(innerWidth*innerHeight))));
    renderer.setSize(innerWidth,innerHeight,false);
    camera.aspect=innerWidth/innerHeight;
  }
  addEventListener("resize",fit); fit();
  const {terrain,original,mesh,outer,outlets,initial,site,plan,phases}=await survey.promise;
  const heights=terrain.slice(), river=reachFrame(initial.buffer.slice(0)), depth=river.depth;
  const tex=floatTexture(256,depth), flow=currentTexture(width);
  const grid=(src:Float32Array)=>new T.DataTexture(src,width,width,T.RedFormat,T.FloatType);
  const bed=grid(river.bed),waterTex=grid(river.river);
  const land=createLand(scene,256,1,heights,mesh,outer,original,outlets,active ? waterTex : undefined);
  land.prepareGround();
  const side=2*width-1, pixels=new Uint8Array(side*side*2);
  const detail=new T.DataTexture(pixels,side,side,T.RGFormat);
  detail.magFilter=detail.minFilter=T.LinearFilter;
  const bubbles=new Uint8Array(pixels.length);
  const churn=new T.DataTexture(bubbles,side,side,T.RGFormat);
  churn.magFilter=churn.minFilter=T.LinearFilter;
  let wakes=active && !new URLSearchParams(location.search).has("vi");
  const water=createWater(width,1,bed,(x,y)=>textureLoad(waterTex,ivec2(x,y)).r,flow.map,0,outlets,active?detail:undefined,active?churn:undefined);
  scene.add(water);
  const markers=createMarkers(scene,camera,256,1,(x,y)=>heights[y*256+x],(x,y)=>textureLoad(tex,ivec2(x,y)).r);
  markers.update(initial.game,0);
  const dam=buildDam(scene,site,heights,depth,flow.data);
  // Keep physical lights, gate, flags and foundations. Exclude every map symbol.
  scene.traverse(o=>{
    if(o instanceof T.Sprite || o instanceof T.Mesh && o.renderOrder===2 && o.material.map)o.layers.set(2);
  });
  let plinth:T.Mesh|undefined;
  scene.traverse(o=>{if(o instanceof T.Mesh&&o.userData.footIndex===plan.raised[0])plinth=o});
  if(active && plinth)captureShape(plinth);
  const house=plinth?.parent?.parent?.children.find((v):v is T.Mesh=>v instanceof T.Mesh && !!v.userData.panes);
  if(active && house)readGlass(house);
  const rain=fallingRain(scene,camera,renderer);
  while(scene.userData.firstWater){
    scene.userData.firstWater();
    await new Promise(requestAnimationFrame);
  }
  scene.userData.clearSites?.();
  await ready.promise;
  const mouths=new Map<number,Uint32Array>(), next=mouthHistory(outlets);
  for(const [tick,shot] of samples){
    const at=!basin&&tick<240?initial:shot;
    mouths.set(tick,next(reachFrame(at.buffer).river));
  }
  if(active){
    const {prepare}=await import("../../../film/scene/trial.js");
    prepare({scene,depth})({section:0,bounce:.42,snow:.76,carve:0,rock:1.18,fill:.22,chroma:.04});
    fill.intensity*=look.fill;
    const sky=new T.DirectionalLight();
    sky.position.set(.64,.43,.78);
    sky.name="Valley return";
    scene.add(sky);
    scene.userData.returnLight=sky;
  }
  const packets=new Map<number,Uint32Array>();
  const bodies=active?contacts(scene):[];
  const report:{tick:number,trees:number,houses:number,posts:number,jets:number,particles:number}[]=[];
  if(active){
    status("Following the current");
    let wake=wakeField(width,key,bodies,site), prior=first*30-30;
    let slice=performance.now();
    for(const [tick,sample] of samples){
      const planning=!basin&&tick<240, s=planning?initial:sample;
      if(!basin&&tick===240){wake=wakeField(width,key,bodies,site);prior=tick-30}
      packets.set(tick,wake.advance(reachFrame(s.buffer),tick-prior,planning,Math.min(1,Math.max(0,(s.step-9599)/108))));
      report.push({tick,...wake.stats});prior=tick;
      if(performance.now()-slice>24){await new Promise(ok=>setTimeout(ok,0));slice=performance.now()}
    }
  }
  function useWakes(on:boolean){wakes=active&&on}
  let shut=false;
  const mix=(a:Float32Array|Uint8Array,b:typeof a,to:typeof a,u:number)=>{
    if(!u||a.buffer===b.buffer){to.set(a);return}
    for(let i=0;i<a.length;i++)to[i]=a[i]+(b[i]-a[i])*u;
  };
  function draw(t:number,pose:number[],present=true){
    const tick=Math.max(first*30,Math.min(last*30,t*30));
    const span=stride(basin,Math.floor(tick+1e-7)), lo=span*Math.floor(tick/span+1e-7);
    const a=samples.get(lo)!, b=samples.get(lo+span)??a;
    const planning=!basin && t<8;
    const sa=planning?initial:a, sb=planning?initial:b;
    const u=planning||sa.step<9600&&sb.step>=9600?0:Math.max(0,(tick-lo)/span);
    const A=reachFrame(sa.buffer),B=reachFrame(sb.buffer);
    const step=Math.round(sa.step+(sb.step-sa.step)*u);
    mix(A.depth,B.depth,depth,u);mix(A.current,B.current,flow.data,u);
    mix(A.bed,B.bed,river.bed,u);mix(A.river,B.river,river.river,u);
    tex.needsUpdate=waterTex.needsUpdate=bed.needsUpdate=flow.map.needsUpdate=true;
    if(active){
      const left=ripples.get(lo)!;
      const k=planning&&lo+span<240?Math.max(0,(tick-lo)/span):u;
      writeWaves(pixels,left,ripples.get(lo+span)??left,k);
      const a0=packets.get(lo)!, b0=packets.get(lo+span)??a0;
      if(wakes){
        writeWaves(bubbles,a0,b0,k);
        // Merge signed sub-grid pressure at affected sites only. The original
        // wave cap, physical level and shoreline mask remain authoritative.
        const merge=(packet:Uint32Array)=>{
          for(const code of packet){
            const p=code&524287,i=p*2;
            const x=p%side,z=Math.floor(p/side),j=(x>>1)+width*(z>>1),d=river.river;
            // Between stored solver samples a bank can dry out. Reject
            // support from any dry neighbour, including during seeking.
            if(d[j]<.08||((x&1)&&d[j+1]<.08)||((z&1)&&d[j+width]<.08)||((x&z&1)&&d[j+width+1]<.08))bubbles[i+1]=0;
            else pixels[i]=Math.min(246,Math.max(10,pixels[i]+bubbles[i]-128));
            bubbles[i]=128;
          }
        };
        merge(a0);
        if(k>0)merge(b0);
      }else bubbles.fill(0);
      churn.needsUpdate=detail.needsUpdate=true;
    }
    water.updateOutlets?.(river.river,mouths.get(lo)!);
    const closed=!planning&&step<9600;
    if(shut!==closed){
      for(let i=0;i<site.length;i++){
        const p=index(point(site,i));
        heights[p]=closed?site.crest:terrain[p];
      }
      land.patch(section(site)); shut=closed;
    }
    camera.position.set(pose[0],pose[1],pose[2]);
    camera.lookAt(pose[3],pose[4],pose[5]); camera.fov=pose[6];
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    // Sample a centred shutter for weather changes, independent of seek order.
    let cover=0;
    for(let i=-15;i<=15;i++){
      const r=rainAt(phases,forecastTime(basin,planning?0:Math.max(basin?17:8,t+i/24),key))/WEATHER.storm.rain;
      cover+=Math.sqrt(r)*(16-Math.abs(i))/256;
    }
    clock.value=12+.85*(t-first);
    storm.value=cover;setRain(cover*cover,100);
    clearing.value=basin?Math.exp(-(((t-32.6)/1.8)**2))*.72:0;
    sun.intensity=3.95*(1-.58*cover+.16*clearing.value);
    renderer.toneMappingExposure=1.08+.24*cover;
    if(active){
      sun.intensity*=look.key;
      sun.color.setRGB(1,.78*(1-.043*(1-cover)),.49*(1-.091*(1-cover)));
      const sky=scene.userData.returnLight;
      sky.intensity=look.returnLight*(1.18-.44*cover);
      sky.color.setRGB(1-.28*cover,.82-.01*cover,.6+.4*cover);
    }
    rain(0,false);
    // Reset the animation from the same planning pose on every seek.
    if(planning)markers.update(initial.game,100,undefined,plan.raised.slice(0,-1));
    markers.update(sa.game,planning?Math.max(0,t-5.3)/(.70*3.6):100,undefined,plan.raised);
    if(active&&plinth)syncFoot(plinth);
    if(active&&house)syncGlass(house);
    dam.update(!planning,false,step,100,wakes);
    if(present)renderer.render(scene,camera);
    return {key,t,step,time:sa.game.time,homes:sa.game.homes.filter(h=>!h.loss).length,site:site.id,
      field:sa.game.farms[1].health,storm:cover,gate:Math.min(1,Math.max(0,(step-9599)/108))};
  }
  status("Warming water and light");
  draw(first,[0,88,190,0,24,0,42]);
  status("Ready");
  return {bubbles,report,useWakes,get wakeModel(){return wakes?wakeVersion:null},pixels,draw,scene,renderer,river,plan,site,phases,camera,canvas,heights,depth,flow,sun,first,moisture:land.moisture,fit};
}
open().then(v=>Object.assign(window,{reel:v})).catch(failed);
