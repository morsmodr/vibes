"""Check paired delivery states, render settings, poster sources and exact edit timing."""
import json, sys, hashlib, statistics, subprocess as sp, shutil
from conform import root,chunks,reusable,layers,digest,identity
from pathlib import Path

rows=[json.loads(s) for s in (root/'timings.jsonl').read_text().splitlines()]
measurements={}
for r in rows:
    k=(r['shape'],r['j'],r['f'])
    assert r['samples']==(12 if r['j'] in (3,7) else 4)
    assert r['faces']>0 and r['bytes']>0
    measurements[k]=r
pairs=[]
for shape in ['wide','tall']:
    states=[]
    for _,_,p,key in chunks(shape):
        assert reusable(p,key)
        states+=json.loads(p.with_suffix('.states.json').read_text())
    assert len(states)==1100
    for r in states:
        assert r['j'] in layers[r['f']]
        m=measurements[shape,r['j'],r['f']]
        assert m['step']==r['state']['step'] and m['gate']==r['state']['gate']
    pairs.append(states)
assert pairs[0]==pairs[1] and len(measurements)==2200
events={r['f']:r for r in pairs[0]}
assert events[159]['lifts'][2]==0 and events[168]['lifts'][2]==1
assert events[809]['state']['gate']==0 and events[810]['state']['step']==9600 and events[856]['state']['gate']==1
assert abs(events[0]['clock']-events[1079]['clock']-.85/30)<1e-7

result=dict(recipe=identity(),secondsInBlender=sum(s['seconds'] for s in rows),layers=len(measurements),
    uniqueFrames=len(events),matchingStates=len(pairs[0]),review={},files={})
for shape in ('wide','tall'):
    for samples in (4,12):
        rr=[s['seconds'] for s in rows if (s['shape'],s['samples'])==(shape,samples)]
        result[shape+str(samples)]=dict(frames=len(rr),median=statistics.median(rr))
for file in sorted((root/'site'/'media').glob('watershed*')):
    result['files'][file.name]=dict(bytes=file.stat().st_size,sha256=digest(file))
    if file.suffix=='.mp4':
        audit=json.loads((root/'qc'/(file.stem+'.json')).read_text())
        assert len(audit['frames'])==1080 and float(audit['stream']['duration'])==36
        seam=audit['frames'][0]
        result['review'][file.name]=dict(flags=audit['flags'],wrap=seam['delta'],adjacent=seam['local'])
    else:
        dims=sp.check_output(['ffprobe','-v','error','-show_entries','stream=width,height','-of','csv=p=0',str(file)],text=True).strip()
        assert dims==('720,1280' if '-tall' in file.name else '2560,1440')
assert len(result['files'])==8 and len(result['review'])==4
print(json.dumps(result,indent=2))
(root/'verified.json').write_text(json.dumps(result,indent=2))
