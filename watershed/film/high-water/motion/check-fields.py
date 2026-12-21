"""Match both orientations against the same game timeline, including overlaps."""
import json, gzip, struct, sys
from pathlib import Path
root=Path(sys.argv[1])
def headers(shape):
    output={}
    for source in (root/('fields-'+shape)).glob('*.gz'):
        with gzip.open(source) as g:
            d=json.loads(g.read(struct.unpack('<I',g.read(4))[0]))
        assert source.stem==f"{d['j']}-{d['f']}"
        output[d['j'],d['f']]=d
    return output
wide,tall=headers('wide'),headers('tall')
assert wide.keys()==tall.keys() and len(wide)==324
for k,d in wide.items():
    other=tall[k]
    for v in ['state','clock','power','clearing','t','mix','panes','crops']:
        assert d[v]==other[v],(k,v)
    assert d['eye']!=other['eye'] and d['proj']!=other['proj']
    assert d['state']['site']==(115940 if k[0]<5 else 126078)
    if k[0]==7:
        assert d['state']['gate']==min(1,max(0,(d['state']['step']-9599)/108))
for f in range(1077,1084):
    d=wide[0,f]
    assert d['mix']==0 and abs(d['t']-(f-1080)/30)<1e-6
    if f>1077:assert abs(d['clock']-wide[0,f-1]['clock']-.85/30)<1e-6
assert wide[7,809]['state']['gate']==0 and wide[7,810]['state']['step']==9600
assert wide[7,832]['state']['gate']==.5 and wide[7,856]['state']['gate']==1
print('324 matched layers per view, identical simulation and light, independent optics, continuous seam clock and verified gate timing.')
