"""Regression gate for one pair of real exports, including after shader cache eviction."""
import json
from pathlib import Path
import sys

import numpy as np
import OpenImageIO as oi

from contract import validate, read_array
from score import ENGINES, compare


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def verify(folder):
    m = json.loads((folder/'scene.json').read_text())
    validate(m, folder)
    require(not m['omitted'] and m['backend'] == 'WebGPUBackend', 'Incomplete source')
    require(m['frame'] == {'width':1280,'height':720}, 'Review resolution changed')
    timing = json.loads((folder/'timing.json').read_text())
    require(timing["warmup"] == 12 and timing["samples"] == 36 and timing["msaa"] == 4, 'Invalid timing')
    for field in ['completion','cadence']:
        samples = np.asarray(timing[field]['milliseconds'])
        require(len(samples)==36 and np.isfinite(samples).all() and (samples>0).all(), field)
        require(abs(np.median(samples)-timing[field]['median']) < .001, 'Incorrect median')
    for engine, samples in [('eevee',32), ('cycles',24)]:
        t = json.loads((folder/(engine+'.json')).read_text())
        require(t['mode']==engine and t['backend']=='METAL' and t['samples']==samples
                and t['width']==1280 and t['height']==720 and t['renderWithWrite']>0, engine)
        require((folder/(engine+'.exr')).stat().st_size > 10000, 'Missing master')
    for engine in ENGINES:
        im = oi.ImageInput.open(str(folder/(engine+'.png')))
        require(im is not None, 'Unreadable output')
        size = im.spec().width, im.spec().height
        im.close()
        require(size == (1280,720), 'Mismatched output resolution')
    require(len({(folder/(e+'.png')).read_bytes() for e in ENGINES})==3, 'Repeated output')
    return m


def pair(before, after, targets):
    a,b = map(verify,(before,after))
    require(a['profile']=='photographic' and a['exposure']==1 and a['fov']==40, 'Wrong baseline')
    geology = (b.get('recipe') or {}).get('geology')
    if geology:
        prior = dict(b['recipe'])
        del prior['geology']
        require(a.get('recipe') == prior and not prior['carve'], 'Mismatched material recipe')
        for key in ('lighting', 'optics', 'palette'):
            require(a[key] == b[key], key)
    else:
        require(a.get('recipe') is None and b.get('recipe') is not None, 'Expected baseline and candidate')
    changes = {}
    for k in ('shot','name','requested','key','fov','eye','proj','exposure','t','clock',
              'forecast','storm','clearing','sun','bankCutoff','state','profile'):
        require(a[k] == b[k], f'{k} changed')
    for field in ('heights','depth','flow','wet','cloud'):
        require(np.array_equal(read_array(a[field],before/'data.bin'), read_array(b[field],after/'data.bin')),
                f'{field} changed')
    require((before/'water.f32').read_bytes()==(after/'water.f32').read_bytes(), 'Water changed')
    require(len(a['meshes'])==len(b['meshes']), 'Missing meshes')
    for left,right in zip(a['meshes'], b['meshes']):
        for key in ('kind','instances','world','projected'):
            require(left.get(key)==right.get(key), f'{key} changed')
        if geology and left['kind'] in ('terrain','ranges'):
            old,new = [read_array(obj['attrs']['position'][1:], folder/'data.bin').reshape(-1,3)
                       for obj,folder in ((left,before),(right,after))]
            delta = np.linalg.norm(old[:,::2]-new[:,::2], axis=1)
            lateral = left['kind']=='terrain' and b['name']=='basin' and geology['basin'][2]
            require(delta.max() <= (1.2 if lateral else 0), 'Horizontal drift')
            faces = read_array(left['faces'],before/'data.bin').reshape(-1,3)
            def area(p):
                u,v,w = p[faces].astype(float).transpose(1,0,2)
                return np.cross(v-u,w-u)[:,1]
            area0,area1 = area(old),area(new)
            valid = area0!=0
            ratio = area1[valid]/area0[valid]
            require(ratio.min() >= .4399, 'Folded or collapsed face')
            dy = new[:,1]-old[:,1]
            edge = abs(old[:,::2]).max(axis=1)
            if left['kind']=='terrain':
                depth = read_array(b['depth'],after/'data.bin')
                n = int(len(depth)**.5)
                cells = np.floor(old[:,::2]+n/2).astype(int)
                wet = np.pad(depth.reshape(n,n)>.06,1)
                guard = np.logical_or.reduce([wet[z:z+n,x:x+n] for z in range(3) for x in range(3)])
                fixed = guard[cells[:,1],cells[:,0]] | (edge >= 126)
            else:
                fixed = edge <= 140
            require(np.array_equal(old[fixed],new[fixed]), 'Shore or join moved')
            changes[left['kind']] = dict(moved=int(np.count_nonzero((dy!=0)|(delta!=0))), total=len(dy),
                                         minAreaRatio=float(ratio.min()), maxSide=float(delta.max()),
                                         low=float(dy.min()), high=float(dy.max()), protected=int(fixed.sum()))
        elif not b['recipe']['carve'] or left['kind'] not in ('terrain','ranges'):
            require(np.array_equal(read_array(left['attrs']['position'][1:],before/'data.bin'),
                                   read_array(right['attrs']['position'][1:],after/'data.bin')),
                    f"Unexpected geometry change in {left['kind']}")
        for key in ('faces','mats'):
            if key in left:
                require(np.array_equal(read_array(left[key],before/'data.bin'),
                                       read_array(right[key],after/'data.bin')), key)
    ref = targets/a['shot']/'target.png'
    def stats(d):
        perf=json.loads((d/'timing.json').read_text())
        return dict(target={e:compare(d/(e+'.png'),ref) for e in ENGINES},
                    drift={e:compare(d/(e+'.png'),d/'live.png')['loss'] for e in ENGINES[1:]},
                    completion=perf['completion']['median'],cadence=perf['cadence']['median'])
    x,y=stats(before),stats(after)
    # Screening only. Production gameplay and motion still need testing.
    screen = dict(quality=all(y['target'][e]['loss'] <= x['target'][e]['loss']*1.02 for e in ENGINES),
                  parity=all(y['drift'][e] <= x['drift'][e]*1.05 for e in ENGINES[1:]),
                  cadence=y['cadence']<=17 and y['completion']<=1000/60)
    result = dict(shot=a['shot'], baseline=x, candidate=y, checks=screen, recipe=b.get('recipe'))
    if geology:
        from rock_score import REGIONS, rock
        result['mesh'] = changes
        if a['shot'] in REGIONS:
            for source, stats in ((before,x),(after,y)):
                stats['rock'] = {e:rock(a['shot'],source/(e+'.png'),ref) for e in ENGINES}
    return result


if __name__=='__main__':
    print(json.dumps(pair(*map(Path,sys.argv[1:])),indent=2))
