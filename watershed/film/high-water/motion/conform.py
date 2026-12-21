"""Develop and verify only completed layers of the approved cut. No site changes."""
import hashlib, json, os, subprocess as sp, sys, shutil, time, struct, gzip
from pathlib import Path
from finish_tests import frame,root
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from budget import checkpoint,reusable,digest
here=Path(__file__).resolve().parent
ranges=[[(0,114),(1051,1080)],[(114,240)],[(240,300)],[(300,435)],[(435,545)],[(536,660)],[(660,765)],[(765,900)],[(900,981)],[(981,1062)]]
layers=[[j for j,rr in enumerate(ranges) for a,b in rr if a<=f<b] for f in range(1080)]
assert all(layers) and sum(map(len,layers))==1100
def identity():
    files=[here/f for f in ['../../../src/view/high-water/contact.ts','../../../src/view/high-water/wake.ts','../../../src/view/dam.ts','../../../src/view/downstream.ts','conform.py','produce.py','../chart.js','../../../src/view/river-waves.ts','../../../src/view/high-water/time.ts','../../../src/view/high-water/year.worker.ts','../../../src/view/high-water/valley.ts','../../../src/view/water.ts','stream.mjs','fields.js','render.py','finish_tests.py','../cut.js','../../scene/blender.py','../../scene/evening.py']]
    receipts=sorted((root/'receipts').glob('*.json'))
    assert len(receipts)==10
    return hashlib.sha256(('high-water-iii-wakes-1'+''.join(map(digest,files+receipts))).encode()).hexdigest()

def proof(name,shape):
    with gzip.open(root/('fields-'+shape)/(name+'.gz')) as inp:
        d=json.loads(inp.read(struct.unpack('<I',inp.read(4))[0]))
    j,f=d['j'],d['f']
    assert name==f'{j}-{f}' and j in layers[f]
    expected=min(1,max(0,(f-540)/9+.5 if f<900 else .5-(f-1056)/12))
    assert abs(d['mix']-expected*expected*(3-2*expected))<1e-8
    assert d['state']['site']==(115940 if j<5 else 126078)
    return {k:d[k] for k in ('j','f','t','mix','state','clock','panes','lifts','power','crops')}

def build(shape,start,end,job,identity):
    path=job.with_suffix('.mp4')
    part=job.with_suffix('.part.mp4')
    records=job.with_suffix('.states.json')
    w,h=(2560,1440) if shape=='wide' else (1080,1920)
    names=[f'{j}-{f}' for f in range(start,end) for j in layers[f]]
    raw=[root/('exr-'+shape)/(n+'.exr') for n in names]
    if not reusable(job,identity):
        if not all(p.exists() for p in raw):return False
        assert shutil.disk_usage(root).free>4*1024**3
        samples=[proof(n,shape) for n in names]
        if shape=='tall':assert samples==json.loads((root/'master-wide'/records.name).read_text())
        cmd=['ffmpeg','-nostdin','-v','error','-y','-f','rawvideo','-s',f'{w}x{h}','-pix_fmt','rgb24','-r','30','-i','-','-an',
             '-vf','scale=out_color_matrix=bt709,format=yuv444p','-c:v','libx264','-preset','veryfast','-threads','3',
             '-bf','0','-crf','9','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',str(part)]
        enc=sp.Popen(cmd,stdin=sp.PIPE)
        try:
            for f in range(start,end):
                img=frame(shape,f)
                assert img.shape==(h,w,3) and img.std()>4
                enc.stdin.write(img)
        finally:
            enc.stdin.close()
            enc.wait()
        assert enc.returncode==0
        probe=json.loads(sp.check_output(['ffprobe','-v','error','-show_entries','stream=width,height:frame=pts_time','-of','json',str(part)]))
        assert probe['streams']==[{'width':w,'height':h}] and len(probe['frames'])==end-start
        assert all(abs(float(r['pts_time'])-i/30)<.000001 for i,r in enumerate(probe['frames']))
        sp.run(['ffmpeg','-v','error','-xerror','-threads','2','-i',str(part),'-f','null','-'],check=True)
        os.replace(part,path)
        records.write_text(json.dumps(samples))
        checkpoint(job,identity,[path,records])
        assert reusable(job,identity)
        print('Approved chunk',shape,start,end-1,path.stat().st_size,flush=True)
    # Only this run's disposable layer files. Retain the sill patch for gate resumes.
    for p in raw:
        p.unlink(missing_ok=True)
        if p.stem!='7-810':(root/('fields-'+shape)/(p.stem+'.gz')).unlink(missing_ok=True)
    return True

def chunks(shape):
    folder=root/('master-'+shape)
    folder.mkdir(exist_ok=True)
    edit=identity()
    for start in range(0,1080,15):
        yield start,start+15,folder/f'{start:04d}.json',[edit,shape,start,15]

if __name__=='__main__':
    shape=sys.argv[2]
    todo=list(chunks(shape))
    while todo:
        for args in todo.copy():
            if build(shape,*args):todo.remove(args)
        if '--watch' not in sys.argv:break
        if todo:time.sleep(3)
    if not todo:
        folder=root/('master-'+shape)
        (folder/'list.txt').write_text(''.join(f'file {i:04d}.mp4'+chr(10) for i in range(0,1080,15)))
