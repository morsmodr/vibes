"""Bridge actual per-home window uniforms to the shared EEVEE reader."""
import bpy, runpy, sys, json
import numpy as np
from pathlib import Path
here=Path(__file__).resolve().parents[1]/'scene'
sys.path.insert(0,str(here))
from contract import read_array
folder=Path(sys.argv[sys.argv.index('--')+1])
manifest=json.loads((folder/'scene.json').read_text())
def window_light(scene):
    items=[m for m in manifest['meshes'] if m['kind']=='house']
    objects=sorted((o for o in scene.objects if o.type=='MESH' and o.pass_index==2),key=lambda o:o.name)
    assert len(items)==len(objects)==5
    for item,obj in zip(items,objects):
        warning,lamp=item['panes']
        pane=read_array(item['attrs']['pane'][1:],folder/'data.bin').reshape(-1,2)
        rgb=pane[:,0,None]*warning*[2.5,1.25,.25]+pane[:,1,None]*lamp*[.68,.285,.105]
        assert len(pane)==len(obj.data.vertices)
        a=obj.data.attributes.new('lit_windows','FLOAT_VECTOR','POINT')
        a.data.foreach_set('vector',np.ascontiguousarray(rgb,'f4').ravel())
        nt=obj.active_material.node_tree
        color=nt.nodes.new('ShaderNodeAttribute')
        color.attribute_name='lit_windows'
        shader=nt.nodes.get('Principled BSDF')
        nt.links.new(color.outputs['Vector'],shader.inputs['Emission Color'])
        shader.inputs['Emission Strength'].default_value=1
        print('Pane transfer',obj.name,warning,lamp,flush=True)
    bpy.app.handlers.render_pre.remove(window_light)
bpy.app.handlers.render_pre.append(window_light)
runpy.run_path(str(here/'blender.py'))
