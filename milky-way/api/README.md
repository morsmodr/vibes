# Milky Way API

FastAPI service for the Solar System catalogue and Gaia archive sample queries.

## Setup (PowerShell)

```powershell
cd milky-way/api
uv sync
```

## Run

```powershell
uv run uvicorn app.main:app --reload --port 8000
```

`GET /solar-system` downloads the [published source tables and spectra](../SOLAR_SYSTEM_SOURCES.md) on first use. Allow time for that first request. The server keeps a 24-hour cache in memory and under `.cache/` when writable. On a failed refresh, `stale: true` identifies the last good result. Without a usable snapshot the server returns HTTP 503 and waits one minute before retrying. `GET /health` never downloads data.

Run `uv run pytest` for offline checks. With the API running, set `$env:TEST_SOLAR_API='1'` in PowerShell and run `npm test` in `milky-way/web` to also check the live response against the viewer’s schema.
