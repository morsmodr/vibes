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

def run(root,k,seed,revision,stage):
    output=root/stage/k/str(seed)
    pilot=stage=='pilot'
    designs=read(root/stage/k/'designs.json')
    history=root.parent/'basin-007'/'lit'/k/str(seed)
    old={'control':root.parent/'basin-006'/k/'lit'/'b'} if pilot else {'control':history/'a','seven':history/'b'}
    sample=read(old['control']/'selection.json')['sample']
    if not pilot:
        pair=read(root/stage/k/'pairs'/f'{seed}.json')['rows']
        require(all(r['replay'] and r['seed']==seed and r['actions']==pair[0]['actions'] for r in pair),'Replay failed')
        require(sample=={'seed':seed,'action':pair[0]['actions'][0]['action']},'Different action')
    build=subprocess.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip()
    result={'build':build,'sample':sample}
    require(build==revision,'Check out the measured engine revision')
    fixed=None
    for side in [*old,*list(designs)[1:]]:
        p=output/side
        p.mkdir(parents=True,exist_ok=True)
        scene=old.get(side,p)/'rim'
        if side=='seven':
            spec=read(old[side]/'selection.json')
        else:
            spec={'version':designs[side]['version'],'final':{'recipe':designs[side]['recipe']},'sample':sample}
        if side in old:
            require(spec==read(old[side]/'selection.json'),'Archived recipe drift')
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
        if side not in old and not (scene/'scene.json').exists():
            render('--recipe',p/'combined.json','--engine','export')
        m=read(scene/'scene.json')
        validate(m,scene)
        require(m['requested']==seed and (side in old or m['build']==build),'Seed or source drift')
        require(m['recipe']['formation']==dict(version=spec['version'],recipe=spec['final']['recipe'],sample=sample),'Recipe drift')
        values={k:m[k] for k in ('eye','proj','t','exposure','key','clock','lighting','sun','storm','forecast','clearing','fov','palette','optics')}
        values['base']={k:v for k,v in m['recipe'].items() if k!='formation'}
        if fixed is not None:
            require(fixed==values,'Context changed')
        fixed=values
        for field,digest in read(p/'worker.json')['rim'].items():
            require(hashlib.sha256(read_array(m[field],scene/'data.bin')).hexdigest()==digest,field+' drift')
        print(side,'matched seed, recipe and worker',flush=True)
        if side not in old and not (scene/'cycles.png').exists():
            render('--reuse')
        verify(scene)
        t=read(scene/'timing.json')
        result[side]={'build':m['build'],'completion':t['completion']['median'],'cadence':t['cadence']['median'],
                      **{e:read(scene/(e+'.json'))['renderWithWrite'] for e in ['eevee','cycles']}}
    (output/'timings.json').write_text(json.dumps(result,indent=2))
    print(result)

if __name__=='__main__':
    root=Path(sys.argv[1]).resolve()
    stage=sys.argv[2]
    d=read(root/'plan.json')['train' if stage=='pilot' else 'weak']
    revision=(root/'revision.txt').read_text().strip()
    for i in range(len(d['high'])):
        for k in ['high','moderate']:
            seed=d[k][i]
            print(k,seed,flush=True)
            run(root,k,seed,revision,stage)
