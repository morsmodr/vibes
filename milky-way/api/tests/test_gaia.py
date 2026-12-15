"""Mocked Gaia sample query and API route tests."""

from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock

import pytest
import requests
from astroquery.exceptions import RemoteServiceError
from fastapi.testclient import TestClient

from app.gaia import (
    DR3_TABLE,
    DR4_TABLE,
    GaiaServiceFailure,
    GaiaTableUnavailable,
    GaiaTimeout,
    fetch_sample,
)
from app.main import app


def _fake_job(rows: list[dict[str, Any]]) -> MagicMock:
    job = MagicMock()
    job.get_results.return_value = rows
    return job


SAMPLE_ROWS = [
    {"source_id": 5853498713190525696, "ra": 45.0, "dec": -30.0},
    {"source_id": 5853498713190525697, "ra": 46.0, "dec": -29.0},
    {"source_id": 5853498713190525698, "ra": 47.0, "dec": -28.0},
    {"source_id": 5853498713190525699, "ra": 48.0, "dec": -27.0},
    {"source_id": 5853498713190525700, "ra": 49.0, "dec": -26.0},
]


def test_health_does_not_contact_gaia(monkeypatch: pytest.MonkeyPatch) -> None:
    fetch = MagicMock(side_effect=AssertionError("Health must not query Gaia"))
    monkeypatch.setattr("app.main.fetch_sample", fetch)
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    fetch.assert_not_called()


def test_fetch_sample_dr4_success() -> None:
    def launch_job(query: str) -> MagicMock:
        assert DR4_TABLE in query
        return _fake_job(SAMPLE_ROWS)

    sample = fetch_sample(launch_job=launch_job)
    assert sample.release == "DR4"
    assert sample.table == DR4_TABLE
    assert len(sample.stars) == 5
    assert sample.stars[0].source_id == "5853498713190525696"
    assert sample.stars[0].ra == 45.0
    assert sample.stars[0].dec == -30.0


@pytest.mark.parametrize("message", [
    "Invalid table name: gaiadr4.gaia_source",
    "Table 'gaiadr4.gaia_source' not found",
    'Table "gaiadr4.gaia_source" does not exist',
])
def test_fetch_sample_falls_back_to_dr3(message: str) -> None:
    calls: list[str] = []

    def launch_job(query: str) -> MagicMock:
        calls.append(query)
        if DR4_TABLE in query:
            raise RemoteServiceError(message)
        assert DR3_TABLE in query
        return _fake_job(SAMPLE_ROWS)

    sample = fetch_sample(launch_job=launch_job)
    assert sample.release == "DR3"
    assert sample.table == DR3_TABLE
    assert len(sample.stars) == 5
    assert len(calls) == 2


@pytest.mark.parametrize("error", [
    RemoteServiceError("TAP service temporarily unavailable"),
    requests.exceptions.HTTPError("404 Not Found"),
    RemoteServiceError("Column ra does not exist in table gaiadr4.gaia_source"),
    ConnectionResetError("Connection reset"),
])
def test_fetch_sample_archive_service_failure(error: Exception) -> None:
    launch_job = MagicMock(side_effect=error)

    with pytest.raises(GaiaServiceFailure):
        fetch_sample(launch_job=launch_job)
    launch_job.assert_called_once()
    assert DR4_TABLE in launch_job.call_args.args[0]


def test_fetch_sample_timeout() -> None:
    def launch_job(_query: str) -> MagicMock:
        raise requests.exceptions.Timeout("timed out")

    with pytest.raises(GaiaTimeout):
        fetch_sample(launch_job=launch_job)


def test_gaia_sample_endpoint_dr4(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.gaia import GaiaSample, GaiaStar

    def fake_fetch(**_kwargs: Any) -> GaiaSample:
        return GaiaSample(
            release="DR4",
            table=DR4_TABLE,
            stars=[
                GaiaStar(source_id="1", ra=10.0, dec=20.0),
                GaiaStar(source_id="2", ra=11.0, dec=21.0),
                GaiaStar(source_id="3", ra=12.0, dec=22.0),
                GaiaStar(source_id="4", ra=13.0, dec=23.0),
                GaiaStar(source_id="5", ra=14.0, dec=24.0),
            ],
        )

    monkeypatch.setattr("app.main.fetch_sample", fake_fetch)

    client = TestClient(app)
    response = client.get("/gaia/sample")
    assert response.status_code == 200
    body = response.json()
    assert body["release"] == "DR4"
    assert body["table"] == DR4_TABLE
    assert len(body["stars"]) == 5
    assert body["stars"][0]["source_id"] == "1"


def test_gaia_sample_endpoint_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(**_kwargs: Any) -> None:
        raise GaiaTimeout("Gaia archive request timed out")

    monkeypatch.setattr("app.main.fetch_sample", boom)
    client = TestClient(app)
    response = client.get("/gaia/sample")
    assert response.status_code == 504
    assert response.json()["detail"]["error"] == "timeout"


def test_gaia_sample_endpoint_service_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def boom(**_kwargs: Any) -> None:
        raise GaiaServiceFailure("TAP service temporarily unavailable")

    monkeypatch.setattr("app.main.fetch_sample", boom)
    client = TestClient(app)
    response = client.get("/gaia/sample")
    assert response.status_code == 502
    assert response.json()["detail"]["error"] == "service_failure"


def test_both_tables_unavailable() -> None:
    def launch_job(query: str) -> MagicMock:
        if DR4_TABLE in query:
            raise RemoteServiceError("Invalid table name: gaiadr4.gaia_source")
        raise RemoteServiceError("Invalid table name: gaiadr3.gaia_source")

    with pytest.raises(GaiaTableUnavailable):
        fetch_sample(launch_job=launch_job)
