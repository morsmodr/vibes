"""Gaia archive sample queries via Astroquery's TAP client."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

import requests
from astroquery.exceptions import RemoteServiceError
from astroquery.exceptions import TimeoutError as AstroqueryTimeoutError

Release = Literal["DR4", "DR3"]

DR4_TABLE = "gaiadr4.gaia_source"
DR3_TABLE = "gaiadr3.gaia_source"
SAMPLE_SIZE = 5

_TABLE_UNAVAILABLE_MARKERS = (
    "invalid table name",
    "unknown table",
    "no such table",
    "unresolved table",
    "table does not exist",
    "table not found",
    "table is unavailable",
)


class GaiaQueryError(Exception):
    """Base error for Gaia archive queries."""


class GaiaTimeout(GaiaQueryError):
    """Timed out contacting the Gaia archive."""


class GaiaServiceFailure(GaiaQueryError):
    """Gaia archive returned a service failure."""


class GaiaTableUnavailable(GaiaQueryError):
    """Requested Gaia table is not available on the archive."""


@dataclass(frozen=True)
class GaiaStar:
    source_id: str
    ra: float
    dec: float


@dataclass(frozen=True)
class GaiaSample:
    release: Release
    table: str
    stars: list[GaiaStar]


def _sample_query(table: str) -> str:
    return f"SELECT TOP {SAMPLE_SIZE} source_id, ra, dec FROM {table}"


def _is_table_unavailable(exc: BaseException, table: str) -> bool:
    # Normalize e.g. "Table 'gaiadr4.gaia_source' not found" without
    # mistaking an unavailable TAP service or a missing column for a table.
    message = str(exc).lower().replace("'", "").replace('"', "")
    message = message.replace(f"table {table}", "table")
    return any(marker in message for marker in _TABLE_UNAVAILABLE_MARKERS)


def _rows_to_stars(results: Any) -> list[GaiaStar]:
    stars: list[GaiaStar] = []
    for row in results:
        stars.append(
            GaiaStar(
                source_id=str(row["source_id"]),
                ra=float(row["ra"]),
                dec=float(row["dec"]),
            )
        )
    return stars


def _query_table(
    table: str,
    *,
    launch_job: Callable[..., Any] | None = None,
) -> list[GaiaStar]:
    try:
        if launch_job is None:
            # Importing Gaia fetches ESA status messages; keep startup offline.
            from astroquery.gaia import Gaia

            launch_job = Gaia.launch_job
        job = launch_job(_sample_query(table))
        results = job.get_results()
    except (AstroqueryTimeoutError, requests.exceptions.Timeout, TimeoutError) as exc:
        raise GaiaTimeout(str(exc) or "Gaia archive request timed out") from exc
    except (RemoteServiceError, requests.exceptions.RequestException) as exc:
        if _is_table_unavailable(exc, table):
            raise GaiaTableUnavailable(str(exc)) from exc
        raise GaiaServiceFailure(str(exc) or "Gaia archive service failure") from exc
    except OSError as exc:
        raise GaiaServiceFailure(str(exc) or "Could not connect to Gaia archive") from exc

    return _rows_to_stars(results)


def fetch_sample(*, launch_job: Callable[..., Any] | None = None) -> GaiaSample:
    """Fetch a fixed five-row sample, preferring DR4 and falling back to DR3."""
    try:
        stars = _query_table(DR4_TABLE, launch_job=launch_job)
        return GaiaSample(release="DR4", table=DR4_TABLE, stars=stars)
    except GaiaTableUnavailable:
        stars = _query_table(DR3_TABLE, launch_job=launch_job)
        return GaiaSample(release="DR3", table=DR3_TABLE, stars=stars)
