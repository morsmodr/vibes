"""Pinned control and candidate. Use Blender's Python. Run only after clay inspection."""
import json
from pathlib import Path
import subprocess
import sys
import hashlib

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(HERE))
from basin.compare import run, load
from verify import verify, require

def main(out):
    refs = out.parents[2]
    source = load(out/'source.json')
    pilot = load(HERE/'world'/'pilot.json')
    build = subprocess.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip()
    require(source['revision'] == build, 'Use the recorded generator checkout')
    materials = load(refs/'search.json')['best']['recipe']
    require(materials == {k:v for k,v in pilot['recipe'].items() if k!='formation'}, 'Material recipe drift')
    subprocess.run(['node','--no-warnings','--experimental-strip-types',HERE/'basin'/'sample.mjs',
                    out,refs/'search.json','--control'],cwd=HERE,check=True)
    control = out/'control'
    control.mkdir(exist_ok=True)
    for shot in ['ledge','rim','bend']:
        ref = pilot['targets'][shot]
        require(hashlib.sha256((refs/shot/'target.png').read_bytes()).hexdigest()==ref['sha256'],shot)
        p = control/('tuned-'+shot)
        if not (p/'cycles.png').exists():
            print('Control',shot,flush=True)
            args = ['--reuse'] if (p/'scene.json').exists() else ['--recipe',refs/'search.json']
            with (control/(shot+'.log')).open('a') as log:
                subprocess.run([sys.executable,HERE/'still.py',shot,p,*args],cwd=HERE,check=True,
                               stdout=log,stderr=subprocess.STDOUT)
        a=verify(p)
        require(a['build']==build and a['recipe']==materials, 'Control build or material mismatch')
        for key,value in ref['camera'].items():
            require(a[key]==value, 'Variable changed '+key)
    run(out,control,refs,out/'lit')

if __name__=='__main__':
    main(Path(sys.argv[1]).resolve())
