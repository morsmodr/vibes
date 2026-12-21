"""Generate a file:// review for explicitly approved pairs only."""
from pathlib import Path
import sys
import json
from hashlib import sha256
from match_still import match
from contract import read_array

HERE=Path(__file__).resolve().parent
ROOT=Path(sys.argv[1]).resolve()
def info(root):
    def read(name):
        return json.loads((root/name).read_text())
    scene=read('scene.json')
    receipt=read('natural.json')
    assert receipt['kind']==scene['provenance']['kind']=='natural-warmup/1'
    assert receipt['scope']==scene['provenance']['scope']=='composition-only'
    assert scene['provenance']['actions']==[] and scene['state']['time']==0
    for key in ('heights','depth','flow'):
        assert sha256(read_array(scene[key],root/'data.bin')).hexdigest()==receipt['hashes'][key]
    assert not scene['omitted'] and not any(it['kind'] in ['house','dam','farm','gate'] for it in scene['meshes'])
    timing=read('eevee.json')
    assert timing['samples']==32 and timing['backend']=='METAL'
    assert timing['width']==scene['frame']['width'] and timing['height']==scene['frame']['height']
    return dict(image=str((root/'eevee.png').relative_to(ROOT)),live=str((root/'live.png').relative_to(ROOT)),
                model=scene['recipe'],shade=timing.get('look','default'),prepare=timing['prepare'],
                seconds=timing['renderWithWrite'],version=timing['version'],seed=scene['requested'],
                key=scene['key'],shot=scene['shot'],time=scene['t'],frame=scene['frame'],build=scene['build'],
                landscape=scene['name'],hash=sha256((root/'eevee.png').read_bytes()).hexdigest())
data=[]
for entry in json.loads((ROOT/'selection.json').read_text()):
    before,after=ROOT/entry['before'],ROOT/entry['after']
    match(before,after)
    data.append(dict(entry,old=info(before),new=info(after)))
(ROOT/'comparisons.json').write_text(json.dumps(data,indent=2))
html=(HERE/'review.html').read_text()
(ROOT/'index.html').write_text(html.replace('/*PAIRS*/[]',json.dumps(data).replace('</','<\\/')))
print(len(data),'comparisons checked')
