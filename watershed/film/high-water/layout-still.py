"""One disposable studio import. Retain verified plates and recipe, never overwrite."""
import sys, json, shutil, tempfile, subprocess, hashlib, struct
from pathlib import Path
from budget import guard, digest, checkpoint, reusable
out = Path(sys.argv[1]).resolve()
shape = sys.argv[2]
assert shape in ('wide','tall')
guard(shutil.disk_usage(out.parent).free, 1400*1024**2)
out.mkdir()
with tempfile.TemporaryDirectory(dir=out) as td:
    work = Path(td)/'import'
    subprocess.run(['sh','film/high-water/still.sh',str(work),'7668520166','7','26.6',shape],check=True)
    proof = work/'replay'/(digest(work/'scene.json')+'.json')
    row = json.loads(proof.read_text())
    assert row['data']==digest(work/'data.bin') and row['kind']=='verified-reach/1'
    assert row['plan']['site']==126078 and row['state']['step']==9552
    timing = json.loads((work/'eevee.json').read_text())
    assert timing['look']=='raking' and timing['samples']==32
    kept = []
    for p in [proof]+[work/k for k in ('scene.json','eevee.json','live.png','eevee.png','id.png')]:
        if p.suffix=='.png':
            with p.open('rb') as f:
                assert struct.unpack('>II', f.read(24)[16:]) == ((720,1280) if shape=='tall' else (1280,720))
        kept.append(Path(shutil.copyfile(p,out/p.name)))
        assert digest(kept[-1])==digest(p)
    ident = [digest(Path('film/high-water/cut.js')),row['manifest'],row['build']]
    checkpoint(out/'verified.json',ident,kept)
    assert reusable(out/'verified.json',ident)
