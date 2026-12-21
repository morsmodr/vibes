// Coordinates are Y-up. Each rail is two endpoint poses and a curved midpoint offset.
// The first track starts in the previous reel. Frame 1080 is never duplicated.
const shots=[
  [-1.4,3.8,"The saddle","Let the sun find the river before we find the roof.","A slow descent through the gap. Keep the nearest ridge in shadow and the brightest channel clear of the title.","The river bend lands on the cottage side of the frame.",null,
   [14,91,205,-3,51,0,41],[6,74,174,-7,32,12,41],[-1.85,2,-1,0,2,0,0],[-5,13,-18,0,-11,19,16]],
  [3.8,8,"One metre","Give the audience one house to remember.","Hold the bank in three-quarter view. The whole cottage rises on stone as one foundation is spent. Stay long enough to see the steps.","Cut along the stream. Jump to late summer between views.",null,
   [-30,13,85,-15.3,4.96,61,38],[-25,11,83,-15.25,5.05,61,37],[0,0,0,0,0,0,0],[3,5,6,0,-1,0,14]],
  [8,10,"Upstream","Show the scale of the threat before it reaches the house.","Glide in low along the hollow as rainwater gathers beside the house.","Return to the same roof, at nearly the same size.",null,
   [-41,15.8,90,-21,4,61,42],[-36,13.7,85,-18.5,4.6,60,41],[0,-.4,0,0,0,0,0],[2,3,4,2,-.2,1,14]],
  [10,14.5,"The step","Recognise the door and watch the yard disappear.","A quiet lateral move. Warm windows come on as the water reaches the steps. A metre of stone becomes visible as the difference between the yard and the floor.","Widen while the cottage is still surrounded.",null,
   [-25,11,83,-15.25,5.05,61,37],[-22,10,81,-15,5.1,61,37],[0,0,-.4,0,0,0,0],[2,5,6,0,-1,0,14]],
  [14.5,18.4,"The floodplain","Let the scale of the flood sink in.","Rise above the same reach and roll into a forward drift as the river bends.","Dissolve along the river into a sunlit canyon. Both cameras travel while the stone changes colour.",null,
   [-8,44,139,-14,6,47,40],[3,85,187,-7,15,19,40],[0,1,0,0,0,0,0],[-6,8,-5,5,-1,0,15]],
  [17.6,22,"The narrows","Exchange the cold valley for sunlit sandstone.","Start high and ease over a buttress, letting a sliver of water open out between the walls.","Cut on a patch of irrigated green.",null,
   [-18,95,192,-14,18,22,40],[-26,80,169,-23,14,30,40],[0,1,1,0,0,0,0],[2,8,-6,-4,-1,0,16]],
  [22,25.5,"The yellow field","Remember the yellow rows just beyond the dam.","Slide past the rows in late summer. Keep the pool and both banks in the same composition.","Follow the edge of the pool down to the timber.",null,
   [-42,19.2,146,-60,-.84,116,41],[-49,17.6,143,-59,-.95,116.5,40],[.15,0,0,0,0,0,0],[-7,4,5,-.3,.54,0,18]],
  [25.5,30,"The opening","Watch the water press against the timber.","Ease in along the timber. Hold on the opening at 27 seconds, then follow the first pulse downstream.","Stay downstream of the gate as the rain arrives.",null,
   [-74,9.6,141,-58.9,-.94,113,35],[-69,10.3,141,-58.6,-.25,116,36],[0,0,0,0,0,0,0],[3,4,9,1.25,.68,-3,25]],
  [30,32.7,"The wake","Feel the force of the new current.","Follow the release away from the gate. Hold the same yellow field as the light returns.","Carry the glint into a wider view of the pass.",null,
   [-66,13.5,145,-60,1.4,113,39],[-60,19,152,-59,2.9,107,41],[.4,-.4,0,0,-.45,0,0],[2,4,2,1,-1,0,16]],
  [32.7,36,"After the rain","Leave the valley with the next question still open.","Glide towards the gap in the skyline as the warm light returns. Match the screen direction of the Alpine descent.","Cross the ridges before zero. The physical loop falls inside the next uninterrupted Alpine move.",null,
   [8,86,199,-9,41,-4,39],[2,76,181,-13,33,4,39],[0,1,0,0,1,0,0],[-5,13,-18,8,-11,19,16]]
];
function pose(i,t,tall,alt=0,trim=[0,0,0,0]){
  const [start,end,,,,,,a,b,c,v]=shots[i], u=Math.min(1,Math.max(0,(t-start)/(end-start)));
  const p=a.map((x,k)=>x+(b[k]-x)*u+4*u*(1-u)*c[k]+(tall?v[k]:0));
  // Both sides of the join coast at the same world velocity. Ease out
  // the retreat early, before the incoming canyon has any opacity.
  if(i===4 || i===5){
    const velocity=[-1.65,-2.35,-4.5,-1.65,-1.1,1.6,0];
    const alpine=i===4, join=alpine?17.74:18.26;
    const span=alpine?start-join:end-join;
    const dt=t-join, r=Math.max(0,Math.min(1,dt/span));
    const anchor=alpine?[5,83,185,11,15,21,40]:[-19,92,190,-14,16,23,40];
    for(let k=0;k<7;k++){
      const bend=(alpine?a[k]:b[k])-anchor[k]-span*velocity[k];
      const into=r*r*(3-2*r);
      const pan=tall&&k===3?(alpine?22*(1-into):25+12*into):0;
      p[k]=pan+anchor[k]+velocity[k]*dt+bend*into+(alpine?-.86*span*velocity[k]*r*r*(r-1):0)+(tall?v[k]:0);
    }
  }
  if(i===7){
    // Approach, settle on the flags, follow the downstream pulse.
    const pull=.46*ease((t-25.5)/1.60)+.54*ease((t-28.06)/1.94);
    for(let k=0;k<7;k++)p[k]=a[k]+(b[k]-a[k])*pull+(tall?v[k]:0);
  }
  p[0]+=trim[0]+alt*9;p[1]+=trim[1]+alt*6;p[2]+=alt*8;p[3]+=trim[2];p[6]+=trim[3]-alt*4;
  return p;
}
const ease=x=>(x=Math.min(1,Math.max(0,x)),x*x*(3-2*x));
function edit(f,width=1){
  const t=f/30, mix=ease((f-540)/(9*width)+.5)*(1-ease((f-1056)/(12*width)+.5));
  const a=t>=34?t-36:t, b=t;
  const ai=Math.max(0,shots.slice(0,5).findLastIndex(s=>s[0]<=a));
  const bi=Math.max(5,shots.findLastIndex(s=>s[0]<=b));
  // The closing chapter contains the lead-in to the next pass.
  // Its rail is already Alpine at the wrap, but the playhead is still in shot ten.
  return {a,b,ai,bi,mix,i:t>=32.7?9:mix>=.5?bi:ai,dominant:mix>=.5?bi:ai};
}
