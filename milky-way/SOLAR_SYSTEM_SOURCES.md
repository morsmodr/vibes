# Solar System source register

The [FastAPI catalogue](api/app/solar_system.py) downloads published orbital elements, physical parameters and reflectance spectra. The [React Router loader](web/app/routes/solar-system.tsx) requests `GET /solar-system` through the server-only API client. It validates the response before hydrating the viewer. Motion is computed locally from the returned elements, not queried per frame.

The API refreshes on demand after 24 hours. A validated snapshot is cached in memory and its source files are stored together under `api/.cache/` when writable. Failed refreshes preserve the last good snapshot and mark it stale. With no valid data, the API returns 503 and the viewer offers a retry. **Data sources** shows the retrieval time, not the observation date.

## GitHub Pages

The [public viewer](https://morsmodr.github.io/vibes/milky-way/) runs without an API. It uses a [catalogue snapshot](web/pages/solar-system.json) from the same Python code. The Pages build validates it against the same schema and bundles it with the viewer. Deployments do not depend on the upstream sites being available.

To refresh the snapshot, run `uv run --frozen python export_pages.py` from `milky-way/api` and commit the resulting JSON. The exporter respects the API’s 24-hour cache and refuses stale results. To build locally, run `npm ci` and `npm run build:pages` from `milky-way/web`, then serve `build/pages/` with a static HTTP server.

## Data used in the prototype

### Positions and orbits

- [NASA/JPL, Approximate Positions of the Planets, Table 1](https://ssd.jpl.nasa.gov/planets/approx_pos.html): six fitted orbital elements at J2000.0 (JD 2451545.0) and their rates per Julian century. The semi-major axis is in AU, eccentricity is dimensionless and angles are in degrees. [Kepler propagation](web/app/astronomy/kepler.ts) yields approximate geometric positions relative to the Sun in the mean ecliptic and equinox of J2000, valid for 1800–2050. Earth represents the **Earth–Moon barycentre**. The clock approximates TDB with UTC.
- [Astropy Galactocentric frame](https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactocentric.html): [frame conventions](web/app/astronomy/frames.ts) place the Sun approximately 8.122 kpc from the Galactic centre and 20.8 pc above the midplane. The Sun is a fixed reference in this view, not a simulation of its Galactic orbit.
- For a higher-accuracy comparison, use [JPL Horizons](https://ssd-api.jpl.nasa.gov/doc/horizons.html) geometric vectors (`VECTORS`, `CENTER=500@10`, `REF_PLANE=ECLIPTIC`, `VEC_CORR=NONE`, `OUT_UNITS=AU-D`) at the same TDB epoch. Compare Earth with target `3` (barycentre), not `399` (Earth centre). Use JPL’s planet-specific error estimates rather than expecting exact agreement with the fitted elements.

### Physical properties

- [JPL Planetary Physical Parameters](https://ssd.jpl.nasa.gov/planets/phys_par.html): `radiusKm` is **mean** (volume-equivalent) radius, not equatorial radius. `siderealOrbitYears` is the tabulated orbital period, separate from the position model. `siderealRotationHours` is the absolute sidereal period in days × 24, not the length of a solar day. Venus and Uranus already have retrograde tilts, so a second sign reversal would be wrong.
- [NASA Goddard Planetary Fact Sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/): `obliquityDeg` and `hasRings` come from the metric comparison table, matched by name. Tilts use the summary table’s precision. The renderer uses a shared tilt axis and caps spin speed; it does not predict which longitude faces the camera.
- [NASA PDS Ring-Moon Systems Node](https://pds-rings.seti.org/saturn/saturn_rings_table.html): Saturn’s rendered rings run from the C ring’s inner edge (74,491 km) to the A ring’s outer edge (136,770 km). The Cassini Division spans 117,500–122,050 km. All distances are from Saturn’s centre. The division is less opaque, not empty.
- [IAU 2015 Resolution B3](https://www.iau.org/common/Uploaded%20files/IAUGA2015-Resolution-B3-recommended-nominal-conversion.pdf): the Sun’s 695,700 km radius is a nominal conversion constant, not a time-dependent measurement.

### Appearance and rendering choices

[Payne et al., supplementary spectra](https://zenodo.org/records/17470005) provide `{planet}_albedo.csv` for each planet ([paper](https://doi.org/10.3847/PSJ/ae2feb)). The API interpolates the wavelength-dependent geometric albedo at 1 nm intervals. It averages 600–699, 500–599 and 400–499 nm respectively to produce `reflectanceRgb` for the renderer’s linear colour input. This three-band approximation is not a calibrated human-vision conversion or the paper’s colour reconstruction. The separate scalar `geometricAlbedo` displayed in the panel comes from JPL, not from an RGB channel.

[Display radii](web/app/astronomy/display.ts) are enlarged independently of orbital distance. The four ringed planets in this system get neutral procedural bands over the spectral tint. Only Saturn has detailed ring geometry. Material roughness, Sun glow, cloud patterns, ring shading and opacity in the [texture generator](web/app/solar-system/textures.ts) are artistic choices. No spacecraft surface maps are loaded.

## Observational imagery to evaluate next

These products are **candidates, not bundled assets**. Start with Earth and Mars: both have global maps that can be downsampled offline and checked for flipped longitude, pole orientation and seams.

- **Mercury:** [MESSENGER MDIS global colour mosaic, USGS](https://astrogeology.usgs.gov/search/map/mercury_messenger_mdis_global_color_mosaic_665m). The 1,000/750/430 nm filters map to RGB, so label it false colour. The [monochrome mosaic](https://astrogeology.usgs.gov/search/map/mercury_messenger_mdis_global_mosaic_250m) is an alternative for terrain detail.
- **Venus:** [JAXA Akatsuki UVI Level 3](https://darts.isas.jaxa.jp/en/datasets/darts:vco-00016/) maps cloud features in ultraviolet, with incomplete coverage per observation. [Magellan SAR, USGS](https://astrogeology.usgs.gov/search/map/venus_magellan_sar_fmap_left_look_global_mosaic_75m) reveals terrain through the clouds using radar. Keep them separate and label the wavelength or technique; neither shows the visible surface from space.
- **Earth:** [NASA Blue Marble: Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/) offers monthly composites from 2004 MODIS observations. Prefer a version without shaded relief so the renderer supplies lighting. This is seasonal land cover with processed oceans, not live weather.
- **Mars:** [Viking global colour mosaic, USGS](https://astrogeology.usgs.gov/search/map/mars_viking_global_color_mosaic_925m) is a simple cylindrical, three-band product. Document colour processing and any filled areas before calling it natural colour.
- **Jupiter, Saturn, Uranus and Neptune:** [Hubble OPAL at MAST](https://archive.stsci.edu/hlsp/opal) provides 360° maps per filter and observing rotation. Select matching observations, follow the cycle’s calibration README and preserve missing polar or ring-obscured regions. These are snapshots of changing atmospheres, not permanent surface markings.
- **Colour calibration for the four giants:** [PDS full-disc spectra](https://pds.nasa.gov/ds-view/pds/viewProfile.jsp?dsid=ESO-J%2FS%2FN%2FU-SPECTROPHOTOMETER-4-V2.0) can constrain the overall colour, not individual clouds. [Irwin et al. (2024)](https://academic.oup.com/mnras/article/527/4/11521/7511973) show that Neptune and Uranus are much closer in visible colour than strongly enhanced Voyager images suggest.

## Before adding a dataset or texture

Record its agency, mission, instrument, product ID/version, URL, observation date, units or filters, uncertainty or missing coverage, usage terms and required credit. Keep the conversion steps with the asset: projection, longitude convention, channel mapping, colour space, resampling and any gap filling. Identify the result in the viewer as observed, derived, enhanced/false colour or illustrative. Do not silently replace missing data with generated detail.
