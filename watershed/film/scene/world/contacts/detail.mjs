import {BufferGeometry,BufferAttribute} from 'three/webgpu';
import {subdivide} from '../../../../src/view/subdivide.ts';

// The dense mesh subdivides each common edge once. The inputs include
// existing cliff relief and displacement from the shared material recipe.
function refine(src){
 const g=new BufferGeometry(),base=src.index.array,n=src.attributes.position.count;
 const indices=new Uint32Array(4*base.length),edges=new Map(),pairs=[];
 indices.set(base);
 const job=subdivide(indices,base.length,(a,b)=>{
  const id=Math.min(a,b)*n+Math.max(a,b);
  if(!edges.has(id)){
   edges.set(id,n+pairs.length/2);
   pairs.push(a,b);
  }
  return edges.get(id);
 });
 let v=job.next();
 while(!v.done)v=job.next();
 if(v.value!==indices.length)throw Error('Incomplete refinement');
 g.setIndex(new BufferAttribute(indices,1));
 for(const [name,attr] of Object.entries(src.attributes)){
  const w=attr.itemSize,data=new attr.array.constructor((n+pairs.length/2)*w);
  data.set(attr.array);
  let k=attr.array.length;
  for(let i=0;i<pairs.length;i+=2)for(let c=0;c<w;c++)
   data[k++]=.5*(data[pairs[i]*w+c]+data[pairs[i+1]*w+c]);
  g.setAttribute(name,new BufferAttribute(data,w,attr.normalized));
 }
 return g;
}
const ease=x=>Math.max(0,Math.min(1,x));
export function surface(src,bytes,resolution,allow=()=>1){
 const start=performance.now();
 const {generation,simulation,render}=resolution;
 if(generation!==1024||simulation!==256||!['dense','current'].includes(render)||
  bytes.length!==65536+4*1024**2)throw Error('Unsupported detail recipe');
 const fine=new Float32Array(bytes.buffer,bytes.byteOffset+65536,1024**2);
 const mask=bytes.slice(0,65536);
 for(let k=0;k<2;k++){
  const old=mask.slice();
  for(let i=256;i<65536-256;i++)if(old[i])
   for(const d of [-256,0,256])mask.fill(1,i+d-1,i+d+2);
 }
 const g=render==='dense'?refine(src):src.clone();
 const {position:p,uv,normal}=g.attributes,weight=new Float32Array(p.count);
 let changed=0,max=0,ss=0;
 for(let i=65536;i<p.count;i++){
  const x=Math.round(uv.getX(i)*1020),z=Math.round((1-uv.getY(i))*1020);
  const a=x>>2,b=z>>2,j=b*256+a,y=p.getY(i);
  if(a<6||a>249||b<6||b>249||y<15||mask[j]||mask[j+1]||mask[j+256]||mask[j+257])continue;
  const w=allow(p.getX(i),p.getZ(i))*ease((y-15)/7)*ease((.92-normal.getY(i))/.5);
  if(!w)continue;
  // Subtract the co-located coarse triangular interpolant of this same
  // erosion run. Keep its subcell residual, never its different drainage.
  const k=4*(b*1024+a),u=x/4-a,v=z/4-b;
  const plane=u+v<=1?fine[k]*(1-u-v)+fine[k+4]*u+fine[k+4096]*v:
   fine[k+4100]*(u+v-1)+fine[k+4096]*(1-u)+fine[k+4]*(1-v);
  const change=.42*w*Math.tanh((fine[z*1024+x]-plane)*1.7);
  if(!Number.isFinite(change))throw Error('Invalid offset');
  p.setY(i,y+change);
  weight[i]=w;
  ss+=change*change;
  if(Math.abs(change)>.001)changed++;
  max=Math.max(max,Math.abs(change));
 }
 const old=normal.array.slice();
 g.computeVertexNormals();
 for(let i=0;i<p.count;i++)for(let k=3*i;k<3*i+3;k++)
  normal.array[k]=old[k]+weight[i]*(normal.array[k]-old[k]);
 g.computeBoundingSphere();
 const bytesUsed=g.index.array.byteLength+Object.values(g.attributes).reduce((s,v)=>s+v.array.byteLength,0);
 if(!p.array.subarray(0,65536*3).every((v,i)=>v===src.attributes.position.array[i]))throw Error('Core moved');
 return {geometry:g,stats:{changed,max,rms:Math.sqrt(ss/p.count),vertices:p.count,triangles:g.index.count/3,
  ms:performance.now()-start,bytesUsed,anchors:65536}};
}
