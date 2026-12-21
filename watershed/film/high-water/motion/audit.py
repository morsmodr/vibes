"""Decode every displayed frame and flag excursions, stalls, clipping and wrap errors."""
from pathlib import Path
import json, subprocess as sp, sys
import numpy as np


def inspect(path, size, count=1080, cuts=(), wrap=True):
    args=['ffprobe','-v','error','-show_entries',
          'stream=width,height,codec_type,codec_name,r_frame_rate,avg_frame_rate,duration:frame=pts_time',
          '-of','json',str(path)]
    raw=json.loads(sp.check_output(args))
    stream,=raw['streams']
    assert stream['codec_type']=='video' and stream['r_frame_rate']==stream['avg_frame_rate']=='30/1'
    assert [stream['width'],stream['height']]==list(size)
    pts=np.array([float(f['pts_time']) for f in raw['frames']])
    assert len(pts)==count and abs(float(stream['duration'])-count/30)<.00001
    assert np.max(np.abs(pts-np.arange(count)/30))<.000001
    w,h=(320,180) if size[0]>size[1] else (180,320)
    cmd=['ffmpeg','-nostdin','-v','error','-xerror','-threads','3','-i',str(path),
         '-vf',f'scale={w}:{h}:flags=area','-pix_fmt','rgb24','-fps_mode','passthrough','-f','rawvideo','-']
    rows=[]
    def diff(a,b):return float(np.abs(a-b).mean())
    with sp.Popen(cmd,stdout=sp.PIPE) as decoder:
        for f in range(count):
            image=np.frombuffer(decoder.stdout.read(w*h*3),dtype='u1').reshape(h,w,3).astype('f4')
            if not f:first=image
            r,g,b=image.transpose(2,0,1)
            y=.2126*r+.7152*g+.0722*b
            values=dict(frame=f,pts=pts[f],mean=float(y.mean()),std=float(y.std()),
                        dark=float((y<6).mean()),bright=float((y>249).mean()),
                        pink=float(((r>175)&(g<100)&(b>145)).mean()),
                        delta=diff(image,previous) if f else 0,flags=[])
            rows.append(values)
            previous=image
        assert not decoder.stdout.read(1) and decoder.wait()==0
    if wrap:rows[0]['delta']=diff(first,previous)
    for i,row in enumerate(rows):
        flags=row['flags']
        if row['std']<3 or row['dark']>.35 or row['bright']>.20:flags.append('exposure')
        if row['pink']>.01:flags.append('magenta')
        if not wrap and not i:continue
        near=[rows[k%count]['delta'] for k in range(i-6,i+7)
              if k!=i and (wrap or 0<k<count) and k%count not in cuts]
        typical=max(float(np.median(near)),.01)
        row['local']=typical
        if row['delta']==0:flags.append('duplicate')
        elif i in cuts:
            if row['delta']<4:flags.append('missing edit')
        elif row['delta']<min(.1,typical*.12):flags.append('stall')
        elif row['delta']>max(9,3*typical) or abs(row['mean']-rows[i-1]['mean'])>10:flags.append('jump')
        if not i and wrap and row['delta']>max(3,typical*1.8):flags.append('wrap')
    flagged=[(r['frame'],r['flags']) for r in rows if r['flags']]
    print(path.name,stream['codec_name'],count,'frames, flagged',flagged[:24],flush=True)
    return dict(stream=stream,flags=flagged,frames=rows)


if __name__=='__main__':
    folder=Path(sys.argv[1])
    out=Path(sys.argv[2])
    out.mkdir(exist_ok=True,parents=True)
    tests='--tests' in sys.argv
    formats={'watershed.av1.mp4':(2560,1440),'watershed.hevc.mp4':(2560,1440),
             'watershed.mp4':(1600,900),'watershed-tall.mp4':(720,1280)}
    for file in sorted(folder.glob('*.mp4')) if tests else [folder/x for x in formats]:
        if tests:
            count={'cottage':102,'gate':69,'pass':42,'return':60}[file.stem.split('-')[0]]
            report=inspect(file,(768,432) if 'wide' in file.name else (432,768),count,wrap=False)
        else:
            report=inspect(file,formats[file.name],cuts=(114,240,300,435,660,765,900,981))
            assert report['stream']['codec_name']==('av1' if '.av1.' in file.name else 'hevc' if '.hevc.' in file.name else 'h264')
        (out/(file.stem+'.json')).write_text(json.dumps(report,indent=2))
