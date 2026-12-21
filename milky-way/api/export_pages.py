"""Export the same validated catalogue as GET /solar-system for GitHub Pages."""

import json
from pathlib import Path

from app.solar_system import fetch_solar_system


if __name__ == "__main__":
    system = fetch_solar_system()
    if system["stale"]:
        raise SystemExit("Refresh failed; keeping the existing Pages catalogue.")
    system["fetchedAt"] = system["fetchedAt"].isoformat()
    output = Path(__file__).resolve().parents[1] / "web" / "pages" / "solar-system.json"
    output.write_text(json.dumps(system, indent=2, allow_nan=False) + "\n", encoding="utf-8")
