"""Local conform and independent video QA. Run with the bundled Blender Python."""
import json, os, sys, subprocess as sp, hashlib, shutil, time, re
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'motion'))
from audit import inspect
import numpy as np
out=Path(sys.argv[1]).resolve()
media=out/'media'; qa=out/'qa'
for name in ('media','qa','masters','work','compact'):(out/name).mkdir(exist_ok=True,parents=True)
def log(*args):print(time.ctime(),*args,flush=True)
def hashfile(file):
 with open(file,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def save(file,data):
 part=file.with_suffix('.tmp')
 part.write_text(json.dumps(data,indent=2));part.replace(file)
def read(file):return json.loads(file.read_text())
def ff(*args,output=False):
 assert shutil.disk_usage(out).free>4*1024**3,'4 GiB minimum disk space'
 cmd=['ffmpeg','-nostdin','-hide_banner','-loglevel','error','-y','-filter_threads','3','-filter_complex_threads','3',*map(str,args)]
 if output:return sp.check_output(cmd,text=True)
 sp.run(cmd,check=True)
def wrap(file):
 g='[0:v]split[a][b];[a]trim=end_frame=1080,settb=1/30,setpts=N[x];[b]trim=start_frame=1:end_frame=1081,settb=1/30,setpts=N[y];[x][y]ssim=stats_file=-'
 result=ff('-stream_loop','1','-threads','4','-i',file,'-filter_complex',g,'-f','null','-',output=True)
 vals=[float(v) for v in re.findall(r'All:([0-9.]+)',result)]
 assert len(vals)==1080,len(vals)
 loop=vals.pop()
 low=sorted(vals)[int(.05*(len(vals)-1))]
 return dict(lastFirst=loop,p05=low,passed=loop>=low,adjacent=vals)
def vmaf(file,master):
 path=qa/(file.name+'.vmaf.json')
 graph='[0:v]setpts=PTS-STARTPTS[d];[1:v]setpts=PTS-STARTPTS[r];[d][r]libvmaf=n_subsample=5:n_threads=5:log_fmt=json:log_path='+str(path)
 ff('-threads','3','-i',file,'-threads','3','-i',master,'-lavfi',graph,'-f','null','-')
 data=read(path)
 assert len(data['frames'])>=215
 return data['pooled_metrics']['vmaf']['mean']
def diagnose(file,size):
 log('Decode',file.name)
 report=inspect(file,size,cuts=(114,240,300,435,660,765,900,981))
 assert not any('duplicate' in flags or 'exposure' in flags or 'magenta' in flags for _,flags in report['flags']),report['flags'][:20]
 return report
def outputname(shape):
 return 'watershed'+('-tall' if shape=='tall' else '')
def resource(shape):
 master=out/'masters'/('High-Water-III-'+shape+'.mp4')
 data=read(qa/(shape+'-take.json'))
 assert hashfile(master)==data['sha'] and len(data['frames'])==1080
 return master,data,(data['W'],data['H'])
def contact(shape,master):
 dims='300:534' if shape=='tall' else '640:360'
 # Arrival, raised house, storm wake, valley, release and bend.
 g="select='"+'+'.join('eq(n\\,'+str(i)+')' for i in (42,198,402,582,834,945))+"',scale="+dims+":flags=lanczos,tile=3x2:padding=3:color=0x152422"
 ff('-threads','3','-i',master,'-vf',g,'-frames:v','1','-q:v','2','-update','1',qa/(shape+'-contact.jpg'))
 def detail(t,name):
  ff('-ss',str(t),'-i',master,'-frames:v','1','-q:v','2','-update','1',qa/(shape+'-'+name+'.jpg'))
 detail(23,'banks')
 detail(28.5,'release')
def checkmaster(shape):
 master,data,size=resource(shape)
 report=diagnose(master,size)
 pts=np.array([f['pts'] for f in report['frames']])
 report['p95ms']=float(np.percentile(np.diff(pts),95)*1000)
 assert report['p95ms']<34
 assert [s['f'] for s in data['frames']]==list(range(1080))
 assert all(s['load']<8 for s in data['frames'])
 assert sum(len(s['states']) for s in data['frames'])==1100
 for f,step in [(402,8797),(810,9600),(834,9658),(855,9708),(945,10251)]:
  m=data['frames'][f]['states'][0]['state'];assert m['step']==step and m['hash']
 save(qa/(shape+'-master.json'),report)
 contact(shape,master)
def posters(movie,key):
 for ext,args in [('avif','-c:v libaom-av1 -cpu-used 5 -crf 26 -still-picture 1 -pix_fmt yuv444p'),('jpg','-q:v 3 -pix_fmt yuvj444p')]:
  dest=media/(key+'.'+ext)
  ff('-i',movie,'-frames:v','1','-threads','3',*args.split(),*(['-update','1'] if ext=='jpg' else []),dest)
def encode(shape,kind):
 master,meta,dims=resource(shape)
 tall=shape=='tall';key=outputname(shape)
 file=media/(key+('' if kind=='h264' else '.'+kind)+'.mp4');report=qa/(file.name+'.json')
 if report.exists() and file.exists() and read(report)['sha']==hashfile(file) and read(report)['master']==meta['sha']:
  log('Verified previous',file.name);return
 size=((720,1280) if tall else (1600,900)) if kind=='h264' else dims
 goal={'av1':(4500000,2500000),'hevc':(6500000,3500000),'h264':(3200000,1700000)}[kind][tall]*36/15
 def transcode(args):
  temp=out/'work'/('temp-'+file.name)
  vf=f'scale={size[0]}:{size[1]}:flags=lanczos,setsar=1,format=yuv420p'
  log('Encode',file.name,args)
  t0=time.monotonic()
  ff('-threads','3','-i',master,'-an','-vf',vf,*args.split(),'-g','150','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-movflags','+faststart',temp)
  dt=time.monotonic()-t0
  raw=temp.read_bytes()
  assert 0<raw.index(b'moov')<raw.index(b'mdat')
  temp.replace(file);log('Written',file.name,len(raw),'bytes',round(dt,1),'s')
  return dict(encoder=args,seconds=dt,bytes=len(raw),durationAdjustedTarget=goal,master=meta['sha'],sha=hashfile(file))
 args={'av1':'-c:v libsvtav1 -preset 7 -svtav1-params lp=5:tune=0 -crf 34',
       'hevc':'-c:v libx265 -preset fast -tag:v hvc1 -x265-params log-level=error:pools=5 -crf 25',
       'h264':'-c:v libx264 -preset medium -threads 5 -crf 23'}[kind]
 result=transcode(args)
 if kind=='av1':
  result['vmaf']=vmaf(file,master)
  if result['vmaf']<87:
   result=transcode(args.replace('crf 34','crf 28'))
   result['vmaf']=vmaf(file,master)
  result['seam']=wrap(file)
  log('AV1',shape,result['vmaf'],result['seam']['lastFirst'],result['seam']['p05'])
 result.update(diagnose(file,size))
 save(report,result)
 if (tall and kind=='h264') or (not tall and kind=='av1'):posters(file,key)
 if kind=='av1':
  assert result['vmaf']>=87 and result['seam']['passed'],file
def compact(shape,kind):
 key=outputname(shape);tall=shape=='tall'
 master,meta,dims=resource(shape)
 file=media/(key+('' if kind=='h264' else '.'+kind)+'.mp4')
 dest=out/'compact'/file.name;report=qa/('compact-'+file.name+'.json')
 info=read(qa/(file.name+'.json'))
 if report.exists() and dest.exists() and read(report)['sha']==hashfile(dest) and read(report)['master']==meta['sha']:return
 goal=int(info['durationAdjustedTarget'])
 if kind=='av1': goal=int(goal*1.6)
 size=((720,1280) if tall else (1600,900)) if kind=='h264' else dims
 if info['bytes']<=goal:
  shutil.copyfile(file,dest);save(report,info);return
 codec={'av1':'-c:v libsvtav1 -preset 7 -svtav1-params lp=4:tune=0','hevc':'-c:v libx265 -preset veryfast -tag:v hvc1 -x265-params log-level=error:pools=5','h264':'-c:v libx264 -preset medium -threads 5'}[kind]
 rate=int(goal*.942*8/36000)
 for trial in range(3):
  log('Compact',file.name,rate)
  temp=out/'work'/('compact-'+file.name)
  ff('-threads','3','-i',master,'-an','-vf',f'scale={size[0]}:{size[1]}:flags=lanczos,setsar=1,format=yuv420p',*codec.split(),'-b:v',str(rate)+'k','-g','150','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-movflags','+faststart',temp)
  if temp.stat().st_size<=goal:break
  rate=int(rate*goal*.96/temp.stat().st_size)
 temp.replace(dest)
 r=diagnose(dest,size)
 r.update(master=meta['sha'],encoder=codec,rate=rate,bytes=dest.stat().st_size,sha=hashfile(dest))
 if kind=='av1':
  r['seam']=wrap(dest);r['vmaf']=vmaf(dest,master)
  log('Compact VMAF',r['vmaf'],'seam',r['seam']['passed'])
 save(report,r)
for task in sys.argv[2:]:
 name,shape,*extra=task.split('-')
 assert shape in ('wide','tall')
 if name=='master':checkmaster(shape)
 elif name=='web':encode(shape,extra[0])
 elif name=='compact':compact(shape,extra[0])
 else:raise ValueError(name)
