"""Run a bounded still experiment. Keep tuning completely separate from validation."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from still import HERE
from verify import pair
from score import TRAIN, HOLD, ENGINES


def render(shot, dest, recipe, compact):
    if dest.exists():
        raise ValueError(f"Use a new output directory for {dest}")
    if shutil.disk_usage(dest.parent).free < 1024**3:
        raise RuntimeError("Less than 1 GiB free for the next export")
    # The bulky intermediate textures can be temporary. Always preserve
    # source data, projection and simulation checks, timings and masters.
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        work = Path(temp)/"snapshot"
        cmd = [sys.executable, HERE/"still.py", shot, work, "--study"]
        if recipe:
            cmd.extend(["--recipe", recipe])
        with dest.with_suffix(".log").open("x") as log:
            subprocess.run(cmd, check=True, stdout=log, stderr=subprocess.STDOUT)
        if compact:
            dest.mkdir()
            for f in work.iterdir():
                if f.is_file() and (f.suffix != '.exr' or f.stem in ENGINES):
                    f.rename(dest/f.name)
        else:
            work.rename(dest)


if __name__ == "__main__":
    raise SystemExit("Legacy visual scoring is archived.")
