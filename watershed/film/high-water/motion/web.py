"""Produce lower transfer-size candidates from the validated masters for comparison."""
import os,sys,json,subprocess as sp
from pathlib import Path
from conform import root,chunks,reusable
from audit import inspect
from deliver import framing
web=root/'web'
web.mkdir(exist_ok=True)
specs={
 'av1':('watershed.av1.mp4',(2560,1440),'libsvtav1 -preset 7 -b:v 2700k -svtav1-params lp=3:tune=0'),
 'hevc':('watershed.hevc.mp4',(2560,1440),'libx265 -preset fast -b:v 3650k -tag:v hvc1 -x265-params log-level=error:pools=2:frame-threads=2'),
 'h264':('watershed.mp4',(1600,900),'libx264 -preset medium -b:v 2200k -threads 3'),
 'tall':('watershed-tall.mp4',(720,1280),'libx264 -preset medium -b:v 1300k -threads 3')
}
for variant in sys.argv[2:]:
    name,size,options=specs[variant]
    shape='tall' if variant=='tall' else 'wide'
    assert all(reusable(p,key) for _,_,p,key in chunks(shape))
    src=root/('master-'+shape)/'list.txt'
    w,h=size
    part=web/('partial-'+name)
    args=['ffmpeg','-nostdin','-y','-v','error','-threads','2','-filter_threads','2','-f','concat','-safe','1','-i',str(src),
        '-an',*framing(shape,w,h),
        '-r','30','-fps_mode','cfr','-c:v',*options.split(),'-g','180','-colorspace','bt709',
        '-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',str(part)]
    sp.run(args,check=True)
    report=inspect(part,size,cuts=(114,225,309,435,645,750,861,984))
    data=part.read_bytes()
    assert 0<data.index(b'moov')<data.index(b'mdat')
    report.update(encoding=options,size=len(data))
    (web/(name+'.json')).write_text(json.dumps(report,indent=2))
    os.replace(part,web/name)
    print(variant,len(data),flush=True)
