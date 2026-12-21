"""Directional contrast on comparable rock regions. No pixel correspondence assumed."""
import json
from pathlib import Path
import sys
import numpy as np
import OpenImageIO as oi
from score import blocks, compare

REGIONS = {
    'summit': [(.82,.32,.98,.51),(.24,.39,.49,.5),(.58,.65,.82,.78)],
    'ledge': [(.62,.13,.96,.49),(.6,.55,.97,.9),(.04,.22,.29,.39)],
}


def profile(name, path):
    reader = oi.ImageInput.open(str(path))
    rgb = reader.read_image('float')[..., :3]
    reader.close()
    y = blocks(rgb, 360, 640) @ [.2126, .7152, .0722]
    result = []
    for x0,y0,x1,y1 in REGIONS[name]:
        crop = y[round(y0*360):round(y1*360),round(x0*640):round(x1*640)]
        for level in range(4):
            for axis in [0, 1]:
                result.extend(np.quantile(abs(np.diff(crop,axis=axis)),[.5,.8,.95,.99]))
            crop = blocks(crop, crop.shape[0]//2, crop.shape[1]//2)
    return np.log(.009+np.asarray(result))


def rock(name, path, ref):
    return round(100*float(np.abs(profile(name,path)-profile(name,ref)).mean()),4)

if __name__ == "__main__":
    raise SystemExit("Legacy scoring is archived.")
