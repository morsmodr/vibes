"""Develop each complete excerpt as it arrives. Never read unfinished .part files."""
from pathlib import Path
import sys,time
from finish_tests import root,ranges,encode
lengths={'cottage':{3:102},'gate':{7:69},'pass':{4:33,5:33},'return':{9:35,0:52}}
todo=[(name,aspect) for name in ranges for aspect in ['wide','tall']]
limit=time.time()+1800
while todo:
    for name,aspect in todo.copy():
        folder=root/('exr-'+aspect)
        if all(len([f for f in folder.glob(str(j)+'-*.exr') if '.part' not in f.name])>=count
            for j,count in lengths[name].items()):
            encode(aspect,name)
            todo.remove((name,aspect))
    if time.time()>limit:raise TimeoutError(todo)
    if todo:time.sleep(4)
