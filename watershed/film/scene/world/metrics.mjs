export function describe(h,n=256){
  const lips=new Uint8Array(n*n);
  let playable=0,quiet=0,spikes=0,cliffs=0,shelf=0,plateau=0,longest=0,coherent=0;
  for(let i=3*n;i<h.length-3*n;i++){
    if(i%n<3||i%n>=n-3)continue;
    const y=h[i],slope=Math.hypot(h[i-1]-h[i+1],h[i-n]-h[i+n])*.5;
    if(y<10){playable++;if(slope<.32) quiet++;}
    if(y<14)continue;
    if(Math.min(y-h[i-1],y-h[i+1],y-h[i-n],y-h[i+n])>1.2)spikes++;
    if(slope>2.6)cliffs++;
    if(slope<.32)plateau++;
    // Local cross section: a shallow shoulder above a steep drop, away
    // from the floodplain. Independent of the recipe's elevation bands.
    if(slope<1.1)for(const d of [1,-1,n,-n]){
      if(y-h[i+3*d]>5 && Math.abs(h[i-2*d]-y)<1.6){
        lips[i]=1;shelf++;break;
      }
    }
  }
  for(let i=0;i<h.length;i++){
    if(!lips[i])continue;
    const q=[i];lips[i]=0;
    for(let j=0;j<q.length;j++)for(const d of [1,-1,n,-n,n+1,n-1,-n+1,-n-1]){
      const k=q[j]+d;
      if(lips[k] && Math.abs(h[k]-h[q[j]])<1.5){q.push(k);lips[k]=0;}
    }
    if(q.length>=8)coherent+=q.length;
    longest=Math.max(longest,q.length);
  }
  return {playable,quiet,spikes,cliffs,shelf,plateau,coherent,longest};
}
