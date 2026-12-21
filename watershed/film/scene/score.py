"""Reference distance for comparing fixed camera studies. No images are generated here."""
import json
from pathlib import Path
import sys
from functools import lru_cache
import numpy as np
import OpenImageIO as oi

# The legacy target set is excluded from both training and validation.
TRAIN = HOLD = ()
ENGINES = ("live", "eevee", "cycles")


def blocks(x, h, w):
    """Area means for equally sized normalized regions at different raster sizes."""
    for axis, n in enumerate((h, w)):
        indices = np.linspace(0, x.shape[axis], n + 1).round().astype(int)
        shape = [1]*x.ndim
        shape[axis] = n
        x = np.add.reduceat(x, indices[:-1], axis=axis) / np.diff(indices).reshape(shape)
    return x


@lru_cache(maxsize=96)
def describe(path):
    reader = oi.ImageInput.open(str(path))
    if not reader:
        raise ValueError(str(path))
    rgb = reader.read_image("float")[..., :3]
    reader.close()
    if (rgb.ndim != 3 or rgb.shape[2] != 3 or rgb.shape[0] < 360
            or abs(rgb.shape[1]/rgb.shape[0]-16/9) > .003 or not np.isfinite(rgb).all()):
        raise ValueError(f"Invalid frame {path}")
    rgb = blocks(rgb, 360, 640)
    y = rgb @ [.2126, .7152, .0722]
    if np.ptp(y) < .1:
        raise ValueError(f"Empty frame {path}")
    q = [.02, .1, .25, .5, .75, .9, .98]
    color = np.stack([rgb[..., 0]-rgb[..., 1], rgb[..., 2]-rgb[..., 1],
                      np.ptp(rgb, axis=2)], axis=2)
    # Robust local contrast at 2, 4, 8 and 16 display pixels. Keep axes
    # separate so noise is a poor substitute for real horizontal bedding.
    edges = []
    for level in range(4):
        for axis in (0, 1):
            grad = abs(np.diff(y, axis=axis))
            edges.extend(np.quantile(grad, [.6, .9, .98]))
        if level == 0:
            features = dict(tone=np.quantile(y, q), color=np.quantile(color, q, axis=(0, 1)),
                            light=blocks(y, 3, 5),
                            clip=np.array([(y < .025).mean(), (y > .98).mean()]))
        y = blocks(y, y.shape[0]//2, y.shape[1]//2)
    features["detail"] = np.log(.012 + np.asarray(edges))
    return features


def compare(path, ref):
    a, b = describe(path), describe(ref)
    weights = dict(tone=240, color=220, light=105, detail=48, clip=300)
    result = {k: round(float(np.mean(np.abs(a[k]-b[k])))*w, 4) for k, w in weights.items()}
    return dict(loss=round(sum(result.values()), 4), **result)

if __name__ == "__main__":
    raise SystemExit("Legacy scoring is archived.")
