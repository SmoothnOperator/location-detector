"""Build-time snapshot generator for GitHub Pages static deployments.

Fetches global aircraft using stdlib-only `flights_utils.get_all_flights()` and
writes a slim JSON payload directly into `frontend/out/data/flights_snapshot.json`
(git-ignored build artifact — never committed to git).

On GitHub Pages (no FastAPI backend), browsers cannot call OpenSky / adsb.lol /
adsb.fi directly due to CORS and HTTP 429 limits, so this snapshot ensures real
global aircraft figures render immediately with honest snapshot timestamping.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from flights_utils import get_all_flights

KEEP_FIELDS = (
    "id",
    "callsign",
    "country",
    "country_iso",
    "lat",
    "lon",
    "altitude_m",
    "velocity_ms",
    "track",
    "vertical_rate_ms",
    "squawk",
    "registration",
    "aircraft_type",
    "category",
    "status",
    "status_label",
    "emergency",
    "on_ground",
    "source",
)


def build_snapshot(out_path: Path) -> int:
    data = get_all_flights()
    raw_items = data.get("items") or []
    slim_items = [
        {k: item.get(k) for k in KEEP_FIELDS if item.get(k) is not None}
        for item in raw_items
        if item.get("lat") is not None and item.get("lon") is not None
    ]

    if not slim_items:
        print("Warning: upstream aviation feeds returned 0 aircraft; skipping snapshot write.")
        return 0

    payload = {
        "layer": "flights",
        "snapshot": True,
        "count": len(slim_items),
        "total_global": data.get("total_global") or len(slim_items),
        "updated_at": data.get("updated_at"),
        "countries_active": data.get("countries_active") or 0,
        "counts": data.get("counts") or {},
        "status_counts": data.get("status_counts") or {},
        "countries": data.get("countries") or [],
        "sources": data.get("sources") or [],
        "items": slim_items,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False),
        encoding="utf-8",
    )
    size_kb = out_path.stat().st_size / 1024
    print(
        f"Wrote {len(slim_items)} aircraft ({payload['countries_active']} countries) "
        f"-> {out_path} ({size_kb:.1f} KB)"
    )
    return len(slim_items)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build slim flights snapshot for GitHub Pages")
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "frontend" / "out" / "data" / "flights_snapshot.json",
    )
    args = parser.parse_args()
    build_snapshot(args.out)


if __name__ == "__main__":
    main()
