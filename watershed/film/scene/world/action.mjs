// Only the isolated worker for a preselected brief sample. Share its legal
// fill with the spring test. Do not silently change to another landscape.
export function sampleAction(source,trial){
  if(!Number.isSafeInteger(trial.seed)||trial.seed<0||trial.seed>=2**32)throw Error('Bad sample seed');
  const marker='if (basin) apply({ type: "plant", x: 158, y: 230 });';
  if(!source.includes(marker))throw Error('Film worker action changed');
  const a=trial.action;
  if(a.type!=='fill'||a.y!==205||!Number.isInteger(a.x)||a.x<91||a.x>163||a.radius!==4||a.amount!==.7)
    throw Error('Unrecognized trial edit');
  return source.replace(marker,'if (basin) apply('+JSON.stringify({type:'fill',x:a.x,y:205,radius:4,amount:.7})+');');
}
