"""Import one validated scene exactly once and measure both Blender engines."""
from mathutils import Vector, Matrix
from bpy_extras.object_utils import world_to_camera_view
import json
import math
import os
import sys
import time
from pathlib import Path
import bpy
import numpy as np
started = time.perf_counter()
sys.path.insert(0, str(Path(__file__).resolve().parent))
from contract import validate, read_array  # noqa: E402
scene = bpy.context.scene
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
folder, *engines = sys.argv[sys.argv.index('--')+1:]
look = os.environ.get('WATERSHED_EEVEE_LOOK')
if look:
    if engines != ['eevee']:
        raise ValueError('EEVEE materials require an EEVEE-only invocation')
    import evening
    profile = evening.LOOKS[look]
os.chdir(folder)
M = json.load(open("scene.json"))
validate(M, Path('.'))
width, height = M['frame']['width'], M['frame']['height']
s = scene
s.render.engine = "CYCLES"
s.cycles.device = 'GPU'
s.cycles.samples = 24
s.cycles.use_adaptive_sampling = False
s.cycles.use_denoising = True
s.cycles.max_bounces = 6
s.cycles.diffuse_bounces = 2
s.cycles.glossy_bounces = 3
s.cycles.transparent_max_bounces = 12
s.cycles.sample_clamp_indirect = 4
s.render.resolution_x = width
s.render.resolution_y = height
s.render.resolution_percentage = 100
im = s.render.image_settings
im.media_type = 'MULTI_LAYER_IMAGE'
im.file_format = 'OPEN_EXR_MULTILAYER'
s.render.image_settings.color_depth = '32'
s.render.image_settings.exr_codec = 'ZIP'
s.view_settings.view_transform = 'Standard'
def arr(key): return read_array(key, Path("data.bin"))


def attach(obj):
    s.collection.objects.link(obj)
    return obj


def transform(v):
    x, y, z = v
    return Vector((x, -z, y))


C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
cam = attach(bpy.data.objects.new('Cut IV', bpy.data.cameras.new('35mm')))
s.camera = cam
cam.matrix_world = C@Matrix(np.array(M['eye']).reshape(4, 4).T)
cam.data.sensor_fit = 'HORIZONTAL'
cam.data.sensor_width = 36
cam.data.lens = 18*M['proj'][0]
cam.data.clip_start = M['near']
cam.data.clip_end = M['far']
bpy.context.view_layer.update()
sun = attach(bpy.data.objects.new('Key', bpy.data.lights.new('Key', 'SUN')))
sun.rotation_euler = (-transform(M['sun'])).to_track_quat('-Z', 'Y').to_euler()
s.world = bpy.data.worlds.new("Skylight")
s.world.use_nodes = True
bg = s.world.node_tree.nodes.get('Background')


def mesh(name, vs, fs):
    g = bpy.data.meshes.new(name)
    g.vertices.add(len(vs))
    g.vertices.foreach_set('co', np.ascontiguousarray(vs, 'f4').ravel())
    g.loops.add(fs.size)
    g.loops.foreach_set('vertex_index', np.ascontiguousarray(fs, 'i4').ravel())
    g.polygons.add(len(fs))
    g.polygons.foreach_set('loop_start', np.arange(0, fs.size, 3, dtype='i4'))
    g.update()
    return g


def colorattr(g, k, c):
    a = g.attributes.new(k, 'FLOAT_VECTOR', 'POINT')
    a.data.foreach_set('vector', np.ascontiguousarray(c, 'f4').ravel())


def scalarattr(g, k, c):
    a = g.attributes.new(k, 'FLOAT', 'POINT')
    a.data.foreach_set('value', np.ascontiguousarray(c, 'f4').ravel())


def make(k):
    m = bpy.data.materials.new(k)
    m.use_nodes = True
    nt = m.node_tree
    bs = nt.nodes.get("Principled BSDF")
    bs.inputs['Roughness'].default_value = .86
    bs.inputs['Base Color'].default_value = (
        *{'house': (.64, .52, .38), 'tree': (.21, .23, .20), 'water': (.069, .209, .28)}.get(k, (.55, .52, .47)), 1)
    return m, nt, bs


def attr(nt, key):
    a = nt.nodes.new('ShaderNodeAttribute')
    a.attribute_name = key
    return a.outputs


def tex(nt, key, non=False):
    i = nt.nodes.new('ShaderNodeTexImage')
    i.image = bpy.data.images.load(os.path.abspath(key+'.png'), check_existing=True)
    if non:
        i.image.colorspace_settings.name = 'Non-Color'
    i.extension = 'EXTEND'
    return i


def calc(nt, op, a, b):
    node = nt.nodes.new('ShaderNodeMath')
    node.operation = op
    for sock, val in zip(node.inputs, (a, b)):
        if isinstance(val, (int, float)):
            sock.default_value = val
        else:
            nt.links.new(val, sock)
    return node.outputs[0]


# Convert the evaluated Three lighting to a path tracing rig.
# One scale and one white balance across all locations.
light = M['lighting']
sun.data.energy = light['power']*1.65
# Use a compact source for raking light without blurring away narrow shelves.
sun.data.angle = math.radians(light.get('diameterDegrees', 4.2))
sun.data.color = light['color']
bg.inputs[0].default_value = (*(.5*np.array(light['sky'])+np.array([.07, .16, .34])), 1)
bg.inputs[1].default_value = light['fill']*.49
# Reconstruct the moving patch of sunlight with a translucent shadow caster
# above the land. Sample the original cloud map at the Cut IV phase.


def cloudmask():
    mask = M['sunMask']
    size = mask['size']
    span = mask['span']
    axis = ((np.arange(size)+.5)/size-.5)*span
    x, z = np.meshgrid(axis, axis)
    cover = np.fromfile(mask['file'], 'f2').reshape(size, size, 4)[:, :, 0].astype('f4')
    assert np.isfinite(cover).all() and 0 <= cover.min() <= cover.max() <= 1
    trans = .10+.90*cover
    vs = np.stack([x, -z, x*0+mask['y']], axis=-1).reshape(-1, 3)
    ix = np.arange(size*size).reshape(size, size)[:-1, :-1].ravel()
    f = np.concatenate([ix[:, None]+tri for tri in [[0, size, 1], [1, size, size+1]]])
    g = mesh('High cloud', vs, f)
    scalarattr(g, 'cover', trans)
    o = attach(bpy.data.objects.new('Light through cloud', g))
    o.visible_camera = o.visible_diffuse = o.visible_glossy = o.visible_transmission = False
    m, nt, bs = make('Cloud filter')
    g.materials.append(m)
    tr = nt.nodes.new('ShaderNodeBsdfTransparent')
    nt.links.new(attr(nt, 'cover')['Fac'], tr.inputs[0])
    nt.links.new(tr.outputs[0], nt.nodes.get('Material Output').inputs[0])


cloudmask()


def shade(it, nt, bs, leaves, g, v):
    k = it["kind"]
    def node(t): return nt.nodes.new('ShaderNode'+t)
    def link(x, y): nt.links.new(x, y)
    if k in ['terrain', 'ranges', 'water']:
        uv = node('UVMap')
        uv.uv_map = 'Material'

        def channel(key):
            im = node('TexImage')
            data = it['maps'] if k == 'water' else it['surface']['channels']
            path = data[key]
            im.image = bpy.data.images.load(os.path.abspath(path))
            im.image.alpha_mode = 'CHANNEL_PACKED'
            im.image.colorspace_settings.name = 'Non-Color'
            im.interpolation = 'Linear'
            im.extension = 'EXTEND'
            link(uv.outputs['UV'], im.inputs[0])
            return im
    if k in ['terrain', 'ranges']:
        color = channel('base')
        normal = channel('normal')
        link(color.outputs[0], bs.inputs['Base Color'])
        unit = node('VectorMath')
        unit.operation = 'NORMALIZE'
        link(normal.outputs[0], unit.inputs[0])
        link(unit.outputs[0], bs.inputs['Normal'])
        link(normal.outputs['Alpha'], bs.inputs['Roughness'])
        bs.inputs['Specular IOR Level'].default_value = .18
        if look and (k=='terrain' or profile.get('continuous')):
            evening.rock_light(nt,bs,color.outputs[0],profile,M)
            if profile.get('bank'):
                evening.wet_bank(nt,bs,color.outputs[0],normal.outputs['Alpha'],g,scalarattr,v,arr(M['wet']),profile)
    elif k == 'water':
        bs.inputs['IOR'].default_value = M['optics']['indexSquared']**-.5
        # Use the same material fields on both landscapes. The web shader
        # evaluates river colour, foam, wave slopes and wet edge coverage.
        optics = channel('optics')
        wave = channel('wave')
        link(wave.outputs['Alpha'], bs.inputs['Alpha'])
        foam = optics.outputs['Alpha']
        bs.inputs['Roughness'].default_value = .115 if M.get('recipe') else .175
        bs.inputs['Specular IOR Level'].default_value = .26
        # Convert single-scattering RGB into a tint for both transmission and
        # diffuse. Keep the same radiometric conversion for every water body.
        root = node('Gamma')
        root.inputs[1].default_value = .5
        link(optics.outputs[0], root.inputs[0])
        foamMix = node('MixRGB')
        foamMix.inputs[2].default_value = (.71, .866, .888, 1)
        link(foam, foamMix.inputs[0])
        link(root.outputs[0], foamMix.inputs[1])
        link(foamMix.outputs[0], bs.inputs['Base Color'])
        transmission = .61
        if M.get('recipe'):
            # Approximate normal-incidence attenuation at the same depth the
            # game uses, keeping tint and foam from the evaluated shader.
            transmission = attr(nt, 'clear')['Fac']
        link(calc(nt, 'MULTIPLY', transmission, calc(nt, 'SUBTRACT', 1., foam)), bs.inputs['Transmission Weight'])
        unit = node('VectorMath')
        unit.operation = 'NORMALIZE'
        link(wave.outputs[0], unit.inputs[0])
        link(unit.outputs[0], bs.inputs['Normal'])
        if M.get("waterModel"):
            import evening as transport
            transport.material(nt, bs, M, 'raking', wave, optics, None, None, channel("incident"), raster=bool(look))
        elif look:
            evening.material(nt, bs, M, look, wave, optics, attr(nt,'clear')['Fac'], attr(nt,'currentSpeed')['Fac'])
    elif k in ('tree', 'stone', 'grass', 'farm', 'house'):
        rgb = attr(nt, 'base')['Color']
        if k == 'tree':
            mult = node('MixRGB')
            mult.blend_type = 'MULTIPLY'
            mult.inputs[0].default_value = .65
            link(rgb, mult.inputs[1])
            link(leaves.outputs[0], mult.inputs[2])
            rgb = mult.outputs[0]
            bs.inputs['Subsurface Weight'].default_value = 0
        link(rgb, bs.inputs['Base Color'])


# Home anchors can project thousands of pixels offscreen in summit views.
# Also check points in the actual framing against the source projection.
errors = []
landmarks = []
source_camera = np.array(M['eye']).reshape(4, 4).T
source_projection = np.array(M['proj']).reshape(4, 4).T
for i, it in enumerate(M['meshes']):
    k = it['kind']
    attrs = it['attrs']

    def field(n):
        size, *part = attrs[n]
        return arr(part).reshape(-1, size)
    v = field('position').copy()
    f = arr(it['faces']).reshape(-1, 3) if 'faces' in it else np.arange(len(v)).reshape(-1, 3)
    if k == 'water':
        e = it['evaluated']
        assert e['count'] == len(v) and e['layout'] == 'height,offset,flowX,flowZ'
        sample = np.fromfile(e['file'], 'f4').reshape(-1, 4)[:len(v)]
        v[:, 1], depth, flows = sample[:, 0], sample[:, 1], sample[:, 2:]
        f = f[depth[f].max(axis=1) > M['bankCutoff']]
    if k == 'farm' and 'crop' in it:
        v[:, 1] += field('canopy')[:, 1]*(it['crop'][0]-1)
    w = np.array(it['world']).reshape(4, 4).T
    if k == 'house':
        p = world_to_camera_view(s, cam, transform(w[:3, 3]))
        ref = np.array(it['projected'])[:2]*.5+.5
        error = np.linalg.norm((np.array(p[:2])-ref)*[width, height])
        errors.append(float(error))
        assert error < .01*max(1, np.abs(it['projected'][:2]).max())
    if 'mats' in it:
        mats = w@arr(it['mats']).reshape(-1, 4, 4).transpose(0, 2, 1)
        v = ((v@mats[:, :3, :3].transpose(0, 2, 1))+mats[:, None, :3, 3]).reshape(-1, 3)
        cnt = it['instances']
        nv = len(v)//cnt
        f = (f[None]+np.arange(cnt)[:, None, None]*nv).reshape(-1, 3)
    else:
        v = v@w[:3, :3].T+w[:3, 3]
    v = v[:, [0, 2, 1]]
    v[:, 1] *= -1
    g = mesh(k, v, f)
    o = attach(bpy.data.objects.new(k, g))
    if k == 'grass':
        o.visible_shadow = False
    o.pass_index = {'terrain': 1, 'ranges': 1, 'house': 2, 'water': 3}.get(k, 4)
    m, nt, bs = make(k)
    g.materials.append(m)
    if look and 'daylight' in profile and (k in ('terrain','water') or (k=='ranges' and profile.get('continuous'))):
        scalarattr(g, 'sunGap', evening.cloud_gap(v,M))
        if k in ('terrain','ranges'):
            bed=M.get('bed',M['heights']) if profile.get('continuous') else M['heights']
            heights=arr(bed)
            shelter=evening.skylight(v,heights)
            if profile.get('continuous'):
                shelter*=evening.border(v[:,:2],int(math.sqrt(len(heights))))
            scalarattr(g,'shelter',shelter)
            if 'bounceFloor' in profile:
                floor=np.clip((30.-v[:,2])/25.,0.,1.)
                scalarattr(g,'valleyFill',floor*profile['bounceFloor']/profile['bounce'])
    if k == "water":
        m.use_raytrace_refraction = True
        if look:
            scalarattr(g, 'currentSpeed', np.linalg.norm(flows, axis=1))
            if 'horizon' in profile:
                scalarattr(g, 'bankAngle', evening.bank_angle(v,arr(M['heights']),M['eye']))
                colorattr(g, 'velocity', np.c_[flows[:,0],-flows[:,1],np.zeros(len(v))])
        if look or M.get('recipe'):
            scalarattr(g, 'clear', np.exp(-np.maximum(depth, 0)*M['palette']['extinction']))
    if k in ['terrain', 'ranges', 'water']:
        g.polygons.foreach_set('use_smooth', np.ones(len(f), dtype=bool))
        if k != 'water':
            normals = field('normal')[:, [0, 2, 1]].copy()
            normals[:, 1] *= -1
            g.normals_split_custom_set_from_vertices(normals.tolist())
    if k in ['terrain', 'ranges']:
        # Preserve winding and per-corner attributes. Check every imported
        # vertex and loop against the source arrays after world conversion.
        loops = np.empty(f.size, dtype='i4')
        g.loops.foreach_get('vertex_index', loops)
        assert np.array_equal(loops, f.ravel())
        co = np.empty(v.size, dtype='f4')
        g.vertices.foreach_get('co', co)
        delta = np.abs(co.reshape(-1, 3)-v).max()
        assert delta < 1e-4
        world = co.reshape(-1, 3)[::197]
        xyz = world[:, [0, 2, 1]]*[1, 1, -1]
        clip = np.c_[xyz, np.ones(len(world))]@(source_projection@np.linalg.inv(source_camera)).T
        for pt, q in zip(world, clip):
            if q[3] > 0 and np.all(np.abs(q[:2]) < q[3]):
                expected = .5+.5*q[:2]/q[3]
                actual = world_to_camera_view(s, cam, Vector(pt))[:2]
                landmarks.append(np.linalg.norm((expected-actual)*[width, height]))
        print(k, 'max coordinate error', delta, 'all loop indices match')
        desc = it['surface']
        uv = arr(desc['uv']).reshape(-1, 2).copy()
        assert len(uv) == len(g.loops)
        # Lookup inside texel centres. Prevent bilinear sampling from a neighbour.
        sz = desc['size']
        uv = (np.floor(uv*sz)+.5)/sz
        uv[:, 1] = 1-uv[:, 1]
        layer = g.uv_layers.new(name='Material', do_init=False)
        layer.uv.foreach_set("vector", np.ascontiguousarray(uv, 'f4').ravel())
    if k == 'tree':
        uv = field('uv').copy()
        uv[:, 1] = 1-uv[:, 1]
        colorattr(g, 'UV3', np.tile(np.c_[uv, np.zeros(len(uv))], (cnt, 1)))
        img = tex(nt, 'leaf', True)
        nt.links.new(attr(nt, 'UV3')['Vector'], img.inputs[0])
        nt.links.new(calc(nt, 'GREATER_THAN', img.outputs['Alpha'], it['alphaTest']), bs.inputs['Alpha'])
    if k == 'water':
        layer = g.uv_layers.new(name='Material', do_init=False)
        layer.uv.foreach_set('vector', np.ascontiguousarray(field('uv')[f.ravel()], 'f4').ravel())

    if 'colors' in it:
        colors = np.repeat(arr(it['colors']).reshape(-1, 3), nv, axis=0)
        if 'color' in attrs:
            colors = colors*np.tile(field('color')[:, :3], (cnt, 1))
        colorattr(g, 'base', colors)
    elif 'color' in attrs:
        base = field('color')[:, :3]
        if look and profile.get('fieldState') and k=='farm' and 'crop' in it:
            base = evening.field_colours(base, field('canopy'), it['crop'], v[:,:2]*[1.,-1.], arr(M['depth']))
        colorattr(g, 'base', base)
    shade(it, nt, bs, img if k == 'tree' else None, g, v)
    if look and profile.get('joinery'):
        evening.dry_material(g,it,field,nt,bs,scalarattr,colorattr,profile,M)
        if k=='water' and 'contact' in profile:
            evening.contact(nt,bs,M,arr,profile)
    print('built', k, len(v), len(f), flush=True)
print('Home pixel errors', errors, flush=True)
print('Framed vertices', len(landmarks), 'max pixel error', max(landmarks, default=None), flush=True)
assert len(errors) == (0 if M.get("provenance",{}).get("kind")=="natural-warmup/1" else 5) and landmarks and max(landmarks) < .01

bpy.context.view_layer.update()
print('Imported', M['shot'], time.perf_counter()-started, flush=True)
load_time = time.perf_counter()-started
for mode in engines:
    water_v2 = M.get('waterModel', {}).get('id') == 'reach-optics/2'
    if mode in ('cycles', 'direct'):
        # This high sun provides diffuse shape and cast shadows. The visible
        # sun at the game's lower elevation is already in the directional
        # reflection map. Leave real sky, objects and window reflections on.
        if water_v2:
            sun.visible_glossy = False
            # Cycles still samples the finite key on transmissive paths.
            # An overcast sky is an extended light, not a second compact
            # solar disc. Scatter its energy as the real cloud front arrives.
            cloud=max(0.,min(1.,(M['storm']-.18)/.64))
            veil=cloud*cloud*(3.-2.*cloud)
            sun.data.angle = math.radians(light.get('diameterDegrees',.65)+veil*61.)
            sun.data.color = tuple((1.-veil)*np.array(light['color'])+veil*np.array([.78,.82,.89]))
        # A diagnostic using exactly the same package. Keep sky, glossy,
        # transmission, samples, camera and denoising unchanged.
        s.cycles.diffuse_bounces = 0 if mode == 'direct' else 2
        p = bpy.context.preferences.addons['cycles'].preferences
        p.compute_device_type = 'METAL'
        p.refresh_devices()
        devices = []
        for dev in p.devices:
            dev.use = dev.type == 'METAL'
            if dev.use:
                devices.append(dev.name)
        if not devices:
            raise RuntimeError('Cycles Metal device unavailable')
        s.render.engine = 'CYCLES'
        samples = s.cycles.samples
        backend = 'METAL'
        device = ', '.join(devices)
    elif mode == 'eevee':
        s.render.engine = 'BLENDER_EEVEE'
        s.eevee.taa_render_samples = 32
        s.eevee.use_raytracing = True
        if look:
            evening.relight(s,sun,bg,profile,M)
        if water_v2:
            # Leave a small reflected key for clear-sky glints. Remove it
            # smoothly as direct sunlight disappears in a storm.
            cloud=max(0.,min(1.,(M['storm']-.18)/.64))
            sun.data.specular_factor = .115*(1.-cloud*cloud*(3.-2.*cloud))
        samples = s.eevee.taa_render_samples
        import gpu
        gpu.init()
        backend = gpu.platform.backend_type_get()
        device = gpu.platform.renderer_get()
    else:
        raise ValueError(mode)
    s.render.filepath = os.path.abspath(mode+'.exr')
    print('Rendering', mode, backend, device, flush=True)
    load = os.getloadavg()
    begin = time.perf_counter()
    status = bpy.ops.render.render(write_still=True)
    elapsed = time.perf_counter()-begin
    if 'FINISHED' not in status or not Path(mode+'.exr').is_file():
        raise RuntimeError(status)
    timing = dict(mode=mode, diffuseBounces=None if mode == 'eevee' else s.cycles.diffuse_bounces, device=device, backend=backend, samples=samples, version=bpy.app.version_string,
                  width=width, height=height, prepare=load_time, renderWithWrite=elapsed, load=load)
    if look:
        timing.update(look=look, settings=profile)
    if water_v2:
        timing['waterModel']=M['waterModel']['id']
        timing['glossyKey']=False if mode!='eevee' else sun.data.specular_factor
        timing['keyDiameter']=math.degrees(sun.data.angle)
    Path(mode+'.json').write_text(json.dumps(timing, indent=2))
    print(timing, flush=True)
