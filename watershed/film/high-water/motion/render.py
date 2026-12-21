"""Bounded, resumable EEVEE motion probes. One persistent import per shot."""
from pathlib import Path
import bpy, numpy as np
from mathutils import Matrix
import sys, os, time, json, gzip, struct, shutil, math

start=time.perf_counter()
here=Path(__file__).resolve().parent
reader=here.parents[1]/'scene'/'blender.py'
root,shot,*opts=sys.argv[sys.argv.index('--')+1:]
root=Path(root).resolve()
j=int(shot)
final=os.getenv('FILM_ASPECT')
assert final in (None,'wide','tall') and (0<=j<=9 if final else j in (0,3,4,5,7,9))
base=root/('base-'+shot)
sample_count=int(os.getenv('PROBE_SAMPLES','4'))
tier=os.getenv('PROBE_TIER','preview')
assert tier in ('preview','resolution')
if tier=='resolution':assert opts and len(opts)<=5
target=root if tier=='preview' and sample_count==4 else root/(tier+'-'+str(sample_count))
if final:
    import hashlib
    sample_count=12 if j in (3,7) else 4
    target=root
    manifest=hashlib.sha256((base/'scene.json').read_bytes()).hexdigest()
    receipt=json.loads((root/'receipts'/(manifest+'.json')).read_text())
    assert receipt['manifest']==manifest and hashlib.sha256((base/'data.bin').read_bytes()).hexdigest()==receipt['data']
target.mkdir(exist_ok=True)
os.environ['WATERSHED_EEVEE_LOOK']='raking'
sys.argv=['blender','--',str(base),'eevee']
# Load the frozen studio up to (but excluding) its single still render.
program,marker,_=reader.read_text().partition('\nfor mode in engines:')
assert marker and program.count('Imported')==1
env={'__file__':str(reader),'__name__':'motion_studio'}
exec(compile(program,str(reader),'exec'),env)
def get(*names):return tuple(env[n] for n in names)
s,cam,sun,bg,M,evening,profile,C,arr,mesh,scalarattr,colorattr=get('s','cam','sun','bg','M','evening','profile','C','arr','mesh','scalarattr','colorattr')
s.render.engine='BLENDER_EEVEE'
s.eevee.taa_render_samples=sample_count
s.eevee.use_raytracing=True
s.render.use_persistent_data=True
s.render.use_motion_blur=False
s.render.image_settings.color_depth='16'
s.render.image_settings.exr_codec='PIZ'
evening.relight(s,sun,bg,profile,M)
def f32(x):return np.ascontiguousarray(x,'f4').ravel()
def field(it,k):
    n,*ref=it['attrs'][k]
    return arr(ref).reshape(-1,n)
def items(kind):
    return list(zip([x for x in M['meshes'] if x['kind']==kind],
        sorted([o for o in s.objects if o.type=='MESH' and (o.name==kind or o.name.startswith(kind+'.'))],key=lambda a:a.name),strict=True))
water,wo=items('water')[0]
wm=wo.active_material
points=field(water,'position').copy()[:,[0,2,1]]
points[:,1]*=-1
uv=field(water,'uv')
faces=arr(water['faces']).reshape(-1,3)
maps={}
for node in wm.node_tree.nodes:
    if node.type!='TEX_IMAGE':continue
    key=Path(node.image.filepath).stem
    tex=bpy.data.images.new('Moving '+key,width=1024,height=1024,alpha=True,float_buffer=True)
    tex.alpha_mode='CHANNEL_PACKED'
    tex.colorspace_settings.name='Non-Color'
    node.image=maps[key]=tex
assert set(maps)=={'wave','optics','incident'}
assert M['waterModel']['waves']=='river-waves/1'
houses=[]
for it,o in items('house'):
    pane=field(it,'pane')
    a=o.data.attributes.new('lit_windows','FLOAT_VECTOR','POINT')
    nt=o.active_material.node_tree
    color=nt.nodes.new('ShaderNodeAttribute')
    color.attribute_name='lit_windows'
    shader=nt.nodes.get('Principled BSDF')
    nt.links.new(color.outputs['Vector'],shader.inputs['Emission Color'])
    shader.inputs['Emission Strength'].default_value=1
    houses.append((o,pane))
def world(x,it):
    w=np.array(it['world']).reshape(4,4).T
    v=x@w[:3,:3].T+w[:3,3]
    return v[:,[0,2,1]]*[1,-1,1]
farms=[(o,it,field(it,'position'),field(it,'canopy'),field(it,'color')[:,:3]) for it,o in items('farm')]
def move(o,v):
    assert len(o.data.vertices)==len(v)
    o.data.vertices.foreach_set('co',f32(v));o.data.update()
land,ground=items('terrain')[0]
if j==1:
    # The chalet atlas is the fully raised pose. The yard and the gauge stay at grade.
    cottage=houses[2][0]
    apron=[(it,o) for it,o in items('stone') if it['world'][12:15:2]==[-15.5,61.5]]
    plinth,= [o for it,o in apron if it['attrs']['position'][2]==3456]
    lip,= [o for it,o in apron if it['attrs']['position'][2]==288]
if j==7:
    logs,gate=next((it,o) for it,o in items('stone') if it['world'][12]==-59 and it['attrs']['position'][2]>10000)
    closed=field(land,'position')
def shadow_sampler(v):
    rise=np.maximum(0,95-v[:,2]);x,y,z=M['sun']
    uv=np.clip((v[:,:2]*[1,-1]+rise[:,None]*[x/y,z/y])*.5+239.5,0,478.999)
    k,l=uv.astype('i4').T
    i=k+l*480
    u,b=(uv.T-[k,l]).astype('f4')
    return lambda a: np.where(rise>0,(1-b)*((1-u)*a[i]+u*a[i+1])+b*((1-u)*a[i+480]+u*a[i+481]),1)
terrain=[(o,shadow_sampler(world(field(it,'position'),it))) for it,o in items('terrain')+items('ranges')]
cloud=bpy.data.objects['Light through cloud']
def load(path):
    with gzip.open(path) as stream:
        m=json.loads(stream.read(struct.unpack('<I',stream.read(4))[0]))
        blob=stream.read()
    assert m['j']==j and m['state']['key']==M['key'] and m['state']['site']==M['plan']['site']
    def a(key,kind='f4'):
        offset,size=m['ranges'][key]
        return np.frombuffer(blob,kind,offset=offset,count=size//np.dtype(kind).itemsize)
    return m,a

def update(m,a):
    cam.matrix_world=C@Matrix(np.array(m['eye']).reshape(4,4).T)
    cam.data.lens=m['proj'][0]*18
    sun.data.energy=m['power']*1.65*profile['key']
    t=1-m['state']['storm']
    assert m['wakeModel']==M['wakeModel']=='reach-wakes/1'
    assert m['waterModel']==M['waterModel'], 'Rail chart or solver changed'
    cloud_fraction=max(0.,min(1.,(m['state']['storm']-.18)/.64))
    sun.data.specular_factor=.115*(1-cloud_fraction**2*(3.-2.*cloud_fraction))
    wm.node_tree.nodes['River roughness'].inputs[0].default_value=.082+.033*m['state']['storm']
    sun.data.color=tuple(np.array(m['sunColor'])*[1,1-.043*t,1-.091*t])
    ret=bpy.data.lights['Valley return']
    ret.energy=profile['returnLight']*(.54+.46*t)
    ret.color=(.72+.28*t,.81+.01*t,1.-.4*t)
    mask=a('sun','f2')[::4].astype('f4')
    cloud.data.attributes['cover'].data.foreach_set('value',f32(.1+.9*mask))
    cloud.data.update()
    for o,shadow in terrain:
        o.data.attributes['sunGap'].data.foreach_set('value',f32(shadow(mask)))
        o.data.update()
    for (o,pane),(warning,lamp) in zip(houses,m['panes'],strict=True):
        rgb=pane[:,0,None]*warning*[2.5,1.25,.25]+pane[:,1,None]*lamp*[.68,.285,.105]
        o.data.attributes['lit_windows'].data.foreach_set('vector',f32(rgb))
        o.data.update()
    for (o,it,xyz,canopy,color),crop in zip(farms,m['crops'],strict=True):
        p=xyz.copy();p[:,1]+=canopy[:,1]*(crop[0]-1)
        x=world(p,it);move(o,x)
        base=evening.field_colours(color,canopy,crop,x[:,:2]*[1,-1],a('depth'))
        o.data.attributes['base'].data.foreach_set('vector',f32(base))
    if j==1:
        lift=m['lifts'][2]
        assert 0<=lift<=1 and abs(lift-min(1,max(0,(m['t']-5.3)*3.6)))<1e-5
        for ob in (cottage,lip,plinth):ob.location.z=lift-1
        plinth.hide_render=lift<=.001
        for node in wm.node_tree.nodes:
            if node.label=='Raised contact':
                node.inputs[1].default_value[2]=node['base_z']+lift-1
    if j==7:
        move(gate,world(a('logs').reshape(-1,3),logs))
        gate.hide_render=m['state']['gate']>=1
        is_open=m['f']>=810
        if getattr(update,'opened',False)!=is_open:
            if is_open:
                _,src=load(root/('fields-'+shape)/'7-810.gz')
                opened=src('terrain').reshape(-1,3)
                assert opened.shape==closed.shape and np.max(np.abs(opened-closed))>.1
            move(ground,world(opened if is_open else closed,land))
            update.opened=is_open
    for key,tex in maps.items():
        p=a(key,'f2').reshape(1024,1024,4)[::-1].astype('f4')
        if key=='wave':p[:,:,[1,2]]=p[:,:,[2,1]]*[-1,1]
        tex.pixels.foreach_set(f32(p));tex.update()
    sample=a('grid').reshape(-1,4)[:len(points)]
    assert np.isfinite(sample).all()
    depth=sample[:,1];flows=sample[:,2:];points[:,2]=sample[:,0]
    triangles=faces[depth[faces].max(axis=1)>M['bankCutoff']]
    g=mesh('water.next',points,triangles)
    g.materials.append(wm)
    g.polygons.foreach_set('use_smooth',np.ones(len(triangles),dtype=bool))
    scalarattr(g,'sunGap',shadow_sampler(points)(mask))
    scalarattr(g,'currentSpeed',np.linalg.norm(flows,axis=1))
    scalarattr(g,'clear',np.exp(-np.maximum(depth,0)*M['palette']['extinction']))
    scalarattr(g,'bankAngle',evening.bank_angle(points,a('heights'),m['eye']))
    colorattr(g,'velocity',np.c_[flows[:,0],-flows[:,1],np.zeros(len(depth))])
    layer=g.uv_layers.new(name='Material',do_init=False)
    layer.uv.foreach_set('vector',f32(uv[triangles.ravel()]))
    old=wo.data;wo.data=g;bpy.data.meshes.remove(old)
    return len(triangles)

print('STUDIO',j,'ready',time.perf_counter()-start,flush=True)
for shape in ((final,) if final else ('wide','tall')):
    files=sorted((root/('fields-'+shape)).glob(shot+'-*.gz'),key=lambda p:int(p.stem.split('-')[1]))
    out=target/('exr-'+shape);out.mkdir(exist_ok=True)
    s.render.resolution_x,s.render.resolution_y=(768,432) if shape=='wide' else (432,768)
    if final or tier=='resolution':
        s.render.resolution_x,s.render.resolution_y=(2560,1440) if shape=='wide' else (1080,1920)
    for path in files:
        dest=out/(path.stem+'.exr')
        if dest.exists() or (opts and path.stem.split('-')[1] not in opts):continue
        if shutil.disk_usage(root).free<4*1024**3:raise OSError('Reserve reached')
        tic=time.perf_counter()
        m,a=load(path)
        if final:
            assert m['ranges']['air'][1]==s.render.resolution_x*s.render.resolution_y*8
            assert m['f']==int(path.stem.split('-')[1])
        faces_used=update(m,a)
        prepared=time.perf_counter()
        s.render.filepath=str(dest.with_suffix('.part.exr'))
        status=bpy.ops.render.render(write_still=True)
        if 'FINISHED' not in status:raise RuntimeError(status)
        os.replace(s.render.filepath,dest)
        end=time.perf_counter()
        record=dict(shape=shape,j=j,f=m['f'],samples=sample_count,faces=faces_used,step=m['state']['step'],gate=m['state']['gate'],
            update=prepared-tic,render=end-prepared,seconds=end-tic,bytes=dest.stat().st_size)
        print('FRAME',record,flush=True)
        with (target/'timings.jsonl').open('a') as log:log.write(json.dumps(record)+'\n')
