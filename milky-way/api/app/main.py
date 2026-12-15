from fastapi import FastAPI, HTTPException

from app.gaia import (
    GaiaServiceFailure,
    GaiaTableUnavailable,
    GaiaTimeout,
    fetch_sample,
)

app = FastAPI(title="Milky Way API", version="0.1.0")


@app.get("/")
def root() -> dict[str, str]:
    return {"service": "milky-way-api"}


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness check — does not contact ESA."""
    return {"status": "ok"}


@app.get("/gaia/sample")
def gaia_sample() -> dict:
    """Return a five-row Gaia sample, preferring DR4 with DR3 fallback."""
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
    except GaiaTableUnavailable as exc:
        # Both DR4 and DR3 unavailable (DR3 raise after DR4 fallback exhausted).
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
