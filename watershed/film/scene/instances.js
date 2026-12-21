// The full survey parks cleared grass with a zero linear transform.
// Pack the matching colours in the same pass, without camera culling.
export function instanceData(mesh){
  const src=mesh.instanceMatrix.array, rgb=mesh.instanceColor.array
  const mats=new Float32Array(mesh.count*16), colors=new Float32Array(mesh.count*3)
  let count=0
  for(let j=0;j<mesh.count;j++){
    const m=j*16, c=j*3
    if(mesh.userData.blades && !src[m+4] && !src[m+5] && !src[m+6])continue
    mats.set(src.subarray(m,m+16),count*16)
    colors.set(rgb.subarray(c,c+3),count*3)
    count++
  }
  return {count,mats:mats.subarray(0,count*16),colors:colors.subarray(0,count*3)}
}
