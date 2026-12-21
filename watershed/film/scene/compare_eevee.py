"""Relight a frozen, portable still package. Never modify the original."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

HERE=Path(__file__).resolve().parent
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('scene',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('look')
    args=p.parse_args()
    folder=args.scene.resolve()
    out=args.output.resolve()
    data=json.loads((folder/'scene.json').read_text())
    if data.get('provenance',{}).get('kind')!='natural-warmup/1':
        p.error('No legacy or unverified subjects in the active study')
    if out.exists() or folder in out.parents or HERE.parents[1] in out.parents:
        p.error('Pick a new folder outside the game and the source package.')
    out.mkdir(parents=True)
    for f in folder.iterdir():
        if f.is_file() and f.name.split('.')[0] not in ('cycles','direct','eevee'):
            (out/f.name).symlink_to(f)
    subprocess.run([sys.executable,HERE/'still.py',data['shot'],out,'--reuse','--engine','eevee'],
                   cwd=HERE,check=True,env=dict(os.environ,WATERSHED_EEVEE_LOOK=args.look))
if __name__=='__main__':
    main()
