"""Share the same device lock as the full still runner."""
from pathlib import Path
import tempfile
import subprocess
import sys
import fcntl
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from still import idle

def main():
    root=Path(sys.argv[1]).resolve()
    with (Path(tempfile.gettempdir())/'watershed-still.lock').open('a') as stream:
        fcntl.flock(stream,fcntl.LOCK_EX)
        idle()
        clay=Path(__file__).resolve().parents[2]/'basin'/'clay.mjs'
        for name in sys.argv[2:]:
            p=root/name
            subprocess.run(['node',clay,p,p/'clay','gallery'],check=True)

if __name__=='__main__':
    main()
