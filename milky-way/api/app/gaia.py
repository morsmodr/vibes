"""Gaia archive sample queries via Astroquery's TAP client."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

import requests
from astroquery.exceptions import RemoteServiceError
from astroquery.exceptions import TimeoutError as AstroqueryTimeoutError

DR4_TABLE = "gaiadr4.gaia_source"
SAMPLE_SIZE = 5
SAMPLE_QUERY = f"SELECT TOP {SAMPLE_SIZE} source_id, ra, dec FROM {DR4_TABLE}"


class GaiaQueryError(Exception):
    """Base error for Gaia archive queries."""


class GaiaTimeout(GaiaQueryError):
    """Timed out contacting the Gaia archive."""


class GaiaServiceFailure(GaiaQueryError):
    """Gaia archive returned a service failure."""


@dataclass(frozen=True)
class GaiaStar:
    source_id: str
    ra: float
    dec: float


@dataclass(frozen=True)
class GaiaSample:
    release: Literal["DR4"]
    table: str
    stars: list[GaiaStar]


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


def fetch_sample(*, launch_job: Callable[..., Any] | None = None) -> GaiaSample:
    """Fetch five sources exclusively from the Gaia DR4 main catalogue."""
    try:
        if launch_job is None:
            # Importing Gaia fetches ESA status messages; keep startup offline.
            from astroquery.gaia import Gaia

            launch_job = Gaia.launch_job
        job = launch_job(SAMPLE_QUERY)
        results = job.get_results()
    except (AstroqueryTimeoutError, requests.exceptions.Timeout, TimeoutError) as exc:
        raise GaiaTimeout(str(exc) or "Gaia archive request timed out") from exc
    except (RemoteServiceError, requests.exceptions.RequestException) as exc:
        raise GaiaServiceFailure(str(exc) or "Gaia archive service failure") from exc
    except OSError as exc:
        raise GaiaServiceFailure(str(exc) or "Could not connect to Gaia archive") from exc

    return GaiaSample(release="DR4", table=DR4_TABLE, stars=_rows_to_stars(results))
