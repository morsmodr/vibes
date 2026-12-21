// Every comparison keeps the camera, simulation and weather fixed.
const room=$('#room'), list=$('#plate'), layer=$('#layer');
for(const [n,d] of studies.entries()){
  list.add(new Option(d.title+' · '+d.t+'s · '+(d.vertical?'Portrait':'Landscape'),n));
}
function showPlate(){
  const d=studies[list.selectedIndex];
  $('#proof').src='frames/'+d.name+'-'+layer.value+'.jpg';
  $('#proof').alt=d.title+' at '+d.t+' seconds in '+layer.value;
  $('#stock').textContent=(layer.value==='Game'?'WebGPU':'EEVEE · 32 samples')+'   /   '+d.seed+'   /   '+d.fov+'° vertical';
  $('#studyNote').textContent=({
    'saddle':'Look for both river branches below the snow line. The brighter fill softens the contrast in the pass.',
    'chalet':'The steps and log pile sit below the balcony. Read their contact with the bank before the rain comes.',
    'porch-tall':'The pine draws close to the steps in portrait. Keep this sliver of visible stone.',
    'window-tall':'Same simulation step as the wide study. All five pane states were matched by house and independently checked against the replay.',
    'window':'The warning light comes from the same home as in the dry study. Look for the reflection just below the front steps.',
    'gate':'The high angle leaves too much bare soil below the dam. Compare the lower crossing study.',
    'crossing':'This was the first lower angle. The live rail now puts the dam higher to clear the page title.',
    'title-wide':'The revised gate sits above the heading. Leave the lower bank free for the page copy.',
    'title-tall':'Both flags fit the narrow phone crop. The house and crops stay together above the gate.',
    'crossing-tall':'This early crop loses a flag on narrow phones. The live rail backs up and widens the lens.'
  })[d.name];
}
function selectPlate(){
  const d=studies[list.selectedIndex], old=layer.value;
  layer.replaceChildren();
  d.views.forEach(v=>layer.add(new Option(v==='Game'?v:'EEVEE · '+v,v)));
  layer.value=d.views.includes(old)?old:d.views.at(-1);
  showPlate();
}
$('#study').onclick=()=>{
  stop();
  const i=edit(at,width).i;
  const name=tall?(i<3?'porch-tall':i<5?'window-tall':'title-tall'):(i===0?'saddle':i<3?'chalet':i<5?'window':'title-wide');
  layer.replaceChildren();list.selectedIndex=studies.findIndex(v=>v.name===name);
  selectPlate();room.showModal();
};
list.onchange=selectPlate;layer.onchange=showPlate;
$('#flip').onclick=()=>{layer.selectedIndex=(layer.selectedIndex+1)%layer.options.length;showPlate()};
$('#done').onclick=()=>room.close();
