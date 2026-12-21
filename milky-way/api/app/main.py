from fastapi import FastAPI, HTTPException

from app.gaia import GaiaServiceFailure, GaiaTimeout, fetch_sample
from app.solar_system import CatalogueUnavailable, fetch_solar_system

app = FastAPI(title="Milky Way API", version="0.1.0")


@app.get("/")
def root() -> dict[str, str]:
    return {"service": "milky-way-api"}


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness check — does not contact ESA."""
    return {"status": "ok"}


@app.get("/solar-system")
def solar_system() -> dict:
    """Return one complete snapshot of the Sun and the eight planets."""
    try:
        return fetch_solar_system()
    except CatalogueUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail={"error": "catalogue_unavailable", "message": "Solar System sources unavailable."},
            headers={"Retry-After": "60"},
        ) from exc


@app.get("/gaia/sample")
def gaia_sample() -> dict:
    """Return a five-row sample from the Gaia DR4 main catalogue."""
    try:
        sample = fetch_sample()
    except GaiaTimeout as exc:
        raise HTTPException(
            status_code=504,
            detail={"error": "timeout", "message": str(exc)},
        ) from exc
    except GaiaServiceFailure as exc:
        raise HTTPException(
            status_code=502,
            detail={"error": "service_failure", "message": str(exc)},
        ) from exc

    return {
        "release": sample.release,
        "table": sample.table,
        "stars": [
            {
                "source_id": star.source_id,
                "ra": star.ra,
                "dec": star.dec,
            }
            for star in sample.stars
        ],
    }
