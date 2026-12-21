const $=s=>document.querySelector(s),q=new URLSearchParams(location.search),live=q.has("live");
const picture=$("#picture"), guide=$(".guide"), media=[], trims=shots.map(()=>[0,0,0,0]), boxes=[];
let wakes=!q.has("vi");
let detail=q.has("close");
$("#closeup").hidden=!live;
$("#closeup").setAttribute("aria-pressed",String(detail));
$("#closeup").onclick=()=>{
  if(!ready)return;
  detail=!detail;set("#closeup",detail);
  if(detail&&!(at>=765&&at<900))selectLoop("gate");
  paint();
};
const changeWater=()=>{
  if(!live||!ready)return;
  wakes=!wakes;$("#wakes").textContent=wakes?"Wakes on":"Wakes off";set("#wakes",wakes);paint()
};
$("#wakes").hidden=!live||q.has("original");
$("#wakes").onclick=changeWater;
$("#wakes").textContent=wakes?"Wakes on":"Wakes off";
$("#wakes").setAttribute("aria-pressed",String(wakes));
addEventListener("keydown",e=>{if(e.key.toLowerCase()==="w"&&!e.repeat&&!e.metaKey&&!e.ctrlKey)changeWater()});
const starts=[0,114,240,300,435,540,660,765,900,981,1080];
let tall=q.has("tall"), alt=false, at=Math.max(0,Math.min(1079,Math.round(Number(q.get("f"))||0))), run=false, ready=!live, width=1, offset=0, interval=[0,1080], origin=0, startFrame=0, previous=-1;
const format=f=>String(Math.floor(f/30)).padStart(2,'0')+'s '+String(f%30).padStart(2,'0')+'f';
const pad=n=>('0'+(n+1)).slice(-2);
const framePath=(i,second=alt,vertical=tall)=>'frames/'+(vertical?'tall':'wide')+'-'+pad(i)+(second?'-b':'')+'.jpg';
const set=(s,b)=>$(s).setAttribute('aria-pressed',String(b));
const timing=()=>performance.now();
for(const [i,s] of shots.entries()){
  const b=document.createElement('button');b.innerHTML='<span>'+pad(i)+'</span>';b.title=s[2];
  b.setAttribute("aria-label",s[2]);b.style.flexGrow=starts[i+1]-starts[i];
  b.onclick=()=>{stop();selectLoop('all');seek(starts[i]+(i===5?14:0))};
  $("#strip").appendChild(b);boxes.push(b);
}
function rebuild(){
  document.body.classList.toggle('tall',tall);
  $('#shape').textContent=tall?'Landscape':'Portrait';
  set('#alternate',alt);
  boxes.forEach((b,i)=>b.style.backgroundImage='url('+framePath(i,alt,false)+')');
  previous=-1;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(ready){if(live)media.forEach(m=>m.contentWindow.reel.fit());paint()}}));
}
function paint(){
  if(!ready)return;
  const {a,b,ai,bi,mix,i,dominant}=edit(at,width),s=shots[i],t=dominant<5?a:b;
  const lens=(j,time)=>{
    const p=pose(j,time,tall,+alt,trims[j]);
    // Optional inspection lens, deliberately outside the film camera paths.
    if(live&&detail&&j===7)return [...p.slice(0,3),-59,1.46,120.4,tall?35:18];
    return p;
  };
  const p=lens(dominant,t);
  const draw=(k,j,sec)=>{
    const el=media[k];
    if(!live){
      const src=framePath(j);
      if(el.getAttribute('src')!==src)el.src=src;
      return;
    }
    const shifted=sec+offset;
    el.contentWindow.reel.useWakes(wakes);
    el.contentWindow.reel.draw(Math.min(k?36:19,Math.max(k?17:-2,shifted)),lens(j,sec));
  };
  if(mix<1)draw(0,ai,a);
  if(mix>0)draw(1,bi,b);
  media[1].style.opacity=mix;
  if(i!==previous){
    previous=i;
    boxes.forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
    $("#chapter").textContent=(i<5?'Alpine':'Basin')+'   /   '+pad(i)+'   ·   '+(starts[i]/30).toFixed(1)+' – '+(starts[i+1]/30).toFixed(1)+' s';
    $("h2").textContent=s[2];$("#intent").textContent=s[3];$("#move").textContent=s[4];$("#join").textContent=s[5];
    const focus=studies.find(v=>v.name===(tall?(i<3?'porch-tall':i<5?'window-tall':'title-tall'):(i===0?'saddle':i<3?'chalet':i<5?'window':'title-wide')));
    const look=focus.views.at(-1);
    $("#tests").innerHTML=[[framePath(i,false),'Primary'],[framePath(i,true),'Alternate'],['frames/'+focus.name+'-Game.jpg','Matched game study · '+focus.t+' s'],['frames/'+focus.name+'-'+look+'.jpg','EEVEE · '+look+' · '+focus.t+' s']].map(([src,name])=>'<div><img src="'+src+'" alt="'+name+'"><br>'+name+'</div>').join('');
    $("#source").textContent="These comparisons show the earlier cut. The upper pair compares in-game angles. The lower pair uses a fixed view and time from the same valley. Open EEVEE studies for the full comparison.";
    knobs.forEach((knob,n)=>{if(n<4){knob.value=trims[i][n];knob.parentNode.querySelector('span').textContent=knob.value}});
  }
  $('#camera').textContent=p[6].toFixed(1)+'° vertical · eye '+p.slice(0,3).map(Math.round).join(' / ')+'  ·  aim '+p.slice(3,6).map(Math.round).join(' / ');
  $('output').textContent=format(at)+' · '+String(at).padStart(4,'0');
  $('#seek').value=at;$('#needle').style.left=100*at/1080+'%';
  $('#caption').textContent=(live?(q.has('original')?'Game lighting':wakes?'Water VII':'Water VI')+' · '+(media[0].contentWindow.reel.renderer.backend.isWebGPUBackend?'WebGPU':'WebGL')+' · 30 fps timeline':'Storyboard · held frames')+'   /   '+(tall?'9∶16':'16∶9')+(mix>0&&mix<1?'   /   Basin '+Math.round(mix*100)+'%':'')+(alt?'   /   Alternate angle':'');
}
const knobs=[];
[['Truck',-25,25,1,0],['Height',-12,30,.5,0],['Aim across',-25,25,.5,0],['Lens offset',-12,20,1,0],['Year timing (seconds)',-1.5,1.5,.1,0],['Dissolve length (×)',.25,1.2,.05,1]].forEach(([name,min,max,step,value],n)=>{
  const label=document.createElement('label');label.innerHTML=name+' <span></span><input type="range">';
  const knob=label.querySelector('input');Object.assign(knob,{min,max,step,value});
  knob.oninput=()=>{label.querySelector('span').textContent=knob.value;
    if(!ready||previous<0)return;
    if(n<4)trims[previous][n]=+knob.value;else if(n===4)offset=+knob.value;else width=+knob.value;
    paint()};
  knobs.push(knob);$('#params').appendChild(label);
});
$('#reset').onclick=()=>knobs.forEach((k,i)=>{k.value=i===5?1:0;k.oninput()});
$('#adjust').hidden=!live;
function seek(f){at=(Math.round(f)+1080)%1080;paint();startFrame=at;origin=timing()}
function stop(){run=false;overlay();$('#play').textContent='Play'}
let raf=0;
function play(){
  if(!ready)return;
  cancelAnimationFrame(raf);
  run=true;overlay();$('#play').textContent='Pause';seek(at);
  const loop=now=>{
    if(!run)return;
    const [lo,hi]=interval;
    let x=startFrame+Math.floor(Math.max(0,now-origin)*.03*Number($('#rate').value));
    if(startFrame<lo)x+=1080;
    const f=(lo+((x-lo)%(hi-lo)+(hi-lo))%(hi-lo))%1080;
    if(at!==f){at=f;paint()}
    raf=requestAnimationFrame(loop)
  };raf=requestAnimationFrame(loop)
}
function selectLoop(mode){
  $('#repeat').value=mode;const i=edit(at,width).i;
  interval=({all:[0,1080],shot:[starts[i],starts[i+1]],first:[486,594],last:[1008,1125],zero:[1050,1110],gate:[765,900],porch:[300,435],wake:[900,981],raise:[114,240],fields:[660,981]})[mode];
  if(mode!=='all'){seek(interval[0]);play()}else seek(at)
}
$('#repeat').onchange=e=>selectLoop(e.target.value);
$('#rate').onchange=()=>seek(at);
$('#seek').oninput=e=>{stop();selectLoop('all');seek(+e.target.value)};
$('#prev').onclick=()=>{stop();seek(at-1)};$('#next').onclick=()=>{stop();seek(at+1)};
$('#play').onclick=$('#screen').onclick=()=>run?stop():play();
$('#shape').onclick=()=>{tall=!tall;rebuild()};
$('#alternate').onclick=()=>{alt=!alt;rebuild()};
function overlay(){
 const w=tall?390:1440,h=tall?693:810;
 const rect=picture.getBoundingClientRect();
 Object.assign(guide.style,{width:w+'px',height:h+'px',transform:'scale('+rect.width/w+','+rect.height/h+')'});
 set('#type',!guide.hidden);
 if(guide.contentDocument?.documentElement)guide.contentDocument.documentElement.dataset.motion=run?'on':'off';
}
guide.hidden=!q.has('overlay');
guide.onload=overlay;
new ResizeObserver(overlay).observe(picture);
$('#type').onclick=()=>{guide.hidden=!guide.hidden;overlay()};
$('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('#screen').requestFullscreen();
if(!document.fullscreenEnabled)$('#full').hidden=true;
document.addEventListener('fullscreenchange',()=>requestAnimationFrame(()=>{if(live&&ready){media.forEach(m=>m.contentWindow.reel.fit());paint()}overlay()}));

document.addEventListener('keydown',e=>{
  if($("#room").open)return;
  if(e.code==='KeyO'&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();$('#type').click();return}
  if(/INPUT|SELECT|BUTTON/.test(e.target.tagName))return;
  const action={KeyO:'#type',ArrowRight:'#next',ArrowLeft:'#prev',Space:'#play'}[e.code];
  if(action){e.preventDefault();$(action).click()}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
for(let k=0;k<2;k++){
  const el=document.createElement(live?'iframe':'img');
  if(live){el.title=k?'Basin':'Alpine';el.src='/high-water-valley.html?still&seed='+(k?7668520166:20280403)+(q.has('original')?'':'&raking')+(q.has('cpu')?'&cpu':'')}
  picture.insertBefore(el,guide);media.push(el);
}
if(live){
  $('#mode').href='http://127.0.0.1:5290/film/high-water/?live';$('#mode').textContent="Previous preview";
  $('#wait').hidden=false;
  const watch=setInterval(()=>{
    $('#wait').textContent=media.map((m,k)=>(k?'Basin':'Alpine')+' · '+(m.contentDocument?.body?.dataset.status||'Preparing')).join('     /     ');
    if(media.some(m=>m.contentDocument?.body?.dataset.status?.startsWith('Error'))){
      clearInterval(watch);return
    }
    if(media.every(m=>m.contentWindow.reel)){
      clearInterval(watch);ready=true;$('#wait').hidden=true;rebuild();paint();
      const repeat=q.get('repeat');
      const auto=q.has('play')&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
      if(['first','last','gate','porch','wake','zero','raise','fields'].includes(repeat)) {
        selectLoop(repeat); if(!auto)stop();
      } else if(auto)play();
    }
  },150)
}else if(location.protocol!=='file:')$('#mode').href='?live';
Object.assign(window,{review:{seek,play,stop,pose,shots,edit,get ready(){return ready},get at(){return at},media}});
rebuild();paint()
