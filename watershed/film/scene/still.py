"""Export one review still, or re-light a completed snapshot without running the game."""
import argparse
import fcntl
import json
import tempfile
import os
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
APP = Path(os.environ.get("BLENDER_CONTENTS", "/Applications/Blender.app/Contents"))
BLENDER = APP / "MacOS" / "Blender"


def idle():
    # Avoid EEVEE/Cycles overlapping the main team's gameplay measurements.
    processes = subprocess.check_output(["ps", "-axo", "args"], text=True)
    if any(name in line for line in processes.splitlines() if "grep" not in line for name in ("metrics/run.ts", "metrics/playtest", "npm run metrics", "metrics/benchmark")):
        raise SystemExit("Gameplay measurement active. Retry after it finishes.")


def run(*args):
    print("Running", *args, flush=True)
    subprocess.run(args, cwd=HERE, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shot", help="Name from shots.mjs")
    parser.add_argument("output", type=Path, help="New folder outside Watershed")
    parser.add_argument("--recipe", type=Path, help="Natural landscape settings file")
    parser.add_argument("--study", action="store_true",
                        help="Fixed 40 degree lens and shared photographic lighting")
    parser.add_argument("--reuse", action="store_true", help="Use an existing validated capture")
    parser.add_argument("--engine", choices=["eevee", "cycles", "direct", "both", "export"], default="both")
    args = parser.parse_args()
    out = args.output.resolve()
    if HERE.parents[1] == out or HERE.parents[1] in out.parents:
        parser.error("Write outside the game directory")
    python = next((APP/"Resources").glob("*/python/bin/python3.*"), None)
    if not python or not BLENDER.is_file():
        parser.error("Set BLENDER_CONTENTS to an installed Blender.app/Contents")
    if not args.reuse:
        idle()
        extra = ["--study"] if args.study or args.recipe else []
        if args.recipe:
            extra.append(args.recipe.resolve())
        run("node", "run.mjs", args.shot, out, *extra)
        run(python, "pack.py", out)
    scene = json.loads((out/"scene.json").read_text())
    if scene.get("provenance", {}).get("kind") != "natural-warmup/1":
        parser.error("Archived or unverified source. Use a fresh landscape study.")
    if scene["shot"] != args.shot:
        parser.error("Existing snapshot is for a different shot")
    run("node", "--no-warnings", "--experimental-strip-types", "natural.mjs", out)
    if args.engine == "export":
        return
    idle()
    engines = ["eevee", "cycles"] if args.engine == "both" else [args.engine]
    run(BLENDER, "--background", "-t", "4", "--factory-startup", "--python-exit-code", "3",
        "-P", "blender.py", "--", out, *engines)
    run(python, "develop.py", out, *engines)


def exclusive():
    # Serialize isolated experiments, including runs from separate worktrees.
    lock = Path(tempfile.gettempdir()) / "watershed-still.lock"
    with lock.open("a") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        if len(sys.argv)>1 and sys.argv[1] in ("timing","search"):
            raise SystemExit("Legacy scoring retired. Use the matched scenery review.")
        main()


if __name__ == "__main__":
    import sys
    exclusive()
