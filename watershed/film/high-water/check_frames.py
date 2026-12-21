#!/usr/bin/env python3
"""CPU-only visual QC. Usage: /usr/bin/python3 check_frames.py FRAME_DIR --out /tmp/qc"""
import argparse
import json
import math
import re
from pathlib import Path
from statistics import median
from PIL import Image, ImageChops, ImageDraw, ImageStat

def sample(path):
    with Image.open(path) as source:
        size = source.size
        im = source.convert("RGB")
        im.thumbnail((160, 160))
        return size, im.copy()

def metrics(im):
    pixels = list(im.getdata())
    n = len(pixels)
    return {
        "black": sum(max(p) <= 8 for p in pixels) / n,
        "white": sum(min(p) >= 247 for p in pixels) / n,
        "pink": sum(r > 170 and b > 140 and g < 100 and min(r,b)-g > 65 for r,g,b in pixels) / n,
        "luma": ImageStat.Stat(im.convert("L")).mean[0],
    }

def difference(a, b):
    if a.size != b.size:
        return None
    return sum(ImageStat.Stat(ImageChops.difference(a,b)).mean) / 3

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frames", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    out = args.out.resolve()
    if out == root or root in out.parents:
        parser.error("--out must be outside the repository")
    groups = {}
    for p in args.frames.iterdir():
        m = re.fullmatch(r"(.+)-(\d+)\.(?:jpe?g|png)", p.name, re.I)
        if m:
            groups.setdefault(m[1], []).append((int(m[2]), p))
    if not groups:
        parser.error("no prefix-number image files found")
    out.mkdir(parents=True, exist_ok=True)
    report = {}
    for name, frames in sorted(groups.items()):
        frames.sort()
        rows = []
        previous = None
        for num, path in frames:
            size, im = sample(path)
            row = dict(frame=num, file=path.name, size=size, **metrics(im), flags=[])
            if previous:
                prevnum, previm, prevrow = previous
                row["gap"] = num-prevnum
                row["difference"] = difference(previm, im)
                row["luma_change"] = row["luma"]-prevrow["luma"]
            rows.append(row)
            previous = num, im, row
        sparse = any(r.get("gap", 1) != 1 for r in rows)
        diffs = [r["difference"] for r in rows if r.get("gap") == 1 and r.get("difference") is not None]
        baseline = median(diffs) if diffs else None
        for i,r in enumerate(rows):
            flags = r["flags"]
            if r["black"] > .35: flags.append("dark clipping or intentional darkness")
            if r["white"] > .20: flags.append("bright clipping or intentional white")
            if r["pink"] > .01: flags.append("possible magenta interface")
            if i and r["size"] != rows[i-1]["size"]: flags.append("dimension change")
            d = r.get("difference")
            if r.get("gap") != 1 or d is None:
                continue
            if abs(r["luma_change"]) > 22: flags.append("possible flash or cut")
            neighbors = [rows[j].get("difference") for j in range(max(1,i-4),min(len(rows),i+5))
                         if j != i and rows[j].get("gap") == 1 and rows[j].get("difference") is not None]
            local = median(neighbors) if neighbors else baseline
            if local is not None:
                r["local_difference"] = local
                if d < .15 and local > .3: flags.append("possible duplicate or freeze")
                elif d > max(12, local*3): flags.append("cadence jump or shot seam")
        # Isolated excursions can be a one-frame flash even if a scene changes.
        for i in range(1,len(rows)-1):
            a,b,c = rows[i-1:i+2]
            if b.get("gap") == 1 and c.get("gap") == 1 and abs(b["luma"]-a["luma"]) > 15 and abs(b["luma"]-c["luma"]) > 15 and abs(a["luma"]-c["luma"]) < 8:
                b["flags"].append("isolated flash")
        flagged = [r for r in rows if r["flags"]]
        report[name] = dict(mode="sparse scouts" if sparse else "sequence", median_adjacent_difference=baseline, frames=rows)
        print(f"{name}: {len(rows)} frames, {'sparse scouts' if sparse else 'sequence'}, {len(flagged)} flagged")
        for r in flagged:
            print(f"  {r['file']}: {', '.join(r['flags'])}")
        # Include all scouts, or flagged frames and their immediate neighbors.
        indices = set(range(len(rows))) if sparse else {j for i,r in enumerate(rows) if r["flags"] for j in range(max(0,i-1),min(len(rows),i+2))}
        selected = sorted(indices)
        for offset in range(0,len(selected),36):
            chunk = selected[offset:offset+36]
            sheet = Image.new("RGB",(4*220, math.ceil(len(chunk)/4)*172),(28,28,28))
            draw = ImageDraw.Draw(sheet)
            for k,idx in enumerate(chunk):
                r = rows[idx]
                with Image.open(args.frames/r["file"]) as src:
                    thumb = src.convert("RGB")
                    thumb.thumbnail((212,146))
                x,y = (k%4)*220,(k//4)*172
                sheet.paste(thumb,(x+(220-thumb.width)//2,y+(146-thumb.height)//2))
                draw.text((x+4,y+149),f"{r['frame']:04d} {'FLAG' if r['flags'] else ''}", fill="orange" if r["flags"] else "white")
            sheet.save(out/f"{re.sub(r'[^a-zA-Z0-9_-]', '_', name)}-{offset//36:03d}.jpg",quality=90)
    (out/"report.json").write_text(json.dumps(report,indent=2))

if __name__ == "__main__":
    main()
