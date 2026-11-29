#!/usr/bin/env python3
"""Build walkable transfer links between Surrey bus stops.

This supports route planning where two services use different ATCO platforms
at the same interchange or at stops a short walk apart.

Inputs:
- data/derived/surrey-gtfs.sqlite
- data/derived/surrey-route-index.json
  (falls back to public/data/surrey-route-index.json)

Output:
- data/derived/surrey-transfer-links.json
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DATABASE = Path("data/derived/surrey-gtfs.sqlite")
ROUTE_INDEX_CANDIDATES = [
    Path("data/derived/surrey-route-index.json"),
    Path("public/data/surrey-route-index.json"),
]
OUTPUT = Path("data/derived/surrey-transfer-links.json")

MAX_NEARBY_DISTANCE_M = 250
MAX_SAME_NAME_DISTANCE_M = 700
MAX_LINKS_PER_STOP = 16
GRID_SIZE_DEGREES = 0.003


def normalise_name(value: str) -> str:
    value = value.lower()
    value = re.sub(
        r"\b(stop|bus station|railway station|station|opp|opposite|adj|near)\b",
        " ",
        value,
    )
    value = re.sub(r"[^a-z0-9]+", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def haversine_m(
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
) -> float:
    radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(delta_phi / 2) ** 2
        + math.cos(phi1)
        * math.cos(phi2)
        * math.sin(delta_lambda / 2) ** 2
    )

    return 2 * radius_m * math.atan2(
        math.sqrt(a),
        math.sqrt(1 - a),
    )


def load_route_index() -> dict[str, Any]:
    for candidate in ROUTE_INDEX_CANDIDATES:
        if candidate.exists():
            return json.loads(
                candidate.read_text(encoding="utf-8")
            )

    raise SystemExit(
        "Could not find data/derived/surrey-route-index.json "
        "or public/data/surrey-route-index.json"
    )


def resolve_column(
    columns: set[str],
    candidates: list[str],
    required: bool = True,
) -> str | None:
    for candidate in candidates:
        if candidate in columns:
            return candidate

    if required:
        raise SystemExit(
            f"Could not find any of these stop columns: {candidates}"
        )

    return None


def main() -> None:
    if not DATABASE.exists():
        raise SystemExit(f"Missing database: {DATABASE}")

    route_index = load_route_index()
    indexed_atcos = set(route_index.get("stops", {}).keys())

    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row

    try:
        columns = {
            row[1]
            for row in connection.execute(
                "PRAGMA table_info(stops)"
            ).fetchall()
        }

        stop_id_column = resolve_column(
            columns,
            ["stop_id"],
        )
        atco_column = resolve_column(
            columns,
            ["atco_code", "atco", "stop_code"],
            required=False,
        )
        name_column = resolve_column(
            columns,
            ["stop_name", "name"],
        )
        lat_column = resolve_column(
            columns,
            ["stop_lat", "latitude", "lat"],
        )
        lon_column = resolve_column(
            columns,
            ["stop_lon", "longitude", "lon", "lng"],
        )
        location_type_column = resolve_column(
            columns,
            ["location_type"],
            required=False,
        )

        atco_expression = (
            f"COALESCE({atco_column}, {stop_id_column})"
            if atco_column
            else stop_id_column
        )

        where_parts = [
            f"{atco_expression} LIKE '400044%'",
            f"{lat_column} IS NOT NULL",
            f"{lon_column} IS NOT NULL",
        ]

        if location_type_column:
            where_parts.append(
                f"COALESCE({location_type_column}, 0) = 0"
            )

        query = f"""
        SELECT
            {atco_expression} AS atco,
            {name_column} AS name,
            {lat_column} AS lat,
            {lon_column} AS lon
        FROM stops
        WHERE {' AND '.join(where_parts)}
        """

        raw_rows = connection.execute(query).fetchall()
    finally:
        connection.close()

    stops: dict[str, dict[str, Any]] = {}

    for row in raw_rows:
        atco = str(row["atco"] or "").strip()

        if not atco or atco not in indexed_atcos:
            continue

        try:
            lat = float(row["lat"])
            lon = float(row["lon"])
        except (TypeError, ValueError):
            continue

        name = str(row["name"] or indexed_atcos).strip()

        stops[atco] = {
            "atco": atco,
            "name": name,
            "normalisedName": normalise_name(name),
            "lat": lat,
            "lon": lon,
        }

    if not stops:
        raise SystemExit("No indexed Surrey stops with coordinates were found.")

    grid: dict[tuple[int, int], list[str]] = defaultdict(list)

    for atco, stop in stops.items():
        cell = (
            math.floor(stop["lat"] / GRID_SIZE_DEGREES),
            math.floor(stop["lon"] / GRID_SIZE_DEGREES),
        )
        grid[cell].append(atco)

    links: dict[str, list[dict[str, Any]]] = {}

    for atco, stop in stops.items():
        cell_lat = math.floor(
            stop["lat"] / GRID_SIZE_DEGREES
        )
        cell_lon = math.floor(
            stop["lon"] / GRID_SIZE_DEGREES
        )

        candidates: list[dict[str, Any]] = []

        for lat_offset in (-1, 0, 1):
            for lon_offset in (-1, 0, 1):
                for other_atco in grid.get(
                    (
                        cell_lat + lat_offset,
                        cell_lon + lon_offset,
                    ),
                    [],
                ):
                    if other_atco == atco:
                        continue

                    other = stops[other_atco]
                    distance_m = haversine_m(
                        stop["lat"],
                        stop["lon"],
                        other["lat"],
                        other["lon"],
                    )

                    same_name = bool(
                        stop["normalisedName"]
                        and stop["normalisedName"]
                        == other["normalisedName"]
                    )

                    allowed = (
                        distance_m <= MAX_NEARBY_DISTANCE_M
                        or (
                            same_name
                            and distance_m
                            <= MAX_SAME_NAME_DISTANCE_M
                        )
                    )

                    if not allowed:
                        continue

                    candidates.append(
                        {
                            "atco": other_atco,
                            "name": other["name"],
                            "distanceM": int(round(distance_m)),
                            "walkMins": max(
                                1,
                                int(math.ceil(distance_m / 80)),
                            ),
                            "reason": (
                                "same_stop_name"
                                if same_name
                                else "nearby_stop"
                            ),
                        }
                    )

        candidates.sort(
            key=lambda item: (
                item["distanceM"],
                item["name"].lower(),
                item["atco"],
            )
        )

        links[atco] = candidates[:MAX_LINKS_PER_STOP]

    link_count = sum(len(items) for items in links.values())
    stops_with_links = sum(
        1 for items in links.values() if items
    )

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "rules": {
            "nearbyDistanceM": MAX_NEARBY_DISTANCE_M,
            "sameNameDistanceM": MAX_SAME_NAME_DISTANCE_M,
            "walkingSpeedMPerMin": 80,
            "maxLinksPerStop": MAX_LINKS_PER_STOP,
        },
        "summary": {
            "stopCount": len(stops),
            "stopsWithTransferLinks": stops_with_links,
            "directedTransferLinkCount": link_count,
        },
        "links": links,
    }

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )

    print("Transfer-link summary")
    for key, value in payload["summary"].items():
        print(f"{key}: {value}")

    print(f"Output: {OUTPUT}")

    examples = [
        "40004412042B",
        "40004404047A",
        "40004404047B",
    ]

    print("\nRelevant stop links")

    for example in examples:
        name = stops.get(example, {}).get("name", example)
        print(f"{name} ({example})")

        for link in links.get(example, [])[:8]:
            print(
                f"  {link['distanceM']} m / "
                f"{link['walkMins']} min → "
                f"{link['name']} ({link['atco']})"
            )


if __name__ == "__main__":
    main()
