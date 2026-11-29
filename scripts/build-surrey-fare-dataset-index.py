#!/usr/bin/env python3
"""Discover BODS fare datasets for operators serving Surrey stops.

Reads:
- .env.local
- data/derived/surrey-routes.csv

Writes:
- data/derived/surrey-fare-datasets.json
- data/derived/surrey-fare-datasets.csv
"""

from __future__ import annotations

import csv
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ENV_FILE = Path(".env.local")
ROUTES_CSV = Path("data/derived/surrey-routes.csv")
JSON_OUTPUT = Path("data/derived/surrey-fare-datasets.json")
CSV_OUTPUT = Path("data/derived/surrey-fare-datasets.csv")

API_URL = "https://data.bus-data.dft.gov.uk/api/v1/fares/dataset/"
PAGE_SIZE = 100
TIMEOUT_SECONDS = 60


def normalise_name(value: str) -> str:
    value = value.lower().replace("&", " and ")
    value = re.sub(r"\b(limited|ltd|plc|the|bus|buses|coaches|services|service)\b", " ", value)
    value = re.sub(r"[^a-z0-9]+", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def parse_date(value: str | None) -> datetime | None:
    if not value:
        return None

    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def load_api_key() -> str:
    if not ENV_FILE.exists():
        raise SystemExit(f"Missing {ENV_FILE}")

    entries: list[str] = []

    for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()

        if not line or line.startswith("#") or "=" not in line:
            continue

        name, value = line.split("=", 1)

        if name.strip() not in {"BODS_API_KEY", "BODS_KEY"}:
            continue

        clean_value = value.strip().strip('"').strip("'")

        if clean_value and clean_value not in {
            "your_bods_api_key_here",
            "PASTE_REAL_KEY_HERE",
            "PASTE_YOUR_REAL_KEY_HERE",
        }:
            entries.append(clean_value)

    if not entries:
        raise SystemExit("No usable BODS_API_KEY or BODS_KEY was found in .env.local")

    # Prefer the final active entry, matching common dotenv behaviour.
    return entries[-1]


def load_surrey_operators() -> list[dict[str, str]]:
    if not ROUTES_CSV.exists():
        raise SystemExit(f"Missing {ROUTES_CSV}")

    operators: dict[tuple[str, str], dict[str, str]] = {}

    with ROUTES_CSV.open("r", encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            operator_ref = (row.get("operator_ref") or "").strip().upper()
            operator_name = (row.get("operator_name") or "").strip()

            if not operator_ref and not operator_name:
                continue

            key = (operator_ref, operator_name.lower())
            operators[key] = {
                "operatorRef": operator_ref,
                "operatorName": operator_name,
                "normalisedName": normalise_name(operator_name),
            }

    return sorted(
        operators.values(),
        key=lambda item: (
            item["operatorName"].lower(),
            item["operatorRef"],
        ),
    )


def fetch_json(url: str) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "unibus-fare-indexer/1.0",
        },
    )

    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return json.load(response)


def fetch_all_datasets(api_key: str) -> list[dict[str, Any]]:
    datasets: list[dict[str, Any]] = []
    offset = 0
    total: int | None = None

    while total is None or offset < total:
        query = urllib.parse.urlencode(
            {
                "api_key": api_key,
                "limit": PAGE_SIZE,
                "offset": offset,
            }
        )
        payload = fetch_json(f"{API_URL}?{query}")

        results = payload.get("results") or []

        if total is None:
            total = int(payload.get("count") or 0)
            print(f"BODS fare datasets reported: {total:,}")

        datasets.extend(results)
        offset += len(results)

        print(f"Downloaded metadata: {len(datasets):,}/{total:,}")

        if not results:
            break

    return datasets


def dataset_is_current(dataset: dict[str, Any], now: datetime) -> bool:
    if str(dataset.get("status") or "").lower() != "published":
        return False

    start = parse_date(dataset.get("startDate"))
    end = parse_date(dataset.get("endDate"))

    if start and start > now:
        return False

    if end and end < now:
        return False

    return True


def match_dataset(
    dataset: dict[str, Any],
    operators: list[dict[str, str]],
) -> list[dict[str, str]]:
    nocs = {
        str(value).strip().upper()
        for value in (dataset.get("noc") or [])
        if str(value).strip()
    }
    dataset_name = str(dataset.get("operatorName") or "").strip()
    normalised_dataset_name = normalise_name(dataset_name)

    exact_noc_matches = [
        operator
        for operator in operators
        if operator["operatorRef"] and operator["operatorRef"] in nocs
    ]

    if exact_noc_matches:
        return [
            {
                **operator,
                "matchMethod": "noc",
            }
            for operator in exact_noc_matches
        ]

    exact_name_matches = [
        operator
        for operator in operators
        if operator["normalisedName"]
        and operator["normalisedName"] == normalised_dataset_name
    ]

    if exact_name_matches:
        return [
            {
                **operator,
                "matchMethod": "operator_name",
            }
            for operator in exact_name_matches
        ]

    # Conservative containment fallback for small naming variations only.
    containment_matches = [
        operator
        for operator in operators
        if len(operator["normalisedName"]) >= 6
        and (
            operator["normalisedName"] in normalised_dataset_name
            or normalised_dataset_name in operator["normalisedName"]
        )
    ]

    return [
        {
            **operator,
            "matchMethod": "name_contains",
        }
        for operator in containment_matches
    ]


def main() -> None:
    api_key = load_api_key()
    operators = load_surrey_operators()
    datasets = fetch_all_datasets(api_key)
    now = datetime.now(timezone.utc)

    matches: list[dict[str, Any]] = []
    matched_operator_keys: set[tuple[str, str]] = set()

    for dataset in datasets:
        matched_operators = match_dataset(dataset, operators)

        for operator in matched_operators:
            matched_operator_keys.add(
                (
                    operator["operatorRef"],
                    operator["operatorName"].lower(),
                )
            )

            matches.append(
                {
                    "surreyOperatorRef": operator["operatorRef"],
                    "surreyOperatorName": operator["operatorName"],
                    "matchMethod": operator["matchMethod"],
                    "datasetId": dataset.get("id"),
                    "datasetOperatorName": dataset.get("operatorName"),
                    "noc": dataset.get("noc") or [],
                    "datasetName": dataset.get("name"),
                    "description": dataset.get("description"),
                    "status": dataset.get("status"),
                    "startDate": dataset.get("startDate"),
                    "endDate": dataset.get("endDate"),
                    "modified": dataset.get("modified"),
                    "extension": dataset.get("extension"),
                    "numOfLines": dataset.get("numOfLines"),
                    "numOfFareZones": dataset.get("numOfFareZones"),
                    "numOfFareProducts": dataset.get("numOfFareProducts"),
                    "downloadUrl": dataset.get("url"),
                    "isCurrent": dataset_is_current(dataset, now),
                }
            )

    matches.sort(
        key=lambda item: (
            str(item["surreyOperatorName"]).lower(),
            not bool(item["isCurrent"]),
            str(item["modified"] or ""),
            int(item["datasetId"] or 0),
        )
    )

    unmatched_operators = [
        operator
        for operator in operators
        if (
            operator["operatorRef"],
            operator["operatorName"].lower(),
        )
        not in matched_operator_keys
    ]

    current_by_operator: dict[str, list[int]] = defaultdict(list)

    for match in matches:
        if match["isCurrent"]:
            current_by_operator[match["surreyOperatorName"] or match["surreyOperatorRef"]].append(
                int(match["datasetId"])
            )

    payload = {
        "generatedAt": now.isoformat(),
        "summary": {
            "surreyOperatorCount": len(operators),
            "allBodsDatasetCount": len(datasets),
            "matchedDatasetRows": len(matches),
            "matchedOperatorCount": len(matched_operator_keys),
            "operatorsWithCurrentDatasets": len(current_by_operator),
            "unmatchedOperatorCount": len(unmatched_operators),
        },
        "matches": matches,
        "unmatchedOperators": unmatched_operators,
    }

    JSON_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    JSON_OUTPUT.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    with CSV_OUTPUT.open("w", encoding="utf-8-sig", newline="") as handle:
        fieldnames = [
            "surreyOperatorRef",
            "surreyOperatorName",
            "matchMethod",
            "datasetId",
            "datasetOperatorName",
            "noc",
            "datasetName",
            "description",
            "status",
            "startDate",
            "endDate",
            "modified",
            "extension",
            "numOfLines",
            "numOfFareZones",
            "numOfFareProducts",
            "downloadUrl",
            "isCurrent",
        ]
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()

        for match in matches:
            row = dict(match)
            row["noc"] = ",".join(match["noc"])
            writer.writerow(row)

    print("\nSummary")
    for key, value in payload["summary"].items():
        print(f"{key}: {value}")

    print("\nOperators with current published fare datasets")
    for operator, dataset_ids in sorted(
        current_by_operator.items(),
        key=lambda item: item[0].lower(),
    ):
        unique_ids = sorted(set(dataset_ids))
        print(f"{operator}: {', '.join(map(str, unique_ids))}")

    if unmatched_operators:
        print("\nUnmatched Surrey operators")
        for operator in unmatched_operators:
            print(
                f"{operator['operatorName']} "
                f"({operator['operatorRef'] or 'no operator ref'})"
            )

    print(f"\nJSON: {JSON_OUTPUT}")
    print(f"CSV: {CSV_OUTPUT}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nCancelled.", file=sys.stderr)
        raise SystemExit(130)
