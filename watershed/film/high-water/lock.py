"""Serialize GPU scouts with the still studio, never touch another process."""
import fcntl, tempfile, sys, subprocess, os
from pathlib import Path
with (Path(tempfile.gettempdir())/'watershed-still.lock').open('a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    print('Studio lock acquired',lock.name,flush=True)
    if any('metrics/run.ts' in p for p in subprocess.check_output(['ps','-axo','args'],text=True).splitlines() if 'grep' not in p):
        sys.exit("Gameplay timings active")
    sys.exit(subprocess.call(sys.argv[1:]))
