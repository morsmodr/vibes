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
