"""Run in the Watershed working directory using the bundled Blender Python."""
from pathlib import Path
from conform import root,identity,chunks,reusable,layers
import sys, subprocess as sp, os, time, shutil, json

here=Path(__file__).resolve().parent
assert (root/'WATER-VII').is_file(), 'Use a fresh Water VII directory'
key=identity()
identity_path=root/'recipe.txt'
if not identity_path.exists():identity_path.write_text(key)
assert key==identity_path.read_text(),'Choose a new directory for a changed film'
def gpu(log,*args):
    assert identity()==key and shutil.disk_usage(root).free>8*1024**3
    logfile=root/(log+'.log')
    while True:
        with logfile.open('a') as out:
            result=sp.run(['python3',str(here.parent/'lock.py'),*args],stdout=out,stderr=sp.STDOUT)
        if result.returncode==0:return
        if logfile.read_text().splitlines()[-1]!='Gameplay timings active':
            result.check_returncode()
        print(time.ctime(),'Deferring to gameplay benchmark',flush=True)
        time.sleep(30)
        assert shutil.disk_usage(root).free>8*1024**3

def run(shape):
    assert shape in ('wide','tall')
    os.environ['FILM_ASPECT']=shape
    for j in range(10):
        needed=[f for start,end,path,signature in chunks(shape) if not reusable(path,signature)
                for f in range(start,end) if j in layers[f] and not (root/f'exr-{shape}/{j}-{f}.exr').exists()]
        if not needed:continue
        print(time.ctime(),shape,j,len(needed),flush=True)
        fields=root/('fields-'+shape)
        if not all((fields/f'{j}-{f}.gz').exists() for f in needed):
            gpu('stream','node',str(here/'stream.mjs'),str(root),shape,'alpine' if j<5 else 'basin',str(j))
        assert all((fields/f'{j}-{f}.gz').exists() for f in needed)
        gpu('render','blender','--background','--factory-startup','-t','5','--python-exit-code','1',
            '--python',str(here/'render.py'),'--',str(root),str(j),*map(str,needed))
        records=[json.loads(s) for s in (root/'timings.jsonl').read_text().splitlines()]
        computed={r['f'] for r in records if r['shape']==shape and r['j']==j and r['samples']==(12 if j in (3,7) else 4)}
        assert set(needed)<=computed
        print(time.ctime(),shape,j,'rendered',flush=True)
    until=time.time()+600
    while not (root/f'master-{shape}/list.txt').exists():
        if time.time()>until:raise RuntimeError('Check grading process')
        time.sleep(4)
    assert all(reusable(p,sig) for _,_,p,sig in chunks(shape))
    print(time.ctime(),shape,'validated',flush=True)

for aspect in sys.argv[2:]:run(aspect)
