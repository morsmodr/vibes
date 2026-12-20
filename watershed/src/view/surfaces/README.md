# Watershed rock and soil data

These four 1024 × 1024 maps use [CC0 assets from Poly Haven](https://polyhaven.com/license).

| Map | Artist | Use |
|---|---|---|
| [Marble Cliff 04](https://polyhaven.com/a/marble_cliff_04) | Amal Kumar | Alpine rock |
| [Aerial Grass Rock](https://polyhaven.com/a/aerial_grass_rock) | Rob Tuytel | Alpine soil |
| [Cliff Side](https://polyhaven.com/a/cliff_side) | James Ray Cock, Dario Barresi and Jenelle van Heerden | Basin rock |
| [Aerial Ground Rock](https://polyhaven.com/a/aerial_ground_rock) | Rob Tuytel | Basin soil |

Only the two maps for the active landscape load. The files hold numerical data, so leave colour space conversion off.

To repack a tile, start with the 1K JPG versions of the OpenGL normal, diffuse and ambient occlusion maps. Keep the first two channels of the normal map. Compute the third channel from diffuse luminance (0.28 R + 0.57 G + 0.15 B) multiplied by 0.34 + 0.66 × occlusion, with occlusion in [0, 1]. Centre that channel on 128 and scale its standard deviation to 36 before rounding and clamping to a byte. Encode all three as JPEG 4:4:4 with ffmpeg qscale 5. This preserves fine relief and cavity shading with one filtered sample per projection.

## Optional terrain detail study

On a practice link such as `?landscape=basin&seed=42&detail=balanced`, switch
`balanced` to `reference` for dense geometry or remove the detail parameter
for the control. The same options work in Alpine and on the look page. Use
`stone`, `cover`, `form`, `surface` or `light` to isolate individual trials.
The scored valley ignores the switch.

Only balanced, reference and surface request the additional maps below.
Each uses the same four credited Poly Haven sources as the originals.
For each source, start with the 1K JPEG files.

- Encode the diffuse image as `*_color.jpg` in sRGB at 1024 × 1024 with
  Pillow quality 89 and 4:4:4 sampling.
- Convert roughness, displacement and ambient occlusion to grayscale and
  pack them in that order into the red, green and blue channels. Resize
  with Lanczos to 512 × 512. Save as `*_rha.jpg` with Pillow quality 91
  and 4:4:4 sampling. Read as linear data. Height varies the boundary
  between soil and stone. The terrain grid stays fixed.

Projecting stones are decorative. The brush still hits the underlying
ground. Keep this a practice experiment until picking and the WebGL2
frame budget are resolved.

## Guarding against repeating terrain

Pass new soil channels through `debris().sample` and new rock channels
through `rockSurface().sample` using the same projection instance as their
normals. The soil sampler blends three seeded origins with gradients from
the continuous projection. Cliffs, caps and fine grit use a continuous
seeded offset field. This keeps the source data aligned on land and on
loose stone. The constant dip of a geological bed is independent of these
texture coordinates.

Run `npm run check:terrain` and `npm run check:terrain -- --gl` with
the local Chrome used by the metrics scripts, or set CHROME to a Chromium
executable. The test renders isolated material channels on unlit planes,
searches for repeated detail in different directions, and fails on a
correlation above 0.35. The original tiled colour maps exceeded 0.99.
Keep the probes in checks/terrain-maps.html in sync with new channels.
Also inspect open fields in motion. A projection test cannot assess every
seed, lighting condition, landform or scatter pattern.
