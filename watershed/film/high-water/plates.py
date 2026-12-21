"""Prepare direct-open A/B proofs from the verified Year N packages."""
import json, sys, hashlib
from pathlib import Path
from PIL import Image
root, graphics = map(Path,sys.argv[1:3])
output = Path(__file__).resolve().parent/'frames'
result = []
for name,title in [('saddle','The saddle'),('chalet','One metre'),('window','The step'),
                   ('crossing','The crossing'),('gate','Higher angle'),('porch-tall','One metre'),
                   ('window-tall','The step'),('crossing-tall','The crossing')]:
    original = graphics/'derived'/name if name=='window-tall' else root/name
    source = json.loads((original/'scene.json').read_text())
    key = hashlib.sha256((original/'scene.json').read_bytes()).hexdigest()
    receipt = json.loads((graphics/'proofs'/(key+'.json')).read_text())
    assert receipt['kind']=='verified-reach/1' and key==receipt['manifest']
    assert all(receipt[k]==source[k] for k in ('plan','state','build'))
    assert receipt['data']==hashlib.sha256((original/'data.bin').read_bytes()).hexdigest()
    plan = source['plan']
    assert (plan['seed'],plan['site'],plan['raised']) in [(20280403,115940,[2]),(7668520166,126078,[0])]
    assert plan['seed']==source['key'] and plan['solver']=='weathered-reach-2/stoplogs-1'
    base = root/(name+'-bench') if name in ('gate','saddle') else original
    if name=='window-tall':base=graphics/'reach'/name
    variants = [('Game',original/'live.png'),('Reach',base/'eevee.png')]
    for look in sys.argv[3:]:
        test = graphics/look/name
        if not (test/'eevee.png').is_file():continue
        other = json.loads((test/'scene.json').read_text())
        assert all(source[k]==other[k] for k in ('plan','state','proj','eye','frame','key','t'))
        assert json.loads((test/'eevee.json').read_text())['samples']==32
        variants.append((look.title(),test/'eevee.png'))
    for label,file in variants:
        with Image.open(file) as im:
            assert im.size==(source['frame']['width'],source['frame']['height'])
            im.convert('RGB').save(output/(name+'-'+label+'.jpg'),quality=94,subsampling=0)
    result.append(dict(name=name,title=title,t=source['t'],vertical=name.endswith('-tall'),
                       views=[v[0] for v in variants],seed=plan['seed'],fov=round(source['fov'],1)))
for name in ['title-wide','title-tall']:
    folder=root/name
    source=json.loads((folder/'scene.json').read_text())
    stamp=json.loads((folder/'verified.json').read_text())
    sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
    assert stamp['identity']==[sha(output.parent/'cut.js'),sha(folder/'scene.json'),source['build']]
    assert all(sha(folder/Path(f).name)==h for f,h in stamp['hashes'].items())
    receipt=json.loads((folder/(stamp['identity'][1]+'.json')).read_text())
    assert receipt['kind']=='verified-reach/1' and receipt['state']==source['state']
    assert receipt['plan']==source['plan'] and source['plan']['site']==126078
    data=json.loads((folder/'eevee.json').read_text())
    assert data['look']=='raking' and data['samples']==32
    for label,file in [('Game','live.png'),('Raking','eevee.png')]:
        with Image.open(folder/file) as im:
            im.convert('RGB').save(output/(name+'-'+label+'.jpg'),quality=94,subsampling=0)
    result.append(dict(name=name,title='The opening',t=source['t'],vertical=name.endswith('-tall'),
                       views=['Game','Raking'],seed=source['key'],fov=round(source['fov'],1)))
(output.parent/'studies.js').write_text('const studies='+json.dumps(result,indent=2)+';\n')
