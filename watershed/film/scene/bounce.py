"""Measure identical linear Cycles renders with and without diffuse interreflection."""
import json
from pathlib import Path
import sys
import numpy as np
import OpenImageIO as oi


def radiance(path):
    image = oi.ImageInput.open(str(path))
    if not image:
        raise IOError(oi.geterror())
    channels = image.spec().channelnames
    data = image.read_image('float')
    image.close()
    rgb = data[..., [next(i for i, key in enumerate(channels)
                         if key.endswith("Combined."+c)) for c in "RGB"]]
    if not np.isfinite(rgb).all():
        raise ValueError(path)
    return rgb


def measure(candidate, control):
    # These are fixed, normalized rectangles on the view being diagnosed.
    # Their measurements are never used by the optimizer.
    if (candidate/"scene.json").read_bytes() != (control/"scene.json").read_bytes():
        raise ValueError("Mismatched scenes")
    scene = json.loads((candidate/"scene.json").read_text())
    a = json.loads((candidate/"cycles.json").read_text())
    b = json.loads((control/"direct.json").read_text())
    if any(a[k] != b[k] for k in ('width','height','device','samples','version','backend')) or (
            a['diffuseBounces'], b['diffuseBounces']) != (2,0):
        raise ValueError("Mismatched render settings")
    on, off = radiance(candidate/"cycles.exr"), radiance(control/"direct.exr")
    h,w = on.shape[:2]
    areas = {
        "summit": {"right summit": (.81,.32,.94,.46), "foreground rock": (.63,.68,.76,.77)},
        "ledge": {"shaded wall": (.79,.25,.95,.57), "lit shelf": (.57,.49,.65,.64),
                  "river": (.24,.85,.29,.95)}
    }
    result = {}
    for name, (x,y,r,t) in areas[scene["shot"]].items():
        region = np.s_[int(h*y):int(h*t),int(w*x):int(w*r)]
        rgb = np.array([v[region].mean(axis=(0,1), dtype=float) for v in (on,off)])
        Y = rgb @ [.2126,.7152,.0722]
        result[name] = dict(bounds=[x,y,r,t], meanRGB=rgb.tolist(),
                            fraction=(Y[0]-Y[1])/max(1e-6,Y[0]))
    return result


if __name__ == "__main__":
    print(json.dumps(measure(*map(Path,sys.argv[1:])),indent=2))
