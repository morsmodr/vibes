"""Shared validation for the WebGPU writer and the Cycles reader."""
from pathlib import Path
import numpy as np

FORMAT = "watershed.scene/3"
TYPES = {"Float32Array": "<f4", "Uint32Array": "<u4", "Uint16Array": "<u2",
         "Uint8Array": "u1", "Uint8ClampedArray": "u1"}


def read_array(ref, path):
    offset, length, kind = ref
    dtype = np.dtype(TYPES[kind])
    if offset < 0 or length < 0 or length % dtype.itemsize or offset + length > path.stat().st_size:
        raise ValueError(f"Invalid data range {ref}")
    return np.fromfile(path, dtype, count=length // dtype.itemsize, offset=offset)


def validate(scene, folder):
    if scene["format"] != FORMAT or scene["axes"] != "Y-up" or scene["color"] != "linear-sRGB":
        raise ValueError("Unsupported scene version or coordinate system")
    path = folder / "data.bin"
    for key in ("eye", "proj"):
        matrix = np.asarray(scene[key]).reshape(4, 4)
        if not np.isfinite(matrix).all() or abs(np.linalg.det(matrix)) < 1e-10:
            raise ValueError(f"Invalid camera {key}")
    for key in ("heights", "depth", "flow", "wet", "cloud"):
        if not np.isfinite(read_array(scene[key], path)).all():
            raise ValueError(f"Non-finite simulation field {key}")
    kinds = [o["kind"] for o in scene["meshes"]]
    natural = scene.get("provenance", {}).get("kind") == "natural-warmup/1"
    if natural and (scene['provenance'].get('actions') != [] or any(k in kinds for k in ('house','farm','gate','dam'))):
        raise ValueError("Unexpected action or prop in landscape study")
    if any(kinds.count(k) != 1 for k in ("terrain", "ranges", "water")) or kinds.count("house") != (0 if natural else 5):
        raise ValueError("Unexpected terrain, water or building counts for this source")
    if scene["air"] != "atmosphere.f16" or scene["sunMask"]["file"] != "sun.f16":
        raise ValueError("Invalid atmospheric maps")
    for mesh in scene["meshes"]:
        kind = mesh["kind"]
        if kind in ("terrain", "ranges"):
            if mesh["surface"]["channels"] != {k: f"{kind}-{k}.exr" for k in ("base", "normal")}:
                raise ValueError("Incomplete ground surface")
        if kind == "water":
            if "waterModel" in scene and (scene["waterModel"]["id"] not in ("reach-optics/1","reach-optics/2")
                    or mesh["maps"].get("incident") != "incident.exr"):
                raise ValueError("Unknown or incomplete water transport")
            if mesh["evaluated"]["file"] != "water.f32" or any(
                    mesh["maps"][k] != k + ".exr" for k in ("wave", "optics")):
                raise ValueError("Incomplete water surface")
        if "mats" in mesh or "colors" in mesh:
            n = mesh["instances"]
            if not isinstance(n, int) or n < 1:
                raise ValueError("Empty instance set")
            for key, stride in (("mats", 16), ("colors", 3)):
                a = read_array(mesh[key], path)
                if len(a) != n*stride or not np.isfinite(a).all():
                    raise ValueError(f"Invalid {kind} instance {key}")
        count = None
        for key in ["position", *sorted(set(mesh["attrs"]) - {"position"})]:
            width, *ref = mesh["attrs"][key]
            values = read_array(ref, path)
            if key == "position":
                count = len(values) // 3
            if not count or len(values) != width * count or not np.isfinite(values).all():
                raise ValueError(f"Invalid {kind} attribute {key}")
        if "faces" in mesh:
            faces = read_array(mesh["faces"], path)
            if len(faces) % 3 or faces.max() >= count:
                raise ValueError(f"Bad triangle indices in {kind}")
