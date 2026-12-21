"""Separate motion costs from assumptions about packaging and full-quality export."""
from pathlib import Path
import statistics as stats
import json,sys
root=Path(sys.argv[1])
rows=[json.loads(line) for line in (root/'timings.jsonl').read_text().splitlines()]
def summary(items):
    return {shape:round(stats.median([r['seconds'] for r in items if r['shape']==shape]),3) for shape in ['wide','tall']}
result={'preview':{},'deliveryProbes':{}}
for shot in (3,7,4,5,9,0):
    frames=[r for r in rows if r['j']==shot]
    if len(set(r['shape'] for r in frames))<2:continue
    result['preview'][shot]=dict(n=len(frames),median=summary(frames))
groups={'cottage':3,'gate':7,'skyline':0}
# Frame counts per aspect. The cottage and its dry entrance use 237 frames.
# Group the farms and wake with the timber shot, the remaining shots with the pass.
weights={'cottage':237,'gate':339,'skyline':554}
sums={}
for n in [4,12]:
    path=root/('resolution-'+str(n))/'timings.jsonl'
    samples=list(map(json.loads,path.read_text().splitlines()))
    assert len(samples)==18
    perScene={k:summary([r for r in samples if r['j']==j]) for k,j in groups.items()}
    sums[n]={k:sum(v.values()) for k,v in perScene.items()}
    result['deliveryProbes'][n]=dict(scenes=perScene,testFrames=len(samples),
      estimatedCombinedExrGiB=round(2260*stats.mean(s['bytes'] for s in samples)/2**30,2))
assert sum(weights.values())==1130
result['assumptions']={'layers':2260,'framesPerAspectByProxy':weights,
  'transferAndDevelopmentSecondsPerLayer':[.30,.70],'setupEncodingAndChecksMinutes':[30,50],
  'source':'Three consecutive frames per shot and aspect at 2560x1440 and 1080x1920. Motion test water maps and atmospheric veil.'}
result['forecasts']={}
for name,high in [('four',{}),('selective',{'gate':165,'cottage':126}),('twelve',weights)]:
    total=sum((count-high.get(k,0))*sums[4][k]+high.get(k,0)*sums[12][k] for k,count in weights.items())
    result['forecasts'][name]=dict(renderMinutes=round(total/60,1),
       estimatedTotalMinutes=[round((total+2260*k)/60+extra) for k,extra in [(.30,30),(.70,50)]])
print(json.dumps(result,indent=2))
