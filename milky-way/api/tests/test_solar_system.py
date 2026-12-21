from datetime import UTC, datetime, timedelta

import pytest
import requests
from fastapi.testclient import TestClient

from app import solar_system as sol
from app.main import app


def table(*rows):
    return "<table>" + "".join(
        "<tr>" + "".join(f"<td>{cell}</td>" for cell in row) + "</tr>"
        for row in rows
    ) + "</table>"


@pytest.fixture
def sources(monkeypatch, tmp_path):
    # Synthetic inputs, not a copy of the production catalogue.
    names = sol.PLANETS
    retrograde = {"Venus", "Uranus"}
    orbits = "\n".join(
        f"{name} {index} 0.02 1 2 3 4\n0 0 0 360 0 0"
        for index, name in enumerate(names, 1)
    ).replace("Earth", "EM Bary")
    documents = {
        sol.SOURCES["orbit"][1]: (
            "<h4>Table 1</h4><p>J2000, 1800 AD - 2050 AD</p>"
            f"<pre>a e I L long.peri. long.node.\n{orbits}\nEM Bary = Earth/Moon Barycenter</pre>"
        ),
        sol.SOURCES["physical"][1]: table(
            ["Planet", "Mean Radius", "Sidereal Rotation Period", "Sidereal Orbital Period", "Geometric Albedo"],
            ["", "(km)", "(d)", "(y)", ""],
            *[[name, "1234 [D] ±1", -2 if name in retrograde else 2, 3, 0.42] for name in reversed(names)],
        ),
        sol.SOURCES["facts"][1]: table(
            ["", "MOON", *[name.upper() for name in names]],
            ["Obliquity to Orbit (degrees)", 1, *[120 if name in retrograde else 20 for name in names]],
            ["Ring System?", "No", *["Yes" if name == "Saturn" else "No" for name in names]],
        ),
        sol.SOURCES["rings"][1]: table(
            ["Feature", "Inner Boundary (km)", "Outer Boundary (km)"],
            ["C Ring", "3,000", "4,000"], ["Cassini Division", 5000, 6000], ["A Ring", 6000, 7000],
        ),
    }
    for name in names:
        documents[f"{sol.SOURCES['spectra'][1]}/files/{name.lower()}_albedo.csv"] = (
            "Wavelength,Albedo\n0.18,0.1\n0.18,0.2\n0.38,0.1\n0.55,0.3\n0.71,0.5\n1.2,0.2\n1.2,0.1"
        )
    monkeypatch.setattr(sol, "_fetch", documents.__getitem__)
    monkeypatch.setattr(sol, "CACHE", tmp_path / "catalogue.json")
    monkeypatch.setattr(sol, "_snapshot", None)
    monkeypatch.setattr(sol, "_retry_after", datetime.min.replace(tzinfo=UTC))
    return documents


def test_catalogue_joins_by_name_and_uses_measured_inputs(sources):
    response = TestClient(app).get("/solar-system")
    assert response.status_code == 200
    result = response.json()
    assert not result["stale"]
    assert result["host"]["radiusKm"] == 695700
    assert result["host"]["galactocentricPc"][0] == pytest.approx(-8122, abs=0.1)
    planets = {p["name"]: p for p in result["planets"]}
    assert tuple(planets) == sol.PLANETS
    assert planets["Earth"]["orbit"]["at"]["semiMajorAxisAu"] == 3
    assert planets["Earth"]["orbit"]["epochJd"] == 2451545
    assert planets["Earth"]["orbit"]["ratePerCentury"]["meanLongitudeDeg"] == 360
    assert planets["Venus"]["physical"] == {
        "radiusKm": 1234, "siderealRotationHours": 48, "siderealOrbitYears": 3, "obliquityDeg": 120,
    }
    appearance = planets["Saturn"]["appearance"]
    assert appearance["rings"]["gapKm"] == [5000, 6000]
    assert appearance["hasRings"] and appearance["geometricAlbedo"] == 0.42
    red, green, blue = appearance["reflectanceRgb"]
    assert red > green > blue


def test_warm_cache_and_failed_refresh(sources):
    first = sol.fetch_solar_system()
    sources.clear()
    assert sol.fetch_solar_system() == first
    sol._snapshot["fetchedAt"] -= timedelta(days=2)
    stale = sol.fetch_solar_system()
    assert stale["stale"] and stale["planets"] == first["planets"]


def test_restart_revalidates_saved_sources_without_network(sources):
    first = sol.fetch_solar_system()
    sources.clear()
    sol._snapshot = None
    assert sol.fetch_solar_system() == first


def test_corrupt_cache_is_replaced_by_a_live_download(sources):
    sol.CACHE.write_text("not json", encoding="utf-8")
    assert len(sol.fetch_solar_system()["planets"]) == 8


@pytest.mark.parametrize("source", ["orbit", "physical", "facts", "rings", "spectra"])
def test_rejects_broken_sources_without_substituting_data(sources, source):
    url = sol.SOURCES[source][1]
    if source == "spectra":
        url += "/files/earth_albedo.csv"
    sources[url] = "<html>Maintenance</html>"
    response = TestClient(app).get("/solar-system")
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "60"


def test_timeout_has_a_safe_error(monkeypatch, sources):
    def timeout(url):
        raise requests.Timeout("upstream details")

    monkeypatch.setattr(sol, "_fetch", timeout)
    response = TestClient(app).get("/solar-system")
    assert response.status_code == 503
    assert "upstream details" not in response.text
