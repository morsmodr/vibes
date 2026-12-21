"""Opt-in EEVEE material studies using only evaluated Watershed scene fields."""
import math
import numpy as np
import bpy

LOOKS = {
    'reach': dict(gamma=.84, scatter=.17, mirror=.94, width=275, spark=5.3,
                  transmission=.62, rough=.12, spec=.39, chop=1.19, white=1.18,
                  horizon=.9, depth=.72, fine=.047),
    'flood': dict(gamma=.79, scatter=.15, mirror=.75, width=208, spark=4.2,
                  transmission=.42, rough=.15, spec=.38, chop=1.48, white=1.43,
                  horizon=.81, depth=.62, fine=.086),
    'opal': dict(gamma=.74, scatter=.21, mirror=.42, width=150, spark=3.2,
                 transmission=.48, rough=.15, spec=.35, chop=1.22, white=1.3),
    'glass': dict(gamma=.86, scatter=.13, mirror=.7, width=260, spark=6.,
                  transmission=.76, rough=.105, spec=.48, chop=.94, white=1.05),
}

def bank_angle(v, heights, eye):
    """Projected slope of the highest near bank in the reflected azimuth.
    Coordinates use Blender space, with gameplay rows toward negative Y.
    Bilinear sampling keeps the horizon continuous through a camera orbit.
    """
    n = int(math.sqrt(len(heights)))
    field = heights.reshape(n,n)
    xy = v[:,:2] * [1.,-1.]
    ray = xy - np.array(eye[12:15:2])
    ray /= np.maximum(.01, np.linalg.norm(ray, axis=1,keepdims=True))
    horizon = np.full(len(v), -.25)
    for distance in (1.5,3.,5.,8.,13.,20.,30.,44.):
        uv = np.clip(xy + (n-1)/2 + distance*ray, 0, n-1.001)
        i,j = uv.astype('i4').T
        u,w = uv.T - [i,j]
        h = (1-w)*((1-u)*field[j,i]+u*field[j,i+1])+w*((1-u)*field[j+1,i]+u*field[j+1,i+1])
        horizon=np.maximum(horizon,(h-v[:,2])/distance)
    return np.minimum(.95,horizon/np.sqrt(1+horizon*horizon))

def material(nt, bs, M, look, wave, optics, clear, speed, incident=None, raster=False):
    options = LOOKS[look]
    def input_(value, port):
        if isinstance(value,(int,float,tuple)):
            port.default_value = value
        else:
            nt.links.new(value,port)
    def op(kind, operation, *args, index=0):
        node=nt.nodes.new('ShaderNode'+kind)
        if operation:
            node.operation=operation
        for v,port in zip(args,node.inputs):
            input_(v,port)
        return node.outputs[index]
    def scale(v, amount):
        node=nt.nodes.new('ShaderNodeVectorMath')
        node.operation='SCALE'
        input_(v,node.inputs[0])
        input_(amount,node.inputs['Scale'])
        return node.outputs[0]
    def add(a,b): return op('Math','ADD',a,b)
    def mul(a,b): return op('Math','MULTIPLY',a,b)
    def inv(a): return op('Math','SUBTRACT',1.,a)
    def sat(a): return op('Math','MINIMUM',op('Math','MAXIMUM',a,0.),1.)
    def mix(k,a,b): return op('MixRGB',None,k,a,b)
    def dot(a,b): return op('VectorMath','DOT_PRODUCT',a,b,index=1)
    def power(x,p): return op('Math','POWER',sat(x),p)
    def sumrgb(a,b): return op('VectorMath','ADD',a,b)
    def write(key,value):
        port = bs.inputs[key]
        for link in list(port.links): nt.links.remove(link)
        input_(value,port)

    if incident is not None and M['waterModel']['id']=='reach-optics/2':
        # The surface is an interface. Separate the filtering of the bed
        # from diffuse particles and the sky reflected at the surface.
        foam = sat(optics.outputs['Alpha'])
        clear = sat(incident.outputs['Alpha'])
        if raster:
            # For the thin-film part of the reach the ground already carries
            # most transmitted light. Fade the second interface using the same
            # transmittance and foam that WebGPU samples. Dense whitewater
            # still scatters light even where a moving sheet is very shallow.
            thin=sat(mul(2.25,add(clear,-.34)))
            weight=mul(mul(thin,thin),add(3.,mul(-2.,thin)))
            see_through=mul(weight,mul(inv(foam),power(clear,.60)))
            write('Alpha',mul(wave.outputs['Alpha'],inv(see_through)))
        body = optics.outputs[0]
        bed = mix(clear,(.46,.71,.66,1.),(.96,.985,.96,1.))
        # Keep a neutral interface in thin water. Tinting both lobes with
        # the deep pigment turned the entire river into opaque blue paint.
        tint = mix(power(clear,2.6),scale(body,.50),bed)
        scatter = scale(body,mul(.40,inv(clear)))
        direct = scale(incident.outputs[0],.90)
        # A view-specific environment cannot be a light source for the
        # banks. Limit it to camera paths. Local reflections remain traced.
        primary = nt.nodes.new('ShaderNodeLightPath').outputs['Is Camera Ray']
        write('Base Color',mix(foam,tint,(.65,.76,.77,1.)))
        write('Emission Color',scale(sumrgb(scatter,direct),inv(foam)))
        write('Emission Strength',primary)
        write('Specular IOR Level',.41)
        write('Transmission Weight',mul(power(clear,.74),inv(foam)))
        rough=add(.082+.033*M['storm'],mul(.38,foam))
        rough.node.name='River roughness'
        write('Roughness',rough)
        return options

    if incident is not None:
        # The exported slopes already include current, chop, rain and wind.
        # Use the game's refracted ray length, not interpolated vertex depth.
        # Keep ray traced refraction and local objects. Reduce the native
        # solar highlight to avoid reflecting the elevated key twice.
        foam = sat(mul(options['white'], optics.outputs['Alpha']))
        clear = sat(incident.outputs['Alpha'])
        tint = op('Gamma', None, optics.outputs[0], options['gamma'])
        scattered = scale(tint, mul(.255,inv(clear)))
        reflected = scale(incident.outputs[0], .92)
        write('Emission Color',scale(sumrgb(scattered,reflected),inv(foam)))
        write('Emission Strength',1.)
        write('Base Color',mix(foam,scale(tint,.62),(.76,.85,.86,1.)))
        write('Specular IOR Level',.34-.19*M['storm'])
        write('Roughness',add(.104+.035*M['storm'],mul(.35,foam)))
        write('Transmission Weight',mul(.83,mul(clear,inv(foam))))
        return options

    # The packed normals already include the signed flow, rain and wind
    # phases. Keep the animation in the game rather than scrolling a second map.
    n=op('VectorMath','NORMALIZE',op('VectorMath','MULTIPLY',wave.outputs[0],
         (options['chop'],options['chop'],1.)))
    geo=nt.nodes.new('ShaderNodeNewGeometry')
    incoming=geo.outputs['Incoming']
    if 'fine' in options:
        # Sub-texel facets in physical space. Move with two crossfaded
        # advection phases from the signed worker current, never in screen UVs.
        vel=nt.nodes.new('ShaderNodeAttribute')
        vel.attribute_name='velocity'
        def slope(t):
            node=nt.nodes.new('ShaderNodeTexNoise')
            node.inputs['Scale'].default_value=4.3
            node.inputs['Detail'].default_value=1.5
            pos=sumrgb(geo.outputs['Position'],scale(vel.outputs['Vector'],(0.5-t)*1.92))
            input_(pos,node.inputs['Vector'])
            return op('VectorMath','SUBTRACT',node.outputs['Color'],(.5,.5,.5))
        phase=M['clock']*.53%1
        small=mix(abs(phase*2-1),slope(phase),slope((phase+.5)%1))
        n=op('VectorMath','NORMALIZE',sumrgb(n,scale(small,mul(options['fine'],add(.26,speed)))))

    reflected=op('VectorMath','REFLECT',scale(incoming,-1.),n)
    fresnel=add(.02,mul(.98,power(inv(sat(dot(incoming,n))),5.)))
    solar=M['elevation']
    az=M['bearing']
    direction=(math.sin(az)*math.cos(solar), math.cos(az)*math.cos(solar), math.sin(solar))
    solarDot=dot(direction,reflected)
    height=sat(dot((0,0,1),reflected))
    # Use the same convention as the live sky, which has a low visible sun
    # and an elevated direct key with the same bearing.
    storm=M['storm']
    day=(1.-storm)*(.8+.2*M['clearing'])
    warm=(1.79,1.06,.365)
    glint=mul(options['spark']*day,power(solarDot, options['width']))
    tail=mul(.24*day,mul(speed,power(solarDot,16.)))
    light=scale(warm,add(glint,tail))
    sky=mix(sat(mul(height,2.5)),(.81,.87,.96,1.),(.21,.39,.65,1.))
    if 'aureole' in options:
        # The sky reflects an area of warm haze around the visible disc.
        halo=mul(options['aureole']*day,power(solarDot,15.))
        sky=sumrgb(scale(sky,1-.58*storm),scale(warm,halo))
        light=scale(light,1-storm)
    mirror=scale(sky,mul(options['mirror'],fresnel))
    if 'horizon' in options:
        angle=nt.nodes.new('ShaderNodeAttribute')
        angle.attribute_name='bankAngle'
        visible=sat(add(.42,mul(5.2,op('Math','SUBTRACT',height,angle.outputs['Fac']))))
        strength=mix(visible,(.046,.041,.035,1.),(1.,1.,1.,1.))
        mirror=op('VectorMath','MULTIPLY',mirror,strength)
        light=scale(light,add(1-options['horizon'],mul(options['horizon'],visible)))
    if 'daylight' in options:
        gap=nt.nodes.new('ShaderNodeAttribute')
        gap.attribute_name='sunGap'
        k=options['daylight']
        light=scale(light,add(1-k,mul(k,gap.outputs['Fac'])))
    foam=sat(mul(options['white'],optics.outputs['Alpha']))
    pigment=op('Gamma',None,optics.outputs[0],options['gamma'])
    scatter=scale(pigment,mul(options['scatter'],inv(clear)))
    reflectedColor=sumrgb(mirror,scale(light,add(.16,mul(1.6,fresnel))))
    if 'depth' in options:
        pigment=scale(pigment,options['depth'])
    write('Base Color',mix(foam,pigment,(.71,.866,.888,1.)))
    write('Normal',n)
    write('Emission Color',sumrgb(scatter,scale(reflectedColor,inv(foam))))
    write('Emission Strength',1.)
    write('Specular IOR Level',options['spec'])
    write('Transmission Weight',mul(options['transmission'],mul(clear,inv(foam))))
    write('Roughness',add(options['rough'],mul(.35,foam)))
    return options


# One direction and one exposure across the study. Both options are derived
# from the same warm key and sky rather than from per-view color corrections.
LOOKS['amber'] = dict(LOOKS['reach'], key=1.14, angular=1.35, fill=1.16,
                      sky=(.89,.98,1.09), daylight=.82, bounce=.14,
                      scatter=.13, depth=.69, white=1.16, spec=.36)
LOOKS['pearl'] = dict(LOOKS['reach'], key=1.04, angular=1.0, fill=1.37,
                      sky=(1.,1.01,1.04), daylight=.68, bounce=.23,
                      rough=.14, spec=.4, depth=.73, spark=4.9)


def relight(scene, sun, background, params, m):
    if 'key' not in params:
        return
    # Retain the camera, sun bearing, overcast phase and mask from the export.
    # Shorter GI rays keep contact with the actual foreground ridges and banks.
    sun.data.energy *= params['key']
    sun.data.angle = math.radians(params['angular'])
    sun.data.use_shadow_jitter = True
    t = 1.-m['storm']
    sun.data.color = tuple(np.array(sun.data.color)*[1., 1.-.043*t, 1.-.091*t])
    background.inputs['Strength'].default_value *= params['fill']
    rgb = np.array(background.inputs['Color'].default_value[:3])
    background.inputs['Color'].default_value = (*list(rgb*np.array(params['sky'])),1.)
    if params.get('returnLight'):
        # Suppress the duplicate sun glint from the steeper terrain key.
        sun.data.specular_factor=.06+.18*t
        # A broad diffuse sky source models light returned from the open
        # valley. Match its colour to the sky in rain and ground in sun.
        sky=bpy.data.lights.new('Valley return','SUN')
        sky.energy=params['returnLight']*(.54+.46*t)
        sky.angle=math.radians(72)
        sky.specular_factor=0.
        sky.color=(.72+.28*t,.81+.01*t,1.-.4*t)
        sky.use_shadow_jitter=True
        source=bpy.data.objects.new('Valley return',sky)
        scene.collection.objects.link(source)
        from mathutils import Vector
        source.rotation_euler=Vector((-.48,.65,-.78)).to_track_quat('-Z','Y').to_euler()
    if 'contact' in params:
        sun.data.specular_factor=.06+.18*t
    ee = scene.eevee
    ee.shadow_ray_count = params.get('shadowRays',3)
    ee.use_fast_gi = True
    ee.fast_gi_method = 'GLOBAL_ILLUMINATION'
    ee.fast_gi_resolution = '2'
    ee.fast_gi_ray_count = 3
    ee.fast_gi_step_count = 12
    ee.fast_gi_quality = .58
    ee.fast_gi_distance = 17.
    ee.fast_gi_thickness_near = .18
    tracing = ee.ray_tracing_options
    tracing.screen_trace_quality = .6
    tracing.screen_trace_thickness = .18
    tracing.resolution_scale = '1'
    tracing.trace_max_roughness = .48
    tracing.use_denoise = True
    tracing.denoise_temporal = False


def cloud_gap(xyz, m):
    # Blender XYZ -> gameplay X,-Y,Z. Intersect the same cloud layer that
    # casts the light on the terrain. Vertices above the layer see the sun.
    mask=m['sunMask']
    size=mask['size']
    layer=np.fromfile(mask['file'],'f2').reshape(size,size,4)[:,:,0].astype('f4')
    rise=np.maximum(0,mask['y']-xyz[:,2])
    dx,dy,dz=m['sun']
    xz=xyz[:,:2]*[1.,-1.]+rise[:,None]*[dx/dy,dz/dy]
    xy=np.clip((xz/mask['span']+.5)*size-.5,0,size-1.001)
    i,j=xy.astype('i4').T
    u,w=xy.T-[i,j]
    a=(1-u)*layer[j,i]+u*layer[j,i+1]
    b=(1-u)*layer[j+1,i]+u*layer[j+1,i+1]
    return np.where(rise>0,(1-w)*a+w*b,1.)


def skylight(v, heights):
    # Fraction of the local hemisphere occupied by nearby land. A
    # hillside receives a little of the colour of opposing sunlit slopes.
    n=int(math.sqrt(len(heights)))
    grid=heights.reshape(n,n)
    xy=v[:,:2]*[1.,-1.]+(n-1)*.5
    block=np.zeros(len(v))
    for a in np.arange(8)*math.pi/4:
        top=np.zeros(len(v))
        for r in (2.5,6.,14.,28.):
            x,y=np.clip(np.rint(xy+[math.cos(a)*r, math.sin(a)*r]),0,n-1).astype('i4').T
            top=np.maximum(top,(grid[y,x]-v[:,2]-.3)/r)
        block+=top*top/(1+top*top)
    return np.minimum(1.,block/8)


def rock_light(nt, bs, source, params, m):
    # Approximate a short-range, single return from the shared soil palette.
    # Modulate the local albedo so a dark fissure remains dark in bounced light.
    if 'bounce' not in params:
        return
    shelter=nt.nodes.new('ShaderNodeAttribute')
    shelter.attribute_name='shelter'
    gap=nt.nodes.new('ShaderNodeAttribute')
    gap.attribute_name='sunGap'
    amt=nt.nodes.new('ShaderNodeMath')
    amt.operation='MULTIPLY_ADD'
    nt.links.new(gap.outputs['Fac'],amt.inputs[0])
    amt.inputs[1].default_value=-.8
    amt.inputs[2].default_value=1.
    kernel=nt.nodes.new('ShaderNodeMath')
    kernel.operation='MULTIPLY'
    nt.links.new(shelter.outputs['Fac'],kernel.inputs[0])
    nt.links.new(amt.outputs[0],kernel.inputs[1])
    tint=nt.nodes.new('ShaderNodeMixRGB')
    tint.blend_type='MULTIPLY'
    tint.inputs[0].default_value=1.
    nt.links.new(source,tint.inputs[1])
    ground=np.array(m['lighting']['ground'])
    if params.get('continuous'):
        # Reflect the terrain palette. The gameplay hemisphere light uses
        # one default green even for bare sandstone.
        ground=np.array(m['palette']['cliff'])**.42
    tint.inputs[2].default_value=(*list(.35+.65*ground/max(ground)),1.)
    strength=nt.nodes.new('ShaderNodeMath')
    strength.operation='MULTIPLY'
    strength.inputs[1].default_value=params['bounce']*(1-.6*m['storm'])
    if 'bounceFloor' in params:
        local=nt.nodes.new('ShaderNodeAttribute')
        local.attribute_name='valleyFill'
        add=nt.nodes.new('ShaderNodeMath')
        add.operation='ADD'
        nt.links.new(local.outputs['Fac'],add.inputs[0])
        nt.links.new(kernel.outputs[0],add.inputs[1])
        nt.links.new(add.outputs[0],strength.inputs[0])
    else:
        nt.links.new(kernel.outputs[0],strength.inputs[0])
    nt.links.new(tint.outputs[0],bs.inputs['Emission Color'])
    nt.links.new(strength.outputs[0],bs.inputs['Emission Strength'])
    bs.inputs['Specular IOR Level'].default_value=.11

# Long-wave skylight through an opening, plus diffuse return from the
# landscape. The low key and the camera exposure remain in scene space.
LOOKS['sunbreak'] = dict(LOOKS['pearl'], key=1.13, fill=1.27,
    sky=(1.06,1.01,1.), daylight=.38, bounce=.19, mirror=.62, width=405,
    gamma=.92, depth=.64, rough=.124, transmission=.68, white=1.06,
    scatter=.125, spark=6.1, horizon=.95, fine=.073, chop=1.25,
    returnLight=1.18, aureole=1.2, joinery=True)

def dry_material(g, it, field, nt, bs, scalarattr, colorattr, params, m):
    """Use original finishes and dimensions. Grain stays on each moving piece."""
    k=it['kind']
    attrs=it['attrs']
    if k=='farm':
        # A thin leaf transmits some light in the direction of the sun.
        # Do not override game health, growth, root colour or canopy height.
        base=bs.inputs['Base Color'].links[0].from_socket
        scalarattr(g,'leafCover',field('canopy')[:,0])
        amount=nt.nodes.new('ShaderNodeAttribute')
        amount.attribute_name='leafCover'
        strength=nt.nodes.new('ShaderNodeMath')
        strength.operation='MULTIPLY_ADD'
        nt.links.new(amount.outputs['Fac'],strength.inputs[0])
        strength.inputs[1].default_value=.14
        strength.inputs[2].default_value=.055
        nt.links.new(base,bs.inputs['Emission Color'])
        nt.links.new(strength.outputs[0],bs.inputs['Emission Strength'])
        leaf=nt.nodes.new('ShaderNodeBsdfTranslucent')
        nt.links.new(base,leaf.inputs['Color'])
        mix=nt.nodes.new('ShaderNodeMixShader')
        transmission=nt.nodes.new('ShaderNodeMath')
        transmission.operation='MULTIPLY'
        nt.links.new(amount.outputs['Fac'],transmission.inputs[0])
        transmission.inputs[1].default_value=.19
        nt.links.new(transmission.outputs[0],mix.inputs[0])
        nt.links.new(bs.outputs[0],mix.inputs[1])
        nt.links.new(leaf.outputs[0],mix.inputs[2])
        nt.links.new(mix.outputs[0],nt.nodes.get('Material Output').inputs[0])
        bs.inputs['Roughness'].default_value=.61
        return
    if k not in ('stone','house') or 'color' not in attrs or 'mats' in it:
        return
    pos=field('position').copy()
    if 'finish' in attrs:
        # Shingle, timber, tile, plaster. Glass stays clear.
        finish=field('finish')
        timber=finish[:,1]>0
        detail=np.where(field('pane')[:,0]>0,0.,.78)
        uv=field('uv')
        uvw=np.c_[uv,np.zeros(len(uv))]
        uvw[:,1]*=np.where(timber,8.,1.6)
    elif 'uv' in attrs and len(pos)%24==0:
        # The game exports abutments, flags, steps, logs and the foundation
        # as a single kind. Identify materials by the joinery palette, ignoring
        # its per-block luminance variation. Exclude unrelated geometry.
        colours=field('color')[:,:3]
        def palette(hexes):
            rgb=np.array([[(c>>s)&255 for s in (16,8,0)] for c in hexes])/255.
            rgb=np.where(rgb<=.04045,rgb/12.92,((rgb+.055)/1.055)**2.4)
            gain=colours[:,None,:]/rgb[None,:,:]
            return ((np.ptp(gain,axis=2)<.002)&(gain[:,:,0]>.77)&(gain[:,:,0]<1.002)).any(axis=1)
        timber=palette([0x874728,0x714735,0x422f23,0x836045,0xb6844c,0x583f30])
        rock=palette([0xb07c55,0x837e71])
        if not (timber|rock).any(): return
        detail=np.where(timber,1.,np.where(rock,.88,0.))
        # Stretch along each plank's longest local axis, including uprights.
        extent=np.ptp(pos.reshape(-1,24,3),axis=1)
        axis=np.eye(3)[extent.argmax(axis=1)].repeat(24,axis=0)
        uvw=pos*np.where(timber[:,None],6.-axis*5.38,1.65)
    else:
        return
    colorattr(g,'fibre',uvw)
    scalarattr(g,'finishWeight',detail)
    scalarattr(g,'surfaceRoughness',np.where(timber,.54,.81))
    def a(name,port='Fac'):
        attr=nt.nodes.new('ShaderNodeAttribute')
        attr.attribute_name=name
        return attr.outputs[port]
    noise=nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value=3.8
    noise.inputs['Detail'].default_value=2.8
    noise.inputs['Roughness'].default_value=.62
    nt.links.new(a('fibre','Vector'),noise.inputs['Vector'])
    wash=nt.nodes.new('ShaderNodeMapRange')
    wash.inputs['From Min'].default_value=.22
    wash.inputs['From Max'].default_value=.78
    wash.inputs['To Min'].default_value=.6
    wash.inputs['To Max'].default_value=1.54
    nt.links.new(noise.outputs['Fac'],wash.inputs[0])
    weight=a('finishWeight')
    tint=nt.nodes.new('ShaderNodeMixRGB')
    tint.blend_type='MULTIPLY'
    nt.links.new(weight,tint.inputs[0])
    nt.links.new(bs.inputs['Base Color'].links[0].from_socket,tint.inputs[1])
    nt.links.new(wash.outputs[0],tint.inputs[2])
    nt.links.new(tint.outputs[0],bs.inputs['Base Color'])
    nt.links.new(a('surfaceRoughness'),bs.inputs['Roughness'])
    if 'joineryFill' in params and k=='stone' and 'finish' not in attrs:
        # Local diffuse skylight on exposed joinery. The actual boards move
        # with the gate. Leave flags, high water marks and panes untouched.
        local=nt.nodes.new('ShaderNodeMath')
        local.operation='MULTIPLY'
        nt.links.new(weight,local.inputs[0])
        local.inputs[1].default_value=params['joineryFill']*(1.-.62*m['storm'])
        nt.links.new(tint.outputs[0],bs.inputs['Emission Color'])
        nt.links.new(local.outputs[0],bs.inputs['Emission Strength'])
    bump=nt.nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value=.012
    nt.links.new(weight,bump.inputs['Strength'])
    nt.links.new(noise.outputs['Fac'],bump.inputs['Height'])
    nt.links.new(bump.outputs[0],bs.inputs['Normal'])

LOOKS['afterglow'] = dict(LOOKS['sunbreak'], key=1.1, fill=1.18, angular=.85,
    sky=(.97,1.,1.05), returnLight=.64, rough=.11, aureole=1.58, fine=.085,
    daylight=.31, gamma=.89, spark=6.6, width=332, depth=.66,
    bank=True, shadowRays=2, fieldState=True)

def sample_grid(field, xy):
    """Interpolate values at cell centres including the closed outer edge."""
    n=field.shape[0]
    x,z=np.clip(xy+(n-1)/2,0,n-1).T
    i,j=x.astype('i4'),z.astype('i4')
    u,w=x-i,z-j
    ii,jj=np.minimum(i+1,n-1),np.minimum(j+1,n-1)
    return ((1-w)*((1-u)*field[j,i]+u*field[j,ii])+
            w*((1-u)*field[jj,i]+u*field[jj,ii]))

def field_colours(base, cover, crop, xy, depth):
    # Match src/view/crops.ts. Interpolate saturation at four roots,
    # then evaluate the stress and moisture tint separately for each field.
    t=np.clip((depth.reshape(256,256)-.01)/.25,0.,1.)
    wet=np.maximum(crop[2],sample_grid(t*t*(3.-2.*t),xy))[:,None]
    stem=cover[:,:1]
    spent=(1.-wet)*[.37,.204,.067]+wet*[.154,.089,.046]
    tint=base+stem*crop[1]*(spent-base)
    return tint*(1-wet*(.55-.28*stem))

def border(xy,n):
    # Extinguish signals sourced from a finite array before the last cell.
    # Apply the same function on both meshes, irrespective of the seam.
    dist=(n-1)*.5-np.max(np.abs(xy),axis=1)
    t=np.clip(dist/8.,0.,1.)
    return t*t*(3-2*t)

def wet_bank(nt,bs,source,roughness,g,scalarattr,v,wet,params):
    # Only the current moisture field drives the bank sheen. No extrapolated
    # pool edges, no extra water geometry, no simulated or painted wet line.
    moisture=wet.reshape(256,256,2).astype('f4')/255.
    xy=v[:,:2]*[1.,-1.]
    cells=sample_grid(moisture[:,:,0],xy)
    if params.get('continuous'): cells*=border(xy,256)
    scalarattr(g,'shoreWet',cells)
    weight=nt.nodes.new('ShaderNodeAttribute')
    weight.attribute_name='shoreWet'
    def mix(a,b,dest):
        target=nt.nodes.new('ShaderNodeMixRGB')
        nt.links.new(weight.outputs['Fac'],target.inputs[0])
        nt.links.new(a,target.inputs[1])
        if isinstance(b,tuple): target.inputs[2].default_value=b
        else: nt.links.new(b,target.inputs[2])
        nt.links.new(target.outputs[0],bs.inputs[dest])
    mix(roughness,(.34,.34,.34,1.),'Roughness')
    # A slight warm albedo shift on dry ground helps separate it from wet stone.
    # The input already contains the game's wet-soil darkening.
    soil=nt.nodes.new('ShaderNodeMixRGB')
    soil.blend_type='MULTIPLY'
    soil.inputs[0].default_value=.28 if params.get('continuous') else .57
    nt.links.new(source,soil.inputs[1])
    soil.inputs[2].default_value=(1.13,1.015,.88,1.)
    mix(soil.outputs[0],source,'Base Color')

# Retain the reference key and mountain contrast. Return light belongs close
# to the ground where the opposite bank actually fills the visible sky.
LOOKS['riverlight'] = dict(LOOKS['afterglow'], fill=1.045, sky=(1.,1.,1.),
    key=1.015, angular=.74, returnLight=0., bounce=.14, contact=.82,
    joineryFill=.31, bounceFloor=.22, mirror=.62, daylight=.38, aureole=1.19,
    gamma=.92, depth=.64, rough=.124, spark=6.1, width=405, fine=.073)

def plinths(scene,read):
    """Recover the oriented masonry and steps from exported joinery.

    Use the supplied point arrays and transforms. Only the current game's
    stacked plinth and six steps satisfy these checks. Ignore abutments.
    """
    houses=[np.array(o['world'])[12:15:2] for o in scene['meshes'] if o['kind']=='house']
    for mesh in scene['meshes']:
        a=mesh['attrs']
        if mesh['kind']!='stone' or 'uv' not in a or 'mats' in mesh: continue
        w=np.array(mesh['world']).reshape(4,4).T
        if not any(np.linalg.norm(w[[0,2],3]-h)<.001 for h in houses): continue
        points=read(a['position'][1:])
        if points.size!=12*24*3: continue
        blocks=points.reshape(12,24,3)
        if not np.all(np.diff(blocks[:6,:,1].max(axis=1))>0): continue
        if not np.all(np.diff(blocks[6:,:,1].max(axis=1))<0): continue
        if not np.allclose(w[:3,:3].T@w[:3,:3],np.eye(3),atol=.0001): continue
        yield w, [blocks[:6].reshape(-1,3),*blocks[6:]]

def contact(nt,bs,m,read,params):
    """Reduce reflected sky with distance to the raised structure.

    Evaluate in world space on the displaced water itself, including the
    vertical distance over every tread. No painted waterline or extra foam.
    """
    parts=list(plinths(m,read))
    if not parts: return
    def node(op,*values,index=0,vector=True):
        shader=nt.nodes.new('ShaderNodeVectorMath' if vector else 'ShaderNodeMath')
        shader.operation=op
        for socket,val in zip(shader.inputs,values):
            if hasattr(val,'node'): nt.links.new(val,socket)
            else: socket.default_value=val
        return shader.outputs[index]
    def mathop(op,*v): return node(op,*v,vector=False)
    world=nt.nodes.new('ShaderNodeNewGeometry').outputs['Position']
    nearest=None
    for w,blocks in parts:
        game_to_blender=np.array([[1,0,0],[0,0,-1],[0,1,0]])
        delta=node('SUBTRACT',world,tuple(game_to_blender@w[:3,3]))
        if m.get('waterModel',{}).get('waves'):
            delta.node.label='Raised contact'
            delta.node['base_z']=float(w[1,3])
        local=nt.nodes.new('ShaderNodeCombineXYZ')
        for axis,port in zip((game_to_blender@w[:3,:3]).T,local.inputs):
            nt.links.new(node('DOT_PRODUCT',delta,tuple(axis),index=1),port)
        for box in blocks:
            low,high=box.min(axis=0),box.max(axis=0)
            closest=node('MINIMUM',node('MAXIMUM',local.outputs[0],tuple(low)),tuple(high))
            d=node('DISTANCE',local.outputs[0],closest,index=1)
            nearest=d if nearest is None else mathop('MINIMUM',nearest,d)
    shade=mathop('EXPONENT',mathop('MULTIPLY',nearest,-5.6))
    for name,weight in [('Emission Color',1.),('Base Color',.69),('Transmission Weight',.54),('Specular IOR Level',.73)]:
        port=bs.inputs[name]
        src=port.links[0].from_socket if port.is_linked else port.default_value
        f=mathop('SUBTRACT',1.,mathop('MULTIPLY',shade,params['contact']*weight))
        result=node('MULTIPLY',src,f) if port.type=='RGBA' else mathop('MULTIPLY',src,f)
        nt.links.new(result,port)


LOOKS['raking'] = dict(LOOKS['riverlight'], continuous=True, bounceFloor=.112,
    joineryFill=.26, bounce=.115, sky=(1.,1.,1.), fill=1.07, aureole=1.37,
    angular=.72, daylight=.32, contact=.84, returnLight=.23)
