"""One cached nested erosion source for current and dense shared meshes."""
from pathlib import Path
import time, json, hashlib, sys, subprocess
from light import HERE, read, require, verify, read_array
import numpy as np

def digest(a):
    return hashlib.sha256(a).hexdigest()

def execute(scene, *flags):
    log=scene.parent/(scene.name+'.log')
    for attempt in range(61):
        with log.open('a') as out:
            job=subprocess.run([sys.executable,HERE/'still.py',scene.name,scene,*flags],
                               stdout=out,stderr=subprocess.STDOUT,cwd=HERE)
        if job.returncode==0:
            return
        if attempt==60 or not log.read_text().strip().endswith('Gameplay measurement active. Retry after it finishes.'):
            job.check_returncode()
        time.sleep(20)

def run(root,group,seed,shot):
    base=root/'scale'/str(seed)
    source=read(base/'source.json')
    require(source['seed']==seed and source['sourceHash']==digest((base/'source.bin').read_bytes()),'Wrong nested source')
    pair=read(root/group/'pairs'/f'{seed}.json')
    config=json.loads(pair['expected'])['config']
    sample=dict(seed=seed,action=pair['rows'][1]['actions'][0]['action'])
    spec={'version':config['version'],'final':{'recipe':config['recipe']},'sample':sample}
    if not (base/'worker.json').exists():
        (base/'selection.json').write_text(json.dumps(spec,indent=2))
        subprocess.run(['node','--no-warnings','--experimental-strip-types',HERE/'basin'/'sample.mjs',base,
                        root.parents[2]/'search.json'],check=True,cwd=HERE,stdout=subprocess.DEVNULL)
    require(read(base/'selection.json')==spec,'Action changed')
    worker=read(base/'worker.json')[shot]
    require(worker['heights']==source['initial'],'Bed changed')
    revision=subprocess.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip()
    current=read(base/'combined.json')
    result={'id':shot+'-'+str(seed),'seed':seed,'shot':shot,'stats':{},'paths':{},'source':source}
    for arm in ['a','b','c']:
        archive=arm=='a' and shot=='rim'
        folder=root/group/str(seed)/'winner' if archive else base/arm
        scene=folder/shot
        folder.mkdir(exist_ok=True)
        res=dict(schema='watershed.resolution/1',generation=256 if arm=='a' else 1024,simulation=256,
                 render='dense' if arm=='c' else 'current',macro=256)
        recipe=current['best']['recipe'].copy()
        if arm!='a':
            res['sourceHash']=source['sourceHash']
            recipe['resolution']=res
        print(shot,seed,arm,flush=True)
        elapsed=None
        if not archive and not (scene/'scene.json').exists():
            p=folder/'recipe.json'
            p.write_text(json.dumps({'best':{'recipe':recipe}},indent=2))
            if arm!='a':
                binary=folder/'source.bin'
                if not binary.exists():
                    binary.hardlink_to(base/'source.bin')
            t=time.monotonic()
            execute(scene,'--recipe',p,'--engine','export')
            elapsed=time.monotonic()-t
            (folder/(shot+'-seconds.json')).write_text(json.dumps(elapsed))
        m=read(scene/'scene.json')
        require(archive or m['build']==revision,'Build drift')
        require(m['recipe']==recipe,'Recipe drift')
        for k,h in worker.items():
            require(digest(read_array(m[k],scene/'data.bin'))==h,'Worker changed')
        fixed={k:m[k] for k in ('eye','proj','t','forecast','clock','sun','exposure','lighting','palette','optics','storm','clearing')}
        terrain=next(a for a in m['meshes'] if a['kind']=='terrain')
        ranges=next(a for a in m['meshes'] if a['kind']=='ranges')
        pos=read_array(terrain['attrs']['position'][1:],scene/'data.bin').reshape(-1,3)
        if arm=='a':
            control=fixed
            anchors=pos
            tri=terrain['faces'][1]//12
        require(control==fixed and np.array_equal(pos[:65536],anchors[:65536]),'Context or anchor drift')
        require(terrain['faces'][1]//12==tri*(4 if arm=='c' else 1),'Tessellation drift')
        if arm=='b':
            coarse=pos
        if arm=='c':
            require(np.array_equal(pos[:len(coarse)],coarse),'Source samples changed')
        if not archive and not (scene/'cycles.png').exists():
            execute(scene,'--reuse')
        verify(scene)
        t=read(scene/'timing.json')
        prep=folder/(shot+'-seconds.json')
        result['paths'][arm]=str(folder.relative_to(root))
        result['stats'][arm]={'resolution':res,'build':m['build'],'detail':m.get('detail'),
            'terrainTriangles':terrain['faces'][1]//12,'triangles':(ranges['faces'][1]+terrain['faces'][1])//12,
            'atlas':terrain['surface']['size'],'density':terrain['surface']['density'],
            'export':read(prep) if prep.exists() else None,'worker':worker,
            'times':[t[k]['median'] for k in ('completion','cadence')]+[read(scene/(e+'.json'))['renderWithWrite'] for e in ('eevee','cycles')]}
    (base/(shot+'-result.json')).write_text(json.dumps(result,indent=2))
    return result

if __name__=='__main__':
    root=Path(sys.argv[1]).resolve()
    rows=[]
    for args in [('tail/high',1291094679,'rim'),('tail/moderate',3016536388,'rim'),('ordinary',1212120455,'ledge')]:
        rows.append(run(root,*args))
        (root/'scale'/'results.json').write_text(json.dumps(rows,indent=2))
