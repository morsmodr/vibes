"""Serial still validation using temporary renderer packages and durable review files."""
from pathlib import Path
import json
import shutil
import subprocess
import sys
import tempfile

from score import TRAIN, HOLD
from verify import pair

HERE = Path(__file__).resolve().parent


def batch(refs, prior, selection, review, shots):
    search = json.loads(selection.read_text())
    recipe = search['best']['recipe']
    build = subprocess.check_output(['git','rev-parse','HEAD'], cwd=HERE, text=True).strip()
    for key in shots or TRAIN+HOLD:
        if key not in TRAIN+HOLD:
            raise ValueError(key)
        out = review / key
        out.mkdir(parents=True, exist_ok=True)
        result = out/'result.json'
        if result.is_file():
            previous = json.loads(result.read_text())
            if previous['recipe'] != recipe or previous['build'] != build:
                raise ValueError('Use a new destination for a new build or recipe')
            continue
        print('Starting',key,flush=True)
        with tempfile.TemporaryDirectory(prefix='watershed-rock-') as d:
            if shutil.disk_usage(d).free < 620*1024**2:
                raise OSError('Insufficient space for one scene package')
            scene = Path(d)/'snapshot'
            with (out/'render.log').open('w') as log:
                subprocess.run([sys.executable, HERE/'still.py', key, scene, '--recipe', selection],
                               cwd=HERE, check=True, stdout=log, stderr=subprocess.STDOUT)
            for name in ('live.png','eevee.png','cycles.png','id.png','timing.json',
                         'eevee.json','cycles.json','scene.json'):
                shutil.copyfile(scene/name,out/name)
            data = pair(prior/('tuned-'+key),scene,refs)
            if key in TRAIN:
                landscape = 'alpine' if key == 'summit' else 'basin'
                winner = next(r for r in search['records'] if r['key']==key and
                              r['v']==recipe['geology'][landscape])
                expected = selection.parent / (str(winner['id'])+'-'+key+'.png')
                if (scene/'live.png').read_bytes() != expected.read_bytes():
                    raise ValueError('Fresh WebGPU export differs from the selected search frame')
                data['reproduced'] = winner['id']
            meta = json.loads((scene/'scene.json').read_text())
            if meta['build'] != build or meta['recipe'] != recipe:
                raise ValueError('Study changed during run')
            data['build'] = build
            result.write_text(json.dumps(data,indent=2))
            print(key,data['checks'],data['mesh'],flush=True)

if __name__ == "__main__":
    raise SystemExit("Legacy scoring is archived.")
