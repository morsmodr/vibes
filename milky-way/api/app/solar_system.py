"""Build the Solar System catalogue from published tables, not per-frame queries."""

import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from io import StringIO
from math import isfinite, sqrt
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

import numpy as np
import requests
from astropy.constants import R_sun
from astropy.coordinates import galactocentric_frame_defaults
from astropy.time import Time
from bs4 import BeautifulSoup


logger = logging.getLogger(__name__)
CACHE = Path(__file__).resolve().parents[1] / ".cache" / "solar-system-v1.json"
SOURCES = {
    "orbit": ("JPL orbital elements (Table 1)", "https://ssd.jpl.nasa.gov/planets/approx_pos.html"),
    "physical": ("JPL radii, periods and albedo", "https://ssd.jpl.nasa.gov/planets/phys_par.html"),
    "facts": ("NASA Planetary Fact Sheet", "https://nssdc.gsfc.nasa.gov/planetary/factsheet/"),
    "rings": ("PDS Saturn ring radii", "https://pds-rings.seti.org/saturn/saturn_rings_table.html"),
    "spectra": ("Payne et al. reflectance spectra", "https://zenodo.org/records/17470005"),
    "sun": ("Astropy solar constants", "https://docs.astropy.org/en/stable/constants/index.html"),
    "frame": ("Astropy Galactic frame", "https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactocentric.html"),
}
PLANETS = ("Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune")
ELEMENTS = (
    "semiMajorAxisAu", "eccentricity", "inclinationDeg", "meanLongitudeDeg",
    "longitudeOfPerihelionDeg", "longitudeOfAscendingNodeDeg",
)


class CatalogueUnavailable(Exception):
    """An upstream source failed or no longer matches its published format."""


def _fetch(url: str) -> str:
    response = requests.get(url, timeout=(5, 15))
    response.raise_for_status()
    return response.content.decode("utf-8", errors="replace")


def _orbits(html: str) -> tuple[dict, list[float]]:
    doc = BeautifulSoup(html, "html.parser")
    heading = doc.find(["h2", "h3", "h4", "h5"], string=re.compile(r"^\s*Table 1\s*$"))
    block = heading.find_next("pre") if heading else None
    if not block or "long.peri." not in block.text:
        raise ValueError("JPL Table 1 missing")
    caption = block.find_previous("p")
    years = re.findall(r"(\d{4})\s+AD", caption.text if caption else "")
    if len(years) != 2 or "J2000" not in caption.text or years[0] >= years[1]:
        raise ValueError("Unrecognised JPL epoch or validity range")
    valid = [float(Time(f"{year}-01-01", scale="tdb").jd) for year in years]
    lines = [line.split() for line in block.text.replace("EM Bary", "Earth").splitlines() if line.strip()]
    orbits = {}
    for index, row in enumerate(lines):
        if row[0] not in PLANETS or len(row) != 7:
            continue
        values = list(map(float, row[1:]))
        rates = list(map(float, lines[index + 1]))
        if not all(map(isfinite, values + rates)) or values[0] <= 0 or not 0 <= values[1] < 1:
            raise ValueError("Invalid orbital elements")
        orbits[row[0]] = {
            "epochJd": float(Time("J2000", scale="tdb").jd),
            "at": dict(zip(ELEMENTS, values, strict=True)),
            "ratePerCentury": dict(zip(ELEMENTS, rates, strict=True)),
        }
    return orbits, valid


def _table(html: str, header: str) -> list[list[str]]:
    for table in BeautifulSoup(html, "html.parser").select("table"):
        rows = [
            [" ".join(c.get_text(" ", strip=True).split()) for c in tr.select("th,td")]
            for tr in table.select("tr")
        ]
        if rows and header in rows[0]:
            return rows
    raise ValueError(f"Missing source table: {header}")


def _physical(html: str, facts: str) -> dict:
    headers, units, *rows = _table(html, "Geometric Albedo")
    columns = ["Mean Radius", "Sidereal Rotation Period", "Sidereal Orbital Period", "Geometric Albedo"]
    indices = [headers.index(key) for key in columns]
    if [units[i] for i in indices[:3]] != ["(km)", "(d)", "(y)"]:
        raise ValueError("Unexpected JPL units")
    names, *properties = _table(facts, "MERCURY")
    fields = {row[0]: row for row in properties if row}
    result = {}
    for row in rows:
        if not row or row[0] not in PLANETS:
            continue
        name = row[0]
        # Strip footnotes and uncertainty suffixes, not the retrograde sign.
        radius, days, years, albedo = (float(row[i].split()[0]) for i in indices)
        col = names.index(name.upper())
        tilt = float(fields["Obliquity to Orbit (degrees)"][col])
        ringed = fields["Ring System?"][col].lower()
        if (not all(map(isfinite, (radius, days, years, albedo, tilt)))
                or radius <= 0 or days == 0 or years <= 0 or albedo <= 0
                or not 0 <= tilt <= 180 or (days < 0) != (tilt > 90)
                or ringed not in ("yes", "no")):
            raise ValueError(f"Invalid physical parameters for {name}")
        result[name] = {
            "physical": {
                "radiusKm": radius, "siderealOrbitYears": years,
                # The tilt encodes retrograde spin. Don't reverse it twice.
                "siderealRotationHours": abs(days) * 24, "obliquityDeg": tilt,
            },
            "appearance": {"geometricAlbedo": albedo, "hasRings": ringed == "yes"},
        }
    return result


def _rings(html: str) -> dict:
    headers, *rows = _table(html, "Inner Boundary (km)")
    inner = headers.index("Inner Boundary (km)")
    outer = headers.index("Outer Boundary (km)")
    features = {r[0]: r for r in rows if r}

    def boundary(feature: str, column: int) -> int:
        return int(features[feature][column].replace(",", ""))

    start = boundary("C Ring", inner)
    end = boundary("A Ring", outer)
    gap = [boundary("Cassini Division", column) for column in (inner, outer)]
    if not 0 < start < gap[0] < gap[1] < end:
        raise ValueError("Invalid Saturn ring boundaries")
    return {"innerKm": start, "outerKm": end, "gapKm": gap}


def _reflectance(csv: str) -> list[float]:
    """Approximate linear RGB from equally sampled wavelength bands, not true colour."""
    header, _, body = csv.partition("\n")
    if header.strip() != "Wavelength,Albedo":
        raise ValueError("Unrecognised spectrum")
    wavelength, albedo = np.loadtxt(StringIO(body), delimiter=",", unpack=True, ndmin=2)
    # Some spectra have duplicate wavelengths at UV and infrared instrument
    # boundaries. Keep the visible range and a margin for interpolation only.
    mask = (wavelength >= 0.35) & (wavelength <= 0.75)
    wavelength, albedo = wavelength[mask], albedo[mask]
    if (len(wavelength) < 2 or not np.all(np.diff(wavelength) > 0)
            or wavelength[0] > 0.4 or wavelength[-1] < 0.7):
        raise ValueError("Missing visible spectrum")
    # Input is in micrometres. Average 1 nm samples so dense regions don't dominate.
    visible = np.interp(np.arange(400, 700) / 1000, wavelength, albedo)
    if not np.isfinite(visible).all() or np.any(visible < 0) or not visible.any():
        raise ValueError("Invalid visible reflectance")
    return visible.reshape(3, 100).mean(axis=1)[::-1].tolist()


def _assemble(raw: dict[str, str], fetched_at: datetime) -> dict:
    orbits, valid = _orbits(raw["orbit"])
    data = _physical(raw["physical"], raw["facts"])
    data["Saturn"]["appearance"]["rings"] = _rings(raw["rings"])
    planets = []
    for name in PLANETS:
        data[name]["appearance"]["reflectanceRgb"] = _reflectance(raw[name])
        planets.append({
            "id": name.lower(), "name": name, "status": "confirmed",
            "orbit": orbits[name], **data[name],
        })
    frame = galactocentric_frame_defaults.get_from_registry("v4.0")["parameters"]
    distance = frame["galcen_distance"].to_value("pc")
    height = frame["z_sun"].to_value("pc")
    return {
        "id": "sol", "name": "Solar System", "orbitFrame": "ecliptic-j2000",
        "host": {
            "id": "sun", "name": "Sun", "radiusKm": float(R_sun.to_value("km")),
            "galactocentricPc": [-sqrt(distance**2 - height**2), 0, float(height)],
        },
        "validRangeJd": valid, "planets": planets,
        "sources": [{"name": name, "url": url} for name, url in SOURCES.values()],
        "fetchedAt": fetched_at,
    }


def _restore() -> dict | None:
    # Re-parse the original inputs so cached data passes the same checks as a download.
    try:
        raw = json.loads(CACHE.read_text(encoding="utf-8"))
        fetched_at = datetime.fromisoformat(raw["fetchedAt"])
        if fetched_at.tzinfo is None or not all(isinstance(v, str) for v in raw.values()):
            return None
        return _assemble(raw, fetched_at)
    except FileNotFoundError:
        return None
    except (OSError, ValueError, IndexError, KeyError, TypeError) as exc:
        logger.warning("Ignoring unreadable solar catalogue cache: %s", exc)
        return None


def _load() -> dict:
    urls = {key: SOURCES[key][1] for key in ("orbit", "physical", "facts", "rings")}
    for name in PLANETS:
        urls[name] = f"{SOURCES['spectra'][1]}/files/{name.lower()}_albedo.csv"
    with ThreadPoolExecutor(max_workers=6) as pool:
        raw = dict(zip(urls, pool.map(_fetch, urls.values()), strict=True))
    fetched_at = datetime.now(UTC)
    snapshot = _assemble(raw, fetched_at)
    # Only publish a complete snapshot. Read-only deployments still get the memory cache.
    tmp = None
    try:
        CACHE.parent.mkdir(exist_ok=True)
        with NamedTemporaryFile("w", dir=CACHE.parent, delete=False, encoding="utf-8") as out:
            tmp = Path(out.name)
            json.dump({**raw, "fetchedAt": fetched_at.isoformat()}, out)
        tmp.replace(CACHE)
    except OSError as exc:
        logger.warning("Cannot persist solar catalogue cache: %s", exc)
        if tmp:
            tmp.unlink(missing_ok=True)
    return snapshot


_lock = Lock()
_snapshot: dict | None = None
_retry_after = datetime.min.replace(tzinfo=UTC)


def fetch_solar_system() -> dict:
    """Refresh daily per worker. Only replace a complete, validated snapshot."""
    global _snapshot, _retry_after
    with _lock:
        now = datetime.now(UTC)
        if _snapshot is None and now >= _retry_after:
            _snapshot = _restore()
        if _snapshot and now - _snapshot["fetchedAt"] < timedelta(days=1):
            return {**_snapshot, "stale": False}
        if now >= _retry_after:
            try:
                _snapshot = _load()
                return {**_snapshot, "stale": False}
            except (requests.RequestException, ValueError, IndexError, KeyError) as exc:
                logger.warning("Solar catalogue refresh failed: %s", exc)
                _retry_after = datetime.now(UTC) + timedelta(minutes=1)
                if not _snapshot:
                    raise CatalogueUnavailable from exc
        if _snapshot:
            return {**_snapshot, "stale": True}
        raise CatalogueUnavailable
