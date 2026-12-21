"""Matched, native-scale spatial crops from short cost probes only."""
from pathlib import Path
import numpy as np
from finish_tests import root,oi,neutral,gzip,struct,json
def develop(shape,frame,samples):
    path=root/('resolution-'+str(samples))/('exr-'+shape)/(frame+'.exr')
    with gzip.open(root/('fields-'+shape)/(frame+'.gz')) as g:
        info=json.loads(g.read(struct.unpack('<I',g.read(4))[0]))
        buf=g.read(info['ranges']['air'][1])
    im=oi.ImageInput.open(str(path))
    names=im.spec().channelnames
    rgb=im.read_image('float')[...,[next(i for i,n in enumerate(names) if n.endswith('Combined.'+c)) for c in 'RGB']]
    im.close()
    h,w=rgb.shape[:2]
    # Atmospheric veil uses the motion probe's resolution at both sample counts.
    shape0=(432,768,4) if w>h else (768,432,4)
    raw=oi.ImageBuf(np.frombuffer(buf,'f2').reshape(shape0).astype('f4'))
    air=oi.ImageBufAlgo.resize(raw,roi=oi.ROI(0,w,0,h,0,1,0,4)).get_pixels(oi.FLOAT)
    a=air[...,3:4].clip(0,1)
    result=neutral((rgb*(1-a)+air[...,:3]*a)*info['exposure'])
    return np.where(result<.0031308,12.92*result,1.055*np.maximum(result,0)**(1/2.4)-.055).clip(0,1)
for frame in ('3-360','7-832'):
    if not (root/'resolution-12'/'exr-wide'/(frame+'.exr')).exists():continue
    pics=[]
    for n in [4,12]:
        rgb=develop('wide',frame,n)
        x,y=(1270,787) if frame.startswith('3') else (1470,718)
        pics.append(rgb[y-194:y+194,x-300:x+300])
    crop=np.concatenate(pics,axis=1)
    path=str(root/('quality-'+frame+'.jpg'))
    out=oi.ImageOutput.create(path)
    spec=oi.ImageSpec(1200,388,3,oi.UINT8)
    spec.attribute('CompressionQuality',98)
    out.open(path,spec);out.write_image(np.ascontiguousarray(crop,'f4'));out.close()
