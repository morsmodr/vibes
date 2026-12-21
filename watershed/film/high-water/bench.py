"""Blender background benchmark. Never write to a shared scene or a final reel."""
import bpy, json, os, runpy, sys, time, statistics
from pathlib import Path
source, folder, reader = map(lambda v:Path(v).resolve(),sys.argv[sys.argv.index('--')+1:])
folder.mkdir(exist_ok=False)
for f in source.iterdir():
    if f.is_file() and f.stem not in ('eevee','direct','cycles'):
        (folder/f.name).symlink_to(f)
sys.argv=['blender','--',str(folder),'eevee']
os.environ['WATERSHED_EEVEE_LOOK']='raking'
env=runpy.run_path(str(reader))
s,cam=env['s'],env['cam']
s.render.use_persistent_data=True
s.render.image_settings.color_depth='16'
s.render.image_settings.exr_codec='PIZ'
s.render.use_motion_blur=False
rows=[]
for w,h,n,rays in [(1280,720,4,True),(2560,1440,4,True),(1080,1920,4,True),(1280,720,8,False)]:
    s.render.resolution_x=w
    s.render.resolution_y=h
    s.eevee.use_raytracing=rays
    s.eevee.taa_render_samples=n
    cam.data.lens=env['M']['proj'][0]*18*(1 if w>h else 2.1)
    for j in range(3):
        tic=time.perf_counter()
        cam.location.x+=.04
        s.frame_set(len(rows)+2)
        s.render.filepath=str(folder/'test.exr')
        if 'FINISHED' not in bpy.ops.render.render(write_still=True):
            raise ValueError('Frame failed')
        row=dict(width=w,height=h,samples=n,rays=rays,j=j,elapsed=time.perf_counter()-tic,
                 bytes=(folder/'test.exr').stat().st_size,load=os.getloadavg()[0])
        print('INTERVAL',row,flush=True)
        rows.append(row)
        (folder/'times.json').write_text(json.dumps(rows,indent=2))
