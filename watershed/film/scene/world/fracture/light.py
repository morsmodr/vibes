"""Render both beds of the preselected visual tail with their own worker states."""
import json
import hashlib
import time
from pathlib import Path
import subprocess
import sys

HERE=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(HERE))
from verify import require,verify
from contract import read_array,validate

def read(p):
    return json.loads(p.read_text())

def run(root,k,seed,revision):
    output=root/'lit'/k/str(seed)
    designs=read(root/'tail'/k/'designs.json')
    lock={'a':designs['control'],'b':designs['winner']}
    pair=read(root/'tail'/k/'pairs'/f'{seed}.json')['rows']
    require(all(row['replay'] and row['seed']==seed for row in pair),'Replay failed')
    require(pair[0]['actions']==pair[1]['actions'],'Mismatched actions')
    sample={'seed':seed,'action':pair[0]['actions'][0]['action']}
    build=subprocess.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip()
    result={'build':build,'sample':sample}
    require(build==revision,'Check out the measured engine revision')
    fixed=None
    for side,key in [('a','a'),('b','b')]:
        p=output/side
        p.mkdir(parents=True,exist_ok=True)
        scene=p/'rim'
        spec={'version':lock[key]['version'],'final':{'recipe':lock[key]['recipe']},'sample':sample}
        if not (p/'worker.json').exists():
            (p/'selection.json').write_text(json.dumps(spec,indent=2))
            subprocess.run(['node','--no-warnings','--experimental-strip-types',HERE/'basin'/'sample.mjs',
                            p,root.parents[2]/'search.json'],check=True,cwd=HERE)
        require(read(p/'selection.json')==spec,'Drift in action or brief')
        def render(*flags):
            log_path=p/'render.log'
            for attempt in range(61):
                with log_path.open('a') as log:
                    cmd=[sys.executable,HERE/'still.py','rim',scene,*flags]
                    result=subprocess.run(cmd,cwd=HERE,stdout=log,stderr=subprocess.STDOUT)
                if not result.returncode:
                    return
                if attempt==60 or not log_path.read_text().rstrip().endswith('Gameplay measurement active. Retry after it finishes.'):
                    result.check_returncode()
                print('Waiting for gameplay measurement',flush=True)
                time.sleep(20)
        if not (scene/'scene.json').exists():
            render('--recipe',p/'combined.json','--engine','export')
        m=read(scene/'scene.json')
        validate(m,scene)
        require(m['requested']==seed and m['build']==build,'Seed or source drift')
        require(m['recipe']['formation']==dict(lock[key],sample=sample),'Recipe drift')
        values={k:m[k] for k in ('eye','proj','t','exposure','key','clock','lighting','sun','storm','forecast','clearing','fov','palette','optics')}
        values['base']={k:v for k,v in m['recipe'].items() if k!='formation'}
        if fixed is not None:
            require(fixed==values,'Context changed')
        fixed=values
        for field,digest in read(p/'worker.json')['rim'].items():
            require(hashlib.sha256(read_array(m[field],scene/'data.bin')).hexdigest()==digest,field+' drift')
        print(side,'matched seed, recipe and worker',flush=True)
        if not (scene/'cycles.png').exists():
            render('--reuse')
        verify(scene)
        t=read(scene/'timing.json')
        result[side]={'completion':t['completion']['median'],'cadence':t['cadence']['median'],
                      **{e:read(scene/(e+'.json'))['renderWithWrite'] for e in ['eevee','cycles']}}
    (output/'timings.json').write_text(json.dumps(result,indent=2))
    print(result)

if __name__=='__main__':
    root=Path(sys.argv[1]).resolve()
    d=read(root/'plan.json')['weak']
    revision=(root/'revision.txt').read_text().strip()
    for i in range(int(sys.argv[2]),int(sys.argv[3])):
        for k in ['high','moderate']:
            seed=d[k][i]
            print(k,seed,flush=True)
            run(root,k,seed,revision)
