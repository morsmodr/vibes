"""Validate source data and store renderer-neutral, linear, corner-mapped EXR textures."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scene'))
from contract import validate, read_array
import json
import gzip
import os
import numpy as np
import OpenImageIO as oi
os.chdir(sys.argv[1])
m = json.load(open('source.json'))
assert m['format'] == 'watershed.scene/3'
validate(m, Path('.'))


def read(t):
    return read_array(t, Path('data.bin'))


if m.get('wakeModel') is not None:
    assert m['wakeModel']=='reach-wakes/1'
    air=read(m['aeration']).reshape(575,575,2)
    assert (air[:,:,0]==128).all()
    d=read(m['displayDepth']).reshape(288,288)
    assert not air[::2,::2,1][d<.08].any()
    print("Active aeration samples",np.count_nonzero(air[:,:,1]))


def raw(name, size):
    path = Path(name+'.f16.gz')
    if path.exists():
        with gzip.open(path, 'rb') as f:
            return np.frombuffer(f.read(), 'f2').copy().reshape(size, size, 4)
    return np.fromfile(name+'.f16', 'f2').reshape(size, size, 4)


for it in m['meshes']:
    k = it['kind']
    if 'evaluated' in it:
        e = it['evaluated']
        grid = np.fromfile(e['file'], 'f4').reshape(-1, 4)[:e['count']]
        ids = read(it['attrs']['sourceCell'][1:]).reshape(-1,2)[:,0].astype(int)
        assert ids.min() >= 0 and ids.max() < 288**2 and np.isfinite(grid).all()
        pos = read(it['attrs']['position'][1:]).reshape(-1,3)
        err = np.abs(grid[:,0]-grid[:,1]-pos[:,1]-read(m['bed'])[ids]).max()
        print('Coupled display bed maximum error',err)
        assert err < 1e-4
        if m.get('waterModel',{}).get('waves'):
            d = read(m['displayDepth'])[ids]
            rg = read(m['micro']).reshape(575,575,2)
            ripple = (rg[(ids//288)*2,(ids%288)*2,0].astype(float)-128)/1024
            fade = np.clip((d-.12)/.43,0,1)
            dy = ripple*fade**2*(3-2*fade)
            wet = d>.06
            assert np.abs(dy).max() <= .116 and not dy[d<=.12].any()
            assert np.max(np.abs((grid[:,1]-d-dy)[wet]))<2e-5
            print('Lift in metres', np.percentile(abs(dy[wet]),[50,95,100]))
        expected=(read(m['flow']).reshape(-1,2)[ids].astype(float)-128)/127
        assert np.abs(grid[:,2:]-expected).max() < 1e-5
    if k not in ['terrain', 'ranges']:
        continue
    desc = it['surface']
    s = desc['size']
    uv = read(desc['uv']).reshape(-1, 2)*s
    ix = read(it['faces'])
    assert len(uv) == len(ix)
    v = read(it['attrs']['position'][1:]).reshape(-1, 3)
    assert ix.max() < len(v) and np.isfinite(v).all()
    a, b, c = v[ix.reshape(-1, 3)].transpose(1, 0, 2)
    cross = np.cross(b-a, c-a)
    print(k, 'vertices', len(v), 'faces', len(a), 'vertical area ratio',
          np.linalg.norm(cross, axis=1).sum()/np.abs(cross[:, 1]).sum())
    assert np.isfinite(uv).all()
    for ch, file in desc['channels'].items():
        assert file == k+'-'+ch+'.exr'
        arr = raw(k+'-'+ch, s)
        assert np.isfinite(arr).all()
        valid = arr[:, :, 3] > 0
        corners = valid[uv[:, 1].astype(int), uv[:, 0].astype(int)]
        print(k, ch, 'missing corners', (~corners).sum(), 'filled samples', valid.sum(), flush=True)
        assert corners.all()
        # One bilinear footprint crosses the hypotenuse. Fill from the
        # preceding row and column inside the same chart, never an adjacent face.
        miss = ~valid[1:, 1:] & valid[:-1, :-1]
        arr[1:, 1:][miss] = arr[:-1, :-1][miss]
        if ch == 'normal':
            # Reorient signed Three world normals to Blender Z-up. Alpha is
            # roughness, never premultiplied.
            temp = arr[:, :, 1].copy()
            arr[:, :, 1] = -arr[:, :, 2]
            arr[:, :, 2] = temp
        out = oi.ImageOutput.create(k+'-'+ch+'.exr')
        spec = oi.ImageSpec(s, s, 4, oi.HALF)
        spec.attribute('compression', 'zip')
        if not out.open(file, spec) or not out.write_image(arr):
            raise IOError(out.geterror())
        out.close()


def tex(name, size):
    data = raw(name, size)
    assert np.isfinite(data).all()
    print(name, np.percentile(data[::20, ::20].astype(float), [1, 75, 99], axis=(0, 1)))
    if name == 'wave':
        y = data[:, :, 1].copy()
        data[:, :, 1] = -data[:, :, 2]
        data[:, :, 2] = y
        assert (y > 0).sum() > 1000
    out = oi.ImageOutput.create(name+'.exr')
    if not out.open(name+'.exr', oi.ImageSpec(size, size, 4, oi.HALF)) or not out.write_image(data):
        raise IOError(out.geterror())
    out.close()


water = next(o for o in m['meshes'] if o['kind'] == 'water')
extra = ['incident'] if m.get('waterModel') else []
for name in ['optics', 'wave'] + extra:
    tex(name, water['maps']['size'])

# Publish the manifest only when every texture exists. Raw transfer buffers
# are transient. The scene package can be imported without keeping them.
Path('scene.json').write_text(json.dumps(m, indent=2))
for stem in ['terrain-base', 'ranges-base', 'terrain-normal', 'ranges-normal', 'wave', 'optics'] + extra:
    for suffix in ('.f16', '.f16.gz'):
        Path(stem+suffix).unlink(missing_ok=True)
