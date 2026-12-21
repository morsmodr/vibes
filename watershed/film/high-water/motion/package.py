"""Bundle the local player and approved test excerpts. No masters or site writes."""
import json,sys,zipfile,shutil
from pathlib import Path
root=Path(sys.argv[1]).resolve()
src=Path(__file__).resolve().parent
shutil.copyfile(src/'index.html',root/'index.html')
shutil.copytree(src.parent/'fonts',root/'fonts',dirs_exist_ok=True)
(root/'budget.js').write_text('window.estimates='+json.dumps(json.loads((root/'budget.json').read_text())['forecasts'])+';\n')
names=list(json.loads((root/'cadence.json').read_text()))
assert len(names)==12
files=[root/'budget.js',root/'index.html',root/'cadence.json',root/'budget.json',root/'quality-3-360.jpg',root/'quality-7-832.jpg']
files.extend((root/'fonts').iterdir())
files.extend(root/(name+'.mp4') for name in names)
with zipfile.ZipFile(root/'High-Water-motion-tests.zip','w') as z:
    for p in files:z.write(p,Path('High Water')/p.relative_to(root))
with zipfile.ZipFile(root/'High-Water-motion-tests.zip') as z:
    assert z.testzip() is None
    print(len(z.namelist()),'files verified')
