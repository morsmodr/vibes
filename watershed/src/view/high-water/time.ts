export const bounds = (basin:boolean) => basin ? [17,36] : [-2,19];
// Cut forward from the quiet planning view to the onset of autumn rain.
// The second reel holds the 108-step withdrawal for a full 1.5 seconds.
const alpine = [[-2,0],[7.9,0],[8,244],[10,274],[13.6,285],[14.5,288],[19,299]];
const basinYear = [[17,156],[22,177],[25.5,195],[27,200],[28.5,202.25],[30,208],[32.7,218],[36,228]];
export function forecastTime(basin:boolean,t:number,seed=42){
  const cues=basin?basinYear:seed===42?alpine:alpine.map(([x],i)=>[x,casts[seed].wet[i-2]??0]);
  for(let i=1;i<cues.length;i++){
    const [a,x]=cues[i-1],[b,y]=cues[i];
    if(t<=b)return x+(y-x)*Math.max(0,(t-a)/(b-a));
  }
  return cues.at(-1)![1];
}
export const casts:Record<number,{raised:number[],wet:number[]}> = {
  42:{raised:[0,1],wet:[244,274,285,288,299]},
  20280403:{raised:[2],wet:[165,171,184,187,198]},
  20280422:{raised:[0,2],wet:[152,163,177,180,195]},
  20270102:{raised:[0,3],wet:[104,112,125,128,142]},
};

// Match the game solver more closely where the sill disappears. Elsewhere
// keep every third display tick and interpolate the optical fields.
export function stride(basin:boolean,frame:number){
  return basin && frame>=804 && frame<858 ? 1 : 3;
}
