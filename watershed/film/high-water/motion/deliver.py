"""Encode the checked, sequential half-second masters for the Vibes landing markup."""
from pathlib import Path
import sys,json,subprocess as sp,os,time,shutil
from conform import root,chunks,reusable
from audit import inspect

out=root/'site'/'media'
qc=root/'qc'
qc.mkdir(exist_ok=True)
def run(args):
    assert shutil.disk_usage(root).free>4*1024**3
    sp.run(['ffmpeg','-hide_banner','-loglevel','error','-nostdin','-y',*map(str,args)],check=True)
def source(shape):
    jobs=list(chunks(shape))
    assert len(jobs)==72 and all(reusable(p,key) for _,_,p,key in jobs)
    source=root/('master-'+shape)/'list.txt'
    assert source.read_text().splitlines()==[f'file {i:04}.mp4' for i,_,_,_ in jobs]
    return ['-threads','3','-f','concat','-safe','1','-i',source]
def framing(shape,width,height):
    if shape=='wide':
        return ['-vf',f'scale={width}:{height}:flags=lanczos,format=yuv420p,setsar=1,settb=1/30,setpts=N']
    # Keep both sides of the pass on one continuous crop. Remove the lower
    # terrain join only at editorial cuts, never by moving the frame mid-shot.
    spans=[(0,435,1080,0),(435,645,918,81),(645,750,882,0),
           (750,861,972,54),(861,984,972,0),(984,1080,1080,0)]
    tags=''.join(f'[src{i}]' for i in range(len(spans)))
    graph=[f'[0:v]split={len(spans)}'+tags]
    for i,(start,end,w,x) in enumerate(spans):
        h=w*16//9
        assert w>=width and h>=height and x+w<=1080
        graph.append(f'[src{i}]trim=start_frame={start}:end_frame={end},setpts=PTS-STARTPTS,'
                     f'crop={w}:{h}:{x}:0,scale={width}:{height}:flags=lanczos,setsar=1,format=yuv420p[v{i}]')
    streams=''.join(f'[v{i}]' for i in range(len(spans)))
    graph.append(streams+f'concat=n={len(spans)}:v=1:a=0,settb=1/30,setpts=N[film]')
    return ['-filter_complex_threads','3','-filter_complex',';'.join(graph),'-map','[film]']

def video(shape,suffix,codec,size,opts):
    dest=out/('watershed'+suffix+'.mp4')
    tmp=root/('incoming'+suffix+'.mp4')
    width,height=size
    tic=time.monotonic()
    if not dest.exists():
        run(source(shape)+framing(shape,width,height)+['-an',
            '-r','30','-fps_mode','cfr','-c:v',codec,*opts.split(),'-g','180','-colorspace','bt709',
            '-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',tmp])
        raw=tmp.read_bytes()
        assert 0<raw.index(b'moov')<raw.index(b'mdat')
        report=inspect(tmp,size,cuts=(114,240,300,435,660,765,900,981))
        assert report['stream']['codec_name']=={'libsvtav1':'av1','libx265':'hevc','libx264':'h264'}[codec]
        report.update(encoding=opts,size=len(raw),elapsed=time.monotonic()-tic)
        (qc/(dest.stem+'.json')).write_text(json.dumps(report,indent=2))
        os.replace(tmp,dest)
    print(time.ctime(),dest.name,dest.stat().st_size,flush=True)
    return dest
def posters(movie,stem):
    for ext,opts in [('avif','-c:v libaom-av1 -cpu-used 5 -crf 29 -still-picture 1 -pix_fmt yuv444p'),('jpg','-q:v 3 -pix_fmt yuvj444p')]:
        dest=out/(stem+'.'+ext)
        run(['-i',movie,'-frames:v','1',*opts.split(),dest])
        print(dest.name,dest.stat().st_size,flush=True)
if __name__=='__main__':
    for shape in sys.argv[2:]:
        if shape=='wide':
            movie=video(shape,'.av1','libsvtav1',(2560,1440),'-preset 6 -crf 33 -svtav1-params lp=4:tune=0')
            posters(movie,'watershed')
            video(shape,'','libx264',(1600,900),'-preset medium -crf 23 -threads 4')
            video(shape,'.hevc','libx265',(2560,1440),'-preset medium -crf 25 -tag:v hvc1 -x265-params log-level=error:pools=4')
        else:
            assert shape=='tall'
            movie=video(shape,'-tall','libx264',(720,1280),'-preset medium -crf 22 -threads 4')
            posters(movie,'watershed-tall')
