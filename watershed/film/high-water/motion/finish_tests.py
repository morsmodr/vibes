from pathlib import Path
import sys, gzip, struct, json, time, os, subprocess
import numpy as np
import OpenImageIO as oi
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'scene'))
from develop import neutral
oi.attribute("threads",3)
root=Path(sys.argv[1]).resolve()
ranges={'cottage':(312,414),'gate':(798,867),'pass':(516,558),'return':(1035,1095)}
def develop_frame(path,shape):
    with gzip.open(root/('fields-'+shape)/(path.stem+'.gz')) as g:
        info=json.loads(g.read(struct.unpack('<I',g.read(4))[0]))
        assert info['ranges']['air'][0]==0
        buf=g.read(info['ranges']['air'][1])
    im=oi.ImageInput.open(str(path)); assert im,path
    names=im.spec().channelnames
    rgb=im.read_image('float')[...,[next(i for i,n in enumerate(names) if n.endswith('Combined.'+c)) for c in 'RGB']]
    im.close()
    air=np.frombuffer(buf,'f2').reshape(*rgb.shape[:2],4).astype('f4')
    assert np.isfinite(rgb).all() and np.isfinite(air).all() and np.ptp(rgb)>.001
    a=air[...,3:4].clip(0,1)
    result=neutral((rgb*(1-a)+air[...,:3]*a)*info['exposure'])
    return info,np.where(result<.0031308,12.92*result,1.055*np.maximum(result,0)**(1/2.4)-.055).clip(0,1)
def frame(shape,f,short=False):
    paths=sorted((root/('exr-'+shape)).glob('*-'+str(f)+'.exr'))
    assert paths,(shape,f)
    m,p=develop_frame(paths[0],shape)
    u=m['mix']
    if 0<u<1:
        assert len(paths)==2 and m['j']<5
        n,q=develop_frame(paths[1],shape)
        assert n['j']>=5 and n['mix']==u
        if short:
            centre,duration=(540,9) if f<900 else (1056,12)
            x=min(1,max(0,(f-centre)/duration+.5))
            # u is the Basin weight on both joins. Basin exits on the return.
            y=x*x*(3-2*x)
            u=y if f<900 else 1-y
        p=p*(1-u)+q*u
    return np.ascontiguousarray(p*255+.5,'u1')
def inspect(shape,f):
    p=frame(shape,f)
    out=oi.ImageOutput.create(str(root/(shape+str(f)+'.png')))
    out.open(str(root/(shape+str(f)+'.png')),oi.ImageSpec(p.shape[1],p.shape[0],3,oi.UINT8))
    out.write_image(p);out.close()
def encode(shape,test):
    short=test.endswith('-short')
    lo,hi=ranges[test.removesuffix('-short')]
    prefix=test+'-'+shape
    dest=root/(prefix+'.mp4')
    if dest.exists():return
    toc=time.perf_counter()
    part=root/(prefix+'.part.mp4')
    size='768x432' if shape=='wide' else '432x768'
    proc=subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',size,'-r','30','-i','-','-an','-c:v','libx264','-threads','3','-preset','fast','-crf','15','-vf','scale=out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',str(part)],stdin=subprocess.PIPE)
    try:
        for f in range(lo,hi):proc.stdin.write(frame(shape,f,short))
    finally:
        proc.stdin.close()
        proc.wait()
    assert proc.returncode==0
    raw=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=codec_type,r_frame_rate:frame=pts_time','-of','json',str(part)]))
    assert len(raw['streams'])==1 and raw['streams'][0]['r_frame_rate']=='30/1'
    assert len(raw['frames'])==hi-lo and all(abs(float(x['pts_time'])-k/30)<.000001 for k,x in enumerate(raw['frames']))
    os.replace(part,dest)
    print(prefix,hi-lo,'frames',round(time.perf_counter()-toc,3),'seconds',flush=True)
if __name__=='__main__':
    for shape in sys.argv[2].split(','):
        for test in sys.argv[3:]:
            if test.isdigit():inspect(shape,int(test))
            else:encode(shape,test)
