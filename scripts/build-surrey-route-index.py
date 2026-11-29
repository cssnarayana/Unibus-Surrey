#!/usr/bin/env python3
"""Build a Surrey stop-to-route index from the existing GTFS SQLite database."""

from __future__ import annotations

import csv
import json
import sqlite3
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

DATABASE = Path("data/derived/surrey-gtfs.sqlite")
JSON_OUTPUT = Path("public/data/surrey-route-index.json")
CSV_OUTPUT = Path("data/derived/surrey-routes.csv")

SURREY_ATCO_PREFIX = "400044%"

QUERY = """
SELECT DISTINCT
    s.stop_id,
    COALESCE(s.atco_code, s.stop_id) AS atco_code,
    s.stop_name,
    r.route_id,
    r.route_short_name,
    r.route_long_name,
    COALESCE(r.operator_ref, r.agency_id, '') AS operator_ref,
    COALESCE(r.operator_name, a.agency_name, '') AS operator_name
FROM stops AS s
JOIN stop_times AS st
  ON st.stop_id = s.stop_id
JOIN trips AS t
  ON t.trip_id = st.trip_id
JOIN routes AS r
  ON r.route_id = t.route_id
LEFT JOIN agencies AS a
  ON a.agency_id = r.agency_id
WHERE
    COALESCE(s.location_type, 0) = 0
    AND COALESCE(s.atco_code, s.stop_id) LIKE ?
ORDER BY
    operator_name,
    route_short_name,
    stop_name,
    atco_code
"""


def clean(value: object) -> str:
    return str(value or "").strip()


def main() -> None:
    if not DATABASE.exists():
        raise SystemExit(f"Database not found: {DATABASE}")

    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row

    try:
        rows = connection.execute(
            QUERY,
            (SURREY_ATCO_PREFIX,),
        ).fetchall()
    finally:
        connection.close()

    if not rows:
        raise SystemExit(
            "No Surrey route rows were found using ATCO prefix 400044."
        )

    stops: dict[str, dict[str, object]] = {}
    route_rows: list[dict[str, str]] = []
    operator_names: set[str] = set()
    route_keys: set[tuple[str, str, str]] = set()

    seen_stop_route: set[tuple[str, str, str]] = set()

    for row in rows:
        atco = clean(row["atco_code"])
        stop_id = clean(row["stop_id"])
        stop_name = clean(row["stop_name"])
        route_id = clean(row["route_id"])
        route_short_name = clean(row["route_short_name"])
        route_long_name = clean(row["route_long_name"])
        operator_ref = clean(row["operator_ref"])
        operator_name = clean(row["operator_name"])

        if not atco or not route_id:
            continue

        stop = stops.setdefault(
            atco,
            {
                "stopId": stop_id,
                "atcoCode": atco,
                "name": stop_name,
                "routes": [],
            },
        )

        key = (atco, route_id, operator_ref)

        if key in seen_stop_route:
            continue

        seen_stop_route.add(key)

        route_record = {
            "routeId": route_id,
            "routeShortName": route_short_name,
            "routeLongName": route_long_name,
            "operatorRef": operator_ref,
            "operatorName": operator_name,
        }

        stop["routes"].append(route_record)

        route_rows.append(
            {
                "atco_code": atco,
                "stop_name": stop_name,
                "route_id": route_id,
                "route_short_name": route_short_name,
                "route_long_name": route_long_name,
                "operator_ref": operator_ref,
                "operator_name": operator_name,
            }
        )

        if operator_name or operator_ref:
            operator_names.add(operator_name or operator_ref)

        route_keys.add(
            (
                route_id,
                operator_ref,
                route_short_name,
            )
        )

    for stop in stops.values():
        stop["routes"].sort(
            key=lambda route: (
                str(route["operatorName"]).lower(),
                str(route["routeShortName"]).lower(),
                str(route["routeId"]).lower(),
            )
        )

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "coverage": {
            "atcoPrefix": "400044",
            "description": "Surrey ATCO stops only",
        },
        "summary": {
            "stopCount": len(stops),
            "routeCount": len(route_keys),
            "operatorCount": len(operator_names),
            "stopRouteLinks": len(route_rows),
        },
        "stops": dict(
            sorted(
                stops.items(),
                key=lambda item: (
                    str(item[1]["name"]).lower(),
                    item[0],
                ),
            )
        ),
    }

    JSON_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    JSON_OUTPUT.write_text(
        json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )

    CSV_OUTPUT.parent.mkdir(parents=True, exist_ok=True)

    with CSV_OUTPUT.open(
        "w",
        newline="",
        encoding="utf-8-sig",
    ) as csv_file:
        writer = csv.DictWriter(
            csv_file,
            fieldnames=[
                "atco_code",
                "stop_name",
                "route_id",
                "route_short_name",
                "route_long_name",
                "operator_ref",
                "operator_name",
            ],
        )
        writer.writeheader()
        writer.writerows(route_rows)

    operator_route_counts: dict[str, set[str]] = defaultdict(set)

    for row in route_rows:
        operator = row["operator_name"] or row["operator_ref"] or "Unknown"
        route_label = row["route_short_name"] or row["route_id"]
        operator_route_counts[operator].add(route_label)

    print(f"Stops: {len(stops):,}")
    print(f"Routes: {len(route_keys):,}")
    print(f"Operators: {len(operator_names):,}")
    print(f"Stop-route links: {len(route_rows):,}")
    print(f"JSON: {JSON_OUTPUT}")
    print(f"CSV: {CSV_OUTPUT}")

    print("\nTop operators by Surrey route count:")
    for operator, routes in sorted(
        operator_route_counts.items(),
        key=lambda item: (-len(item[1]), item[0].lower()),
    )[:20]:
        print(f"{len(routes):>3} routes  {operator}")


if __name__ == "__main__":
    main()
