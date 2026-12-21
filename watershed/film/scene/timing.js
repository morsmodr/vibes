// These draws are discarded. An animation-frame interval includes the browser's
// scheduler. A queue fence measures CPU submission through GPU completion.
export async function measure({renderer,scene,camera}){
  const queue=renderer.backend.device.queue;
  const tick=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())));
  const draw=()=>renderer.render(scene,camera);
  const warmup=12, samples=36;
  for(let i=0;i<warmup;i++) { await tick(); draw(); }
  await queue.onSubmittedWorkDone();
  const cadence=[], completion=[];
  let previous=await tick();
  for(let i=0;i<samples;i++){
    draw();
    const end=await tick();
    cadence.push(end-previous);
    previous=end;
  }
  await queue.onSubmittedWorkDone();
  for(let i=0;i<samples;i++){
    const begin=performance.now();
    draw();
    await queue.onSubmittedWorkDone();
    completion.push(performance.now()-begin);
  }
  function stats(values){
    const sorted=[...values].sort((a,b)=>a-b);
    const mean=values.reduce((a,b)=>a+b)/values.length;
    return {mean,median:(sorted[17]+sorted[18])/2,p95:sorted[Math.ceil(.95*samples)-1],milliseconds:values};
  }
  const adapter=await navigator.gpu.requestAdapter();
  return {warmup,samples,renderer:renderer.backend.constructor.name,adapter:adapter.info?.description,
    vendor:adapter.info?.vendor,architecture:adapter.info?.architecture,msaa:renderer.samples,
    cadence:stats(cadence),completion:stats(completion)};
}
