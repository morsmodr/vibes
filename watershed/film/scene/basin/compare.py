"""Render the locked Basin pilot. Verify the changed bed before any Blender work."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from shutil import copyfile

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(HERE))
from verify import verify, require
from score import ENGINES, compare
from rock_score import rock
from contract import read_array, validate


def load(path):
    return json.loads(path.read_text())


def run(work,prior,refs,review):
    samples=load(work/'worker.json')
    control=load(work/'control-worker.json') if (work/'control-worker.json').exists() else None
    build=subprocess.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip()
    for shot in ['ledge','rim','bend']:
        print(shot,flush=True)
        dest=review/shot
        dest.mkdir(parents=True,exist_ok=True)
        before=prior/('tuned-'+shot)
        scene=work/('package-'+shot)
        log=(dest/'render.log').open('a')
        def call(*args):
            subprocess.run([sys.executable,HERE/'still.py',shot,scene,*args],check=True,cwd=HERE,
                           stdout=log,stderr=subprocess.STDOUT)
        if not (scene/'scene.json').exists():
            call('--recipe',work/'combined.json','--engine','export')
        a,b=verify(before),load(scene/'scene.json')
        validate(b,scene)
        require(b['build']==build and b['recipe']==load(work/'combined.json')['best']['recipe'],'Pinned build')
        require({k:v for k,v in b['recipe'].items() if k!='formation'}==a['recipe'],'Material changed')
        for field in ('key','requested','shot','eye','proj','t','fov','forecast','clock','storm',
                      'clearing','exposure','lighting','sun','palette','optics','frame'):
            require(a[field]==b[field],field)
        for field,digest in samples[shot].items():
            data=read_array(b[field],scene/'data.bin')
            require(hashlib.sha256(data).hexdigest()==digest,'Worker mismatch in '+field)
            original=read_array(a[field],before/'data.bin')
            if control:
                require(hashlib.sha256(original).hexdigest()==control[shot][field],'Control worker mismatch in '+field)
            # A dry cliff change can leave packed current or water identical.
            if field=='heights' or not control:
                require(data.tobytes()!=original.tobytes(),'Unchanged '+field)
        print('Geometry, flow and depth reproduced from worker',flush=True)
        if not (scene/'cycles.png').exists():call('--reuse')
        verify(scene)
        result={'shot':shot,'build':build,'worker':samples[shot]}
        for side,folder in [('before',before),('after',scene)]:
            ref=refs/shot/'target.png'
            result[side]={e:compare(folder/(e+'.png'),ref)['loss'] for e in ENGINES}
            if shot=='ledge':
                result[side+'Rock']={e:rock(shot,folder/(e+'.png'),ref) for e in ENGINES}
        for name in ['live.png','cycles.png','eevee.png','id.png','scene.json','timing.json','eevee.json','cycles.json']:
            copyfile(scene/name,dest/name)
        (dest/'comparison.json').write_text(json.dumps(result,indent=2))
        log.close()
        print(result['before'],result['after'],flush=True)


if __name__=='__main__':
    run(*(Path(p).resolve() for p in sys.argv[1:]))
