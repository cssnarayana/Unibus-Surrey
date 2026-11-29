#!/usr/bin/env python3
"""Export the Surrey stop search index from the existing GTFS SQLite file."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

DATABASE = Path("data/derived/surrey-gtfs.sqlite")
OUTPUT = Path("public/data/surrey-stops.json")

# Existing UniBus Surrey stops use this ATCO prefix.
# Add another prefix here only if your verified Surrey data requires it.
ATCO_PREFIXES = ("400044",)

# Fallback coverage used only when the prefix query returns unexpectedly few rows.
FALLBACK_BOUNDS = {
    "min_lat": 51.05,
    "max_lat": 51.52,
    "min_lon": -0.95,
    "max_lon": 0.05,
}

MIN_EXPECTED_PREFIX_ROWS = 100


def fetch_prefix_stops(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    conditions = " OR ".join(
        "COALESCE(atco_code, stop_id) LIKE ?"
        for _ in ATCO_PREFIXES
    )

    parameters = tuple(
        f"{prefix}%"
        for prefix in ATCO_PREFIXES
    )

    query = f"""
        SELECT
            stop_id,
            stop_code,
            COALESCE(atco_code, stop_id) AS atco_code,
            stop_name,
            stop_lat,
            stop_lon
        FROM stops
        WHERE
            COALESCE(location_type, 0) = 0
            AND stop_lat IS NOT NULL
            AND stop_lon IS NOT NULL
            AND ({conditions})
        ORDER BY stop_name, atco_code
    """

    return connection.execute(
        query,
        parameters,
    ).fetchall()


def fetch_fallback_stops(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    query = """
        SELECT
            stop_id,
            stop_code,
            COALESCE(atco_code, stop_id) AS atco_code,
            stop_name,
            stop_lat,
            stop_lon
        FROM stops
        WHERE
            COALESCE(location_type, 0) = 0
            AND stop_lat BETWEEN ? AND ?
            AND stop_lon BETWEEN ? AND ?
        ORDER BY stop_name, atco_code
    """

    bounds = FALLBACK_BOUNDS

    return connection.execute(
        query,
        (
            bounds["min_lat"],
            bounds["max_lat"],
            bounds["min_lon"],
            bounds["max_lon"],
        ),
    ).fetchall()


def serialise(rows: list[sqlite3.Row]) -> list[dict[str, object]]:
    by_key: dict[str, dict[str, object]] = {}

    for row in rows:
        atco_code = str(
            row["atco_code"] or row["stop_id"]
        ).strip()

        stop_id = str(row["stop_id"]).strip()
        name = str(row["stop_name"]).strip()

        if not atco_code or not stop_id or not name:
            continue

        key = atco_code.lower()

        by_key[key] = {
            "stopId": stop_id,
            "stopCode": (
                str(row["stop_code"]).strip()
                if row["stop_code"]
                else None
            ),
            "atcoCode": atco_code,
            "name": name,
            "lat": float(row["stop_lat"]),
            "lon": float(row["stop_lon"]),
        }

    return sorted(
        by_key.values(),
        key=lambda stop: (
            str(stop["name"]).lower(),
            str(stop["atcoCode"]).lower(),
        ),
    )


def main() -> None:
    if not DATABASE.exists():
        raise SystemExit(
            f"Database not found: {DATABASE}"
        )

    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row

    try:
        rows = fetch_prefix_stops(connection)

        used_fallback = False

        if len(rows) < MIN_EXPECTED_PREFIX_ROWS:
            print(
                "Warning: the ATCO-prefix query returned "
                f"only {len(rows)} rows. Using the configured "
                "coverage bounds as a fallback."
            )
            rows = fetch_fallback_stops(connection)
            used_fallback = True
    finally:
        connection.close()

    stops = serialise(rows)

    OUTPUT.parent.mkdir(
        parents=True,
        exist_ok=True,
    )

    OUTPUT.write_text(
        json.dumps(
            stops,
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )

    print(f"Exported {len(stops):,} stops")
    print(f"Output: {OUTPUT}")
    print(
        "Filter:",
        (
            "fallback geographic coverage"
            if used_fallback
            else "ATCO prefix "
            + ", ".join(ATCO_PREFIXES)
        ),
    )

    print("\nFirst five stops:")
    for stop in stops[:5]:
        print(
            stop["atcoCode"],
            "-",
            stop["name"],
        )


if __name__ == "__main__":
    main()
