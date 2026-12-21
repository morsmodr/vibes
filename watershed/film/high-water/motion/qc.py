"""Audit only the short review clips. Frame indices refer to the 36-second timeline."""
from pathlib import Path
import subprocess,sys,json
import numpy as np
root=Path(sys.argv[1])
starts={'cottage':312,'gate':798,'pass':516,'return':1035}
audit={}
for p in sorted(root.glob('*.mp4')):
    name=p.stem
    shot=name.split('-')[0]
    if '.part' in name or shot not in starts:continue
    w,h=(192,108) if name.endswith('wide') else (108,192)
    raw=subprocess.check_output(['ffmpeg','-v','error','-threads','2','-i',str(p),'-vf',f'scale={w}:{h}:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'])
    a=np.frombuffer(raw,dtype='u1').reshape(-1,h,w,3).astype('f4')
    assert len(a)=={'cottage':102,'gate':69,'pass':42,'return':60}[shot]
    gap=np.abs(np.diff(a,axis=0)).mean(axis=(1,2,3))
    luma=a.mean(axis=(1,2,3))
    row={'count':len(a),'minimum':float(gap.min()),'median':float(np.median(gap)),'maximum':float(gap.max()),
         'peakFrame':int((np.argmax(gap)+1+starts[shot])%1080),'peakBrightnessChange':float(abs(np.diff(luma)).max()),
         'duplicates':int(np.count_nonzero(gap==0)),'blackMax':float((a.max(axis=3)<8).mean(axis=(1,2)).max()),
         'whiteMax':float((a.min(axis=3)>247).mean(axis=(1,2)).max())}
    if shot=='return':row.update(seam=float(gap[44]),localMedian=float(np.median(gap[39:50])))
    assert row['duplicates']==0 and row['blackMax']<.35 and row['whiteMax']<.2
    if shot in ('pass','return'):
        assert row['maximum']<10 and row['peakBrightnessChange']<2, (name,row)
    if shot=='return':
        assert row['seam'] < 1.5*row['localMedian'], (name,row)
    print(name, {k:round(v,3) for k,v in row.items()})
    audit[name]=row
(root/'cadence.json').write_text(json.dumps(audit,indent=2))
