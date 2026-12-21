# Milky Way roadmap

Start with the stars within **10 light-years of the Sun**. Watch the atlas grow to a search radius of **100,000 light-years**, compare the galaxy through different observatories, then zoom in to explore individual planetary systems.

> The darkness isn't empty. We just haven't mapped it yet.

Every star in the map must trace back to a real observation. Where reliable measurements run out, leave the sky dark. Darkness marks the limits of **this atlas**, not the limits of human observation or the absence of stars.

**Data provenance is a release requirement.** For each physical property, orbit and visual asset, record the source, units or image bands, applicable epoch and any processing. Distinguish observations from model predictions and artistic choices in the viewer. Start with the [Solar System source register](SOLAR_SYSTEM_SOURCES.md).

## Phase 1 — Our stellar neighbourhood

**First release:** Open on the Sun, explore the surrounding 10 light-years in 3D and zoom out to see how small our mapped neighbourhood is within the galaxy.

**Where we are today:** The web app checks API health on load. On demand, `GET /gaia/sample` uses FastAPI and Astroquery to request five identifiers and sky positions from `gaiadr4.gaia_source`. This tests connectivity. It does not yet select nearby stars or place them in 3D.

### First milestone — Our Solar System

Before importing other stars, render the Sun and its eight planets at `/solar-system`. This proves the Three.js rendering approach, materials, React components, camera controls and animation. It also sets the template for a host star and its planets that Phase 4 reuses for exoplanet systems.

- **Anchor the Sun in the galaxy.** Place the Sun at a documented Galactocentric position and show its distance and direction to the Galactic centre.
- **Keep planetary scales precise.** Compute planet positions relative to the Sun in astronomical units, with the ecliptic oriented relative to the Galactic frame. Never send galaxy-sized coordinates to the GPU.
- **Use real orbits.** Calculate positions from [NASA/JPL orbital elements](https://ssd.jpl.nasa.gov/planets/approx_pos.html) with an explicit epoch and supported date range.
- **Label what is enlarged.** Show orbital distances to scale, but enlarge the Sun and planets so they stay visible. Label the view **Distances to scale · Bodies enlarged · Approximate orbits**.
- **Explore the system.** Orbit, zoom, select and follow a planet, return to the Sun, pause and change the speed of time.

**Optional follow-up — true-size view.** Draw the Sun and planets at true physical scale, with selectable markers and focus zoom so tiny planets can still be found. Decide whether to build it after reviewing the enlarged view and the zoom levels it needs.

### Explore

- **Navigate.** Pan, rotate and zoom freely. Keep **Return to the Sun** available at every scale. Offer an optional boundary showing the current mapping radius.
- **Inspect a star.** Show its catalogue ID, distance from the Sun, uncertainty and available properties such as temperature and proper motion. Use measured brightness and colour where available. Mark missing values as unknown.
- **See our progress.** Keep a compact display of stars mapped, mapping radius, Sun-to-Galactic-centre distance, data source and last expansion date. Count stars in the published atlas, not just the points currently on screen.
- **Zoom beyond coverage.** Let the mapped stars recede into black space. Fade in the opening message with the caption “Current atlas coverage: [radius] light-years from the Sun.” Fade it out on the way back in. Never fill the gaps with generated stars or spiral arms.

### Place the neighbourhood in the galaxy

The **camera starts at the Sun**. The **coordinate origin is the Galactic centre**. Use a documented [Galactocentric frame](https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactocentric.html) from the first import. Record the adopted Sun-to-centre distance (about 26,500 light-years), the Sun’s height above the Galactic midplane and the reference epoch. Expanding coverage should never shift existing stars just to fit the view.

1. Select Gaia DR4 stars within a Sun-centred radius of 10 light-years (about 3.07 parsecs). Treat the Sun as an explicit reference point. Document catalogue gaps and quality cuts: the radius describes the search region, not a guarantee of completeness.
2. Combine right ascension and declination with a distance estimate. For precise, positive parallaxes, `distance_pc ≈ 1000 / parallax_mas`. Otherwise use a validated estimate or omit the source from the 3D map. Retain the uncertainty.
3. Transform positions into the shared Galactic frame. Preserve each Gaia `source_id` as a string to avoid losing digits in JavaScript, and pair it with its catalogue release.

### Prepare for expansion and Rewind

Record history **from the first import**. Keep a reproducible snapshot or change set for each version, including additions, corrections and removals. Record import and publication dates, data sources and releases, selection criteria, coordinate frame, coverage region, stars added and total stars. Counts alone cannot reconstruct an earlier map.

Keep a star’s identity separate from individual survey measurements. Later phases can then attach observations from other catalogues and link multiple planets to the same host.

**Phase 1 is complete when** a visitor can inspect a nearby star, zoom beyond the 10-light-year boundary, understand the darkness and return to the Sun. The first published map can be reproduced from its saved data.

## Phase 2 — Mapping the Milky Way

**Goal:** Expand the search radius from 10 to 100,000 light-years around the Sun. This is a target for how far we search, not a promise to map every star within that distance.

### Grow the atlas

Suggested radii in light-years: **10 → 100 → 500 → 1,000 → 2,000 → 4,000 → 8,000 → 16,000 → 32,000 → 64,000 → 100,000**.

Adjust intermediate steps based on measurement quality, star density and rendering performance. Publish each expansion as a new version and document where dust, survey limits or uncertain distances leave gaps.

- Import stars in batches, index them by region and cache published data so navigation never depends on live archive queries.
- Load only the detail needed at the current zoom level. Use GPU rendering to move between a galaxy-wide view and individual stars while preserving their relative positions.
- Distinguish regions still loading from regions the atlas has not mapped. Indicate when the view shows a sample rather than every mapped star.

### Rewind

Offer two ways to play back the map and export a time-lapse video:

- **By date — how we built the atlas.** Replay published versions in order. Show the release date, coverage radius and star count as they actually changed. These dates describe the project, not when the stars formed or when Gaia observed them.
- **By distance — a journey from the Sun.** Choose one atlas version and reveal stars in order of distance from the Sun. Pull the camera back as the radius grows. Show light-years and a running star count instead of calendar dates.

**Phase 2 is complete when** the published search reaches 100,000 light-years, visitors can navigate back to individual stars, and both Rewind modes can be played and exported. Phase 3 can begin while the atlas is still expanding.

## Phase 3 — A multi-observatory Milky Way

**Goal:** Let visitors compare what different observatories reveal about the same region. Start with one complementary layer, such as infrared observations from NASA’s WISE mission or a dust map from ESA’s Planck mission. Later additions could include X-ray sources from NASA’s Chandra observatory and catalogues of star clusters, nebulae and supernova remnants.

- Let visitors toggle layers in Explore and see each layer’s source, wavelength, resolution and coverage.
- Match overlapping catalogues before counting objects. Preserve the origin and uncertainty of each measurement, including disagreements between surveys.
- Keep 2D sky maps distinct from objects with measured 3D positions. An image can reveal structure along a line of sight without telling us how far away it is.
- Version each layer so Rewind can reproduce what the atlas showed at a given date.

**Phase 3 is complete when** a visitor can compare the Gaia view with a second survey of the same region, identify what the new layer reveals and switch it off without changing the underlying star map. Rewind preserves the layer’s publication history.

## Phase 4 — Worlds beyond our own

**Goal:** Select a host star in Explore, move from light-years to astronomical units, visit its planetary system and return to the same view.

- **Gaia candidates:** Query `gaiadr4.gaia_exoplanet_candidates`. [ESA reports roughly 9,600 candidates](https://www.cosmos.esa.int/web/gaia/dr4-exoplanets) detected through stellar wobble, transits or radial velocity. A candidate is not necessarily a confirmed planet.
- **Confirmed planets:** Use the [NASA Exoplanet Archive](https://exoplanetarchive.ipac.caltech.edu/docs/API_PS_columns.html) for planet names, masses, radii and orbital properties. Match hosts using [Gaia DR4 identifiers](https://exoplanetarchive.ipac.caltech.edu/docs/GaiaMission.html) where available. A host can have several planets, so reconcile overlapping records at the planet level.
- **System view:** Highlight host stars and let users inspect each planet and its orbit. Show confirmation status and data source. Label illustrative orbits when measurements are incomplete, and distinguish “no catalogued planets” from “no planets.”

**Phase 4 is complete when** a visitor can explore a multi-planet system, distinguish confirmed planets from candidates and return to the host star without losing their place.
