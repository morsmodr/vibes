"""Develop either renderer's linear master with one air layer and display curve."""
import json
from pathlib import Path
import sys

import numpy as np
import OpenImageIO as oi


def neutral(x):
    # Three Neutral tone mapping in linear RGB.
    v = np.min(x, axis=2, keepdims=True)
    x = x - np.where(v < .08, v - 6.25*v*v, .04)
    peak = np.max(x, axis=2, keepdims=True).clip(.76, None)
    compressed = 1 - .24*.24/(peak-.52)
    f = 1 - 1/(1+.15*(peak-compressed))
    return (1-f)*x*compressed/peak + f*compressed


def develop(folder, engine):
    scene = json.loads((folder / "scene.json").read_text())
    image = oi.ImageInput.open(str(folder / (engine + ".exr")))
    if not image:
        raise IOError(oi.geterror())
    channels = image.spec().channelnames
    rgb = image.read_image('float')[..., [
        next(i for i, name in enumerate(channels) if name.endswith('Combined.'+c)) for c in 'RGB'
    ]]
    image.close()
    if not np.isfinite(rgb).all() or np.ptp(rgb) < .001:
        raise ValueError("Empty or invalid master")
    air = np.fromfile(folder / "atmosphere.f16", 'f2').reshape(*rgb.shape[:2], 4).astype('f4')
    alpha = air[..., 3:4]
    if not np.isfinite(air).all() or not 0 <= alpha.min() <= alpha.max() <= 1:
        raise ValueError("Bad air pass")
    color = neutral((rgb*(1-alpha) + air[..., :3]*alpha)*scene['exposure'])
    display = np.where(color < .0031308, 12.92*color, 1.055*np.maximum(color, 0)**(1/2.4)-.055)
    path = str(folder / (engine + '.png'))
    out = oi.ImageOutput.create(path)
    if not out.open(path, oi.ImageSpec(color.shape[1], color.shape[0], 3, oi.UINT8)):
        raise IOError(out.geterror())
    if not out.write_image(np.ascontiguousarray(display, 'f4')):
        raise IOError(out.geterror())
    out.close()
    print(path)


if __name__ == '__main__':
    for engine in sys.argv[2:]:
        develop(Path(sys.argv[1]), engine)
