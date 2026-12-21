"""One EEVEE relight from a replay-checked, immutable Year N package."""
import os
import json
import tempfile
import sys
import fcntl
import shutil
from hashlib import sha256
from pathlib import Path
from still import APP, BLENDER, HERE, idle, run

FILES = ('scene.json data.bin live.png atmosphere.f16 sun.f16 leaf.png optics.exr '
         'ranges-base.exr ranges-normal.exr terrain-base.exr terrain-normal.exr water.f32 wave.exr').split()

def digest(file):
    return sha256(file.read_bytes()).hexdigest()

def verify(folder, proofs):
    key=digest(folder/'scene.json')
    receipt=json.loads((proofs/(key+'.json')).read_text())
    scene=json.loads((folder/'scene.json').read_text())
    if (receipt['kind']!='verified-reach/1' or key!=receipt['manifest'] or
        receipt['data']!=digest(folder/'data.bin') or
        any(receipt[k]!=scene[k] for k in ('plan','state','build'))):
        raise ValueError('Replay evidence missing or stale')
    return receipt

def main():
    src,proofs,out=map(lambda v:Path(v).resolve(),sys.argv[1:4])
    look=sys.argv[4]
    if src in out.parents or HERE.parents[1] in out.parents or out.exists():
        raise ValueError('Use a new directory outside the package and game')
    with (Path(tempfile.gettempdir())/'watershed-still.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        idle()
        receipt=verify(src,proofs)
        out.mkdir(parents=True)
        if shutil.disk_usage(out).free<2*1024**3:
            raise RuntimeError('Insufficient free space')
        inputs={}
        for name in FILES:
            inputs[name]=digest(src/name)
            (out/name).symlink_to(src/name)
        revision=__import__('subprocess').check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip()
        (out/'inputs.json').write_text(json.dumps(dict(replay=receipt,files=inputs,renderer=revision),indent=2))
        os.environ['WATERSHED_EEVEE_LOOK']=look
        run(BLENDER,'--background','-t','4','--factory-startup','--python-exit-code','3',
            '-P','blender.py','--',out,'eevee')
        run(next((APP/'Resources').glob('*/python/bin/python3.*')),'develop.py',out,'eevee')
        if any(digest(out/name)!=value for name,value in inputs.items()):
            raise RuntimeError('Source changed during comparison')

if __name__=='__main__':
    main()
