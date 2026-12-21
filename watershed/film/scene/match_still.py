"""Check matched study packages without starting Blender or changing any inputs."""
import json
from pathlib import Path
import sys
import numpy as np
from contract import validate, read_array

def match(a,b):
    src, dst = [json.loads((folder/'scene.json').read_text()) for folder in [a,b]]
    for folder, data in [(a,src),(b,dst)]:
        validate(data,folder)
        params=json.loads((folder/'eevee.json').read_text())
        assert params['backend']=='METAL' and params['samples']==32
    for field in ('frame','requested','key','t','forecast','eye','proj','fov','exposure','lighting','clock','storm','clearing','sun','state'):
        assert src[field]==dst[field],field
    def same(u,v):
        return np.array_equal(read_array(u,a/'data.bin'),read_array(v,b/'data.bin'))
    for field in ['depth','heights','flow','wet','cloud']:
        assert same(src[field],dst[field]),field
    for f in ('sun.f16','water.f32'):
        assert (a/f).read_bytes()==(b/f).read_bytes(),f
    n=int(np.sqrt(len(read_array(src['depth'],a/'data.bin'))))
    wet=read_array(src['depth'],a/'data.bin').reshape(n,n)>.008
    counts={}
    for m,r in zip(src['meshes'],dst['meshes'],strict=True):
        kind=m['kind']
        assert kind==r['kind']
        for prop in ('instances','projected','crop','world'):
            assert m.get(prop)==r.get(prop),prop
        for prop in ('faces','colors','mats'):
            if prop in m: assert same(m[prop],r[prop]),prop
        for key,attr in m['attrs'].items():
            ref=r['attrs'][key]
            if kind not in ('ranges','terrain') or key not in ('normal','position'):
                assert same(attr[1:],ref[1:]),key
            elif key=='position':
                v=read_array(attr[1:],a/'data.bin').reshape(-1,3)
                u=read_array(ref[1:],b/'data.bin').reshape(-1,3)
                assert np.array_equal(v[:,[0,2]],u[:,[0,2]])
                changed=np.any(v!=u,axis=1)
                counts[kind]=int(changed.sum())
                pts=v[changed][:,[0,2]]
                rim=np.max(np.abs(pts),axis=1)
                if kind=='terrain':
                    assert (rim<125).all()
                    x,z=np.floor(pts+n/2).astype('i4').T
                    for i in (-1,0,1):
                        for j in (-1,0,1): assert not wet[z+i,x+j].any()
                else:
                    assert (rim>146).all()
    if not (dst.get('recipe') or {}).get('glacier'):
        assert not any(counts.values())
    print(src['shot'],src['key'],src['t'],'changed vertices',counts,'matched camera, sun, worker and water geometry')

if __name__=='__main__':
    match(Path(sys.argv[1]),Path(sys.argv[2]))
