#!/usr/bin/env python3
"""Build the local data required for Surrey-wide direct-route fare lookup.

Version 2 adds referenced GeographicalIntervalPrice/FareStructureElementPrice amounts.

The script:
1. Builds ordered Surrey route patterns from the existing GTFS SQLite database.
2. Downloads current BODS fare datasets matched to Surrey operators.
3. Extracts exact distance-matrix fare data into a compact local catalogue.
4. Caches downloads so the script can safely be rerun.

Inputs:
- .env.local
- data/derived/surrey-gtfs.sqlite
- data/derived/surrey-route-index.json
- data/derived/surrey-fare-datasets.json

Outputs:
- data/derived/surrey-route-patterns.json
- data/derived/surrey-fare-catalog.json
- data/downloads/bods-fares/*
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import sqlite3
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

ENV_FILE = Path(".env.local")
DATABASE = Path("data/derived/surrey-gtfs.sqlite")
ROUTE_INDEX = Path("data/derived/surrey-route-index.json")
FARE_DATASET_INDEX = Path("data/derived/surrey-fare-datasets.json")

ROUTE_PATTERNS_OUTPUT = Path("data/derived/surrey-route-patterns.json")
FARE_CATALOG_OUTPUT = Path("data/derived/surrey-fare-catalog.json")
DOWNLOAD_CACHE = Path("data/downloads/bods-fares")

SURREY_ATCO_PREFIX = "400044"
HTTP_TIMEOUT_SECONDS = 120
MAX_RETRIES = 4


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--max-datasets",
        type=int,
        default=0,
        help="Optional test limit. Zero means process every current matched dataset.",
    )
    parser.add_argument(
        "--rebuild-downloads",
        action="store_true",
        help="Ignore cached BODS downloads and fetch them again.",
    )
    return parser.parse_args()


def clean(value: Any) -> str:
    return str(value or "").strip()


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise SystemExit(f"Missing required file: {path}")

    return json.loads(path.read_text(encoding="utf-8"))


def write_compact_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )


def load_api_key() -> str:
    if not ENV_FILE.exists():
        raise SystemExit(f"Missing {ENV_FILE}")

    values: list[str] = []

    for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()

        if not line or line.startswith("#") or "=" not in line:
            continue

        name, value = line.split("=", 1)

        if name.strip() not in {"BODS_API_KEY", "BODS_KEY"}:
            continue

        value = value.strip().strip('"').strip("'")

        if value and value not in {
            "your_bods_api_key_here",
            "PASTE_REAL_KEY_HERE",
            "PASTE_YOUR_REAL_KEY_HERE",
        }:
            values.append(value)

    if not values:
        raise SystemExit("No usable BODS API key was found in .env.local")

    return values[-1]


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def child_text(element: ET.Element, names: set[str]) -> str | None:
    for child in element.iter():
        if local_name(child.tag) in names:
            value = clean(child.text)
            if value:
                return value

    return None


def child_ref(element: ET.Element, names: set[str]) -> str | None:
    for child in element.iter():
        if local_name(child.tag) in names:
            value = clean(child.attrib.get("ref"))
            if value:
                return value

    return None


def all_elements(root: ET.Element, names: set[str]):
    for element in root.iter():
        if local_name(element.tag) in names:
            yield element


def normalise_atco(value: str) -> str:
    value = clean(value)
    value = re.sub(r"^atco:", "", value, flags=re.IGNORECASE)
    value = value.split("#")[-1]
    return value.strip()


def identifier_aliases(value: str) -> set[str]:
    """Return conservative aliases for a NeTEx object id/ref."""
    value = clean(value)
    aliases = {value}

    if "#" in value:
        aliases.add(value.rsplit("#", 1)[-1])

    return {alias for alias in aliases if alias}


def ref_keys(value: str) -> set[str]:
    value = clean(value)
    keys = {value}

    if "#" in value:
        keys.add(value.rsplit("#", 1)[-1])

    matches = re.findall(r"@(\d+)@(\d+)", value)

    for first, second in matches:
        keys.add(f"{first}@{second}")
        keys.add(first)

    distance_match = re.search(r"Distance@([^+@\"'<\s]+(?:@\d+)?)", value, re.IGNORECASE)

    if distance_match:
        keys.add(distance_match.group(1))

    return {item for item in keys if item}


def parse_matrix_ref(value: str) -> tuple[str, str] | None:
    marker = re.search(r"Distance@(.+)", value, re.IGNORECASE)

    if not marker:
        return None

    body = marker.group(1)
    pieces = body.split("+", 1)

    if len(pieces) != 2:
        return None

    start = re.split(r"@trip|@pass|[\"'<>\s]", pieces[0], maxsplit=1, flags=re.IGNORECASE)[0]
    end = re.split(r"@trip|@pass|[\"'<>\s]", pieces[1], maxsplit=1, flags=re.IGNORECASE)[0]

    if not start or not end:
        return None

    start_match = re.match(r"^(\d+@\d+)", start)
    end_match = re.match(r"^(\d+@\d+)", end)

    return (
        start_match.group(1) if start_match else start,
        end_match.group(1) if end_match else end,
    )


def classify_passengers(text: str) -> list[str]:
    text = text.lower()
    passengers: set[str] = set()

    if re.search(r"\b(u16|under[\s_-]*16|under sixteen)\b", text):
        passengers.add("u16")

    if re.search(r"\b(child|children|junior)\b", text):
        passengers.add("child")

    if re.search(r"\b(16[\s_-]*20|young person|young adult|student)\b", text):
        passengers.add("youngPerson")

    if re.search(r"\b(adult|standard)\b", text):
        passengers.add("adult")

    if not passengers:
        passengers.add("unknown")

    return sorted(passengers)


def classify_product_kind(text: str) -> str:
    text = text.lower()

    if re.search(r"\b(return|rtn|day return)\b", text):
        return "return"

    if re.search(r"\b(day|daily|24 hour)\b", text):
        return "day"

    if re.search(r"\b(week|weekly|7 day)\b", text):
        return "weekly"

    if re.search(r"\b(month|monthly|28 day)\b", text):
        return "monthly"

    if re.search(r"\b(single|sgl|one way|one-way)\b", text):
        return "single"

    return "unknown"


def parse_iso_date(value: str | None) -> datetime | None:
    if not value:
        return None

    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def build_route_patterns() -> dict[str, Any]:
    if not DATABASE.exists():
        raise SystemExit(f"Missing database: {DATABASE}")

    route_index = load_json(ROUTE_INDEX)
    surrey_atcos = set(route_index.get("stops", {}).keys())

    if not surrey_atcos:
        raise SystemExit("The Surrey route index contains no stops.")

    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row

    query = """
    SELECT
        t.trip_id,
        t.direction_id,
        r.route_id,
        r.route_short_name,
        r.route_long_name,
        COALESCE(r.operator_ref, r.agency_id, '') AS operator_ref,
        COALESCE(r.operator_name, a.agency_name, '') AS operator_name,
        st.stop_sequence,
        COALESCE(s.atco_code, s.stop_id) AS atco_code
    FROM trips AS t
    JOIN routes AS r
      ON r.route_id = t.route_id
    LEFT JOIN agencies AS a
      ON a.agency_id = r.agency_id
    JOIN stop_times AS st
      ON st.trip_id = t.trip_id
    JOIN stops AS s
      ON s.stop_id = st.stop_id
    WHERE COALESCE(s.atco_code, s.stop_id) LIKE ?
    ORDER BY
        t.trip_id,
        st.stop_sequence
    """

    try:
        rows = connection.execute(
            query,
            (f"{SURREY_ATCO_PREFIX}%",),
        )
        trips: dict[str, dict[str, Any]] = {}

        for row in rows:
            trip_id = clean(row["trip_id"])
            atco = normalise_atco(clean(row["atco_code"]))

            if atco not in surrey_atcos:
                continue

            trip = trips.setdefault(
                trip_id,
                {
                    "routeId": clean(row["route_id"]),
                    "routeShortName": clean(row["route_short_name"]),
                    "routeLongName": clean(row["route_long_name"]),
                    "operatorRef": clean(row["operator_ref"]).upper(),
                    "operatorName": clean(row["operator_name"]),
                    "directionId": row["direction_id"],
                    "stops": [],
                },
            )
            trip["stops"].append(atco)
    finally:
        connection.close()

    grouped: dict[tuple[Any, ...], dict[str, Any]] = {}

    for trip in trips.values():
        stops = tuple(trip["stops"])

        if len(stops) < 2:
            continue

        key = (
            trip["routeId"],
            trip["operatorRef"],
            trip["directionId"],
            stops,
        )

        if key not in grouped:
            grouped[key] = {
                "routeId": trip["routeId"],
                "routeShortName": trip["routeShortName"],
                "routeLongName": trip["routeLongName"],
                "operatorRef": trip["operatorRef"],
                "operatorName": trip["operatorName"],
                "directionId": trip["directionId"],
                "stopAtcos": list(stops),
                "tripCount": 0,
            }

        grouped[key]["tripCount"] += 1

    patterns = sorted(
        grouped.values(),
        key=lambda item: (
            item["operatorName"].lower(),
            item["routeShortName"].lower(),
            str(item["directionId"]),
            -item["tripCount"],
        ),
    )

    for index, pattern in enumerate(patterns, start=1):
        pattern["patternId"] = f"P{index}"

    summary = {
        "patternCount": len(patterns),
        "routeCount": len(
            {
                (
                    item["routeId"],
                    item["operatorRef"],
                )
                for item in patterns
            }
        ),
        "operatorCount": len(
            {
                item["operatorRef"] or item["operatorName"]
                for item in patterns
            }
        ),
    }

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": summary,
        "patterns": patterns,
    }

    write_compact_json(ROUTE_PATTERNS_OUTPUT, payload)

    print("\nRoute patterns")
    for key, value in summary.items():
        print(f"{key}: {value}")
    print(f"Output: {ROUTE_PATTERNS_OUTPUT}")

    return payload


def unique_current_datasets() -> list[dict[str, Any]]:
    index = load_json(FARE_DATASET_INDEX)
    grouped: dict[int, dict[str, Any]] = {}

    for match in index.get("matches", []):
        if not match.get("isCurrent"):
            continue

        dataset_id = int(match["datasetId"])
        entry = grouped.setdefault(
            dataset_id,
            {
                "datasetId": dataset_id,
                "downloadUrl": match.get("downloadUrl"),
                "extension": match.get("extension"),
                "modified": match.get("modified"),
                "datasetOperatorName": match.get("datasetOperatorName"),
                "operatorRefs": set(),
                "operatorNames": set(),
            },
        )

        operator_ref = clean(match.get("surreyOperatorRef")).upper()
        operator_name = clean(match.get("surreyOperatorName"))

        if operator_ref:
            entry["operatorRefs"].add(operator_ref)

        if operator_name:
            entry["operatorNames"].add(operator_name)

    result: list[dict[str, Any]] = []

    for entry in grouped.values():
        entry["operatorRefs"] = sorted(entry["operatorRefs"])
        entry["operatorNames"] = sorted(entry["operatorNames"])
        result.append(entry)

    result.sort(
        key=lambda item: (
            ",".join(item["operatorNames"]).lower(),
            item["datasetId"],
        )
    )

    return result


def url_with_api_key(url: str, api_key: str) -> str:
    parsed = urllib.parse.urlparse(url)
    query = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    query = [(key, value) for key, value in query if key != "api_key"]
    query.append(("api_key", api_key))

    return urllib.parse.urlunparse(
        parsed._replace(query=urllib.parse.urlencode(query))
    )


def download_dataset(
    dataset: dict[str, Any],
    api_key: str,
    rebuild: bool,
) -> Path:
    DOWNLOAD_CACHE.mkdir(parents=True, exist_ok=True)

    dataset_id = int(dataset["datasetId"])
    extension = clean(dataset.get("extension")).lower()
    suffix = ".xml" if extension == "xml" else ".zip"
    destination = DOWNLOAD_CACHE / f"{dataset_id}{suffix}"

    if destination.exists() and destination.stat().st_size > 0 and not rebuild:
        return destination

    url = clean(dataset.get("downloadUrl"))

    if not url:
        url = f"https://data.bus-data.dft.gov.uk/fares/dataset/{dataset_id}/download/"

    safe_url = url_with_api_key(url, api_key)
    last_error: Exception | None = None

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            request = urllib.request.Request(
                safe_url,
                headers={
                    "Accept": "application/zip, application/xml, text/xml, */*",
                    "User-Agent": "unibus-fare-catalogue-builder/1.0",
                },
            )

            with urllib.request.urlopen(
                request,
                timeout=HTTP_TIMEOUT_SECONDS,
            ) as response:
                data = response.read()

            if data.startswith(b"PK\x03\x04"):
                destination = DOWNLOAD_CACHE / f"{dataset_id}.zip"
            else:
                destination = DOWNLOAD_CACHE / f"{dataset_id}.xml"

            destination.write_bytes(data)
            return destination
        except Exception as error:  # noqa: BLE001 - CLI should continue after retries.
            last_error = error

            if attempt < MAX_RETRIES:
                time.sleep(2 ** attempt)

    raise RuntimeError(
        f"Dataset {dataset_id} download failed after {MAX_RETRIES} attempts: {last_error}"
    )


def iter_xml_payloads(path: Path):
    data = path.read_bytes()

    if data.startswith(b"PK\x03\x04"):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.infolist():
                if member.is_dir() or not member.filename.lower().endswith(".xml"):
                    continue

                yield member.filename, archive.read(member)
    else:
        yield path.name, data


def parse_fare_xml(
    dataset: dict[str, Any],
    filename: str,
    xml_bytes: bytes,
    surrey_atcos: set[str],
) -> dict[str, Any] | None:
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return None

    line_values: set[str] = set()
    product_values: set[str] = set()
    profile_values: set[str] = set()

    for line in all_elements(root, {"Line"}):
        for tag in {"PublicCode", "PrivateCode", "Name"}:
            value = child_text(line, {tag})
            if value:
                line_values.add(value)

    for product in all_elements(root, {"PreassignedFareProduct"}):
        for tag in {"Name", "Description", "ProductType"}:
            value = child_text(product, {tag})
            if value:
                product_values.add(value)

    for profile in all_elements(
        root,
        {
            "UserProfile",
            "UserType",
            "FareDemandFactor",
        },
    ):
        value = child_text(profile, {"Name", "Description"})
        if value:
            profile_values.add(value)

    zone_key_to_stops: dict[str, set[str]] = defaultdict(set)

    for zone in all_elements(root, {"FareZone", "TariffZone"}):
        zone_id = clean(zone.attrib.get("id"))

        if not zone_id:
            continue

        zone_stops: set[str] = set()

        for reference in zone.iter():
            if local_name(reference.tag) not in {
                "ScheduledStopPointRef",
                "StopPlaceRef",
            }:
                continue

            atco = normalise_atco(clean(reference.attrib.get("ref")))

            if atco in surrey_atcos:
                zone_stops.add(atco)

        if not zone_stops:
            continue

        for key in ref_keys(zone_id):
            zone_key_to_stops[key].update(zone_stops)

    if not zone_key_to_stops:
        return None

    matrix_elements: dict[str, tuple[str, str]] = {}

    for matrix in all_elements(root, {"DistanceMatrixElement"}):
        matrix_id = clean(matrix.attrib.get("id"))
        start = child_ref(
            matrix,
            {
                "StartTariffZoneRef",
                "StartFareZoneRef",
                "StartGeographicalIntervalRef",
            },
        )
        end = child_ref(
            matrix,
            {
                "EndTariffZoneRef",
                "EndFareZoneRef",
                "EndGeographicalIntervalRef",
            },
        )

        if matrix_id and start and end:
            matrix_elements[matrix_id] = (start, end)

    # Stagecoach commonly stores Amount directly inside
    # DistanceMatrixElementPrice. Many other BODS publishers instead place
    # the amount inside a referenced GeographicalIntervalPrice or
    # FareStructureElementPrice. Build an id -> amount lookup first.
    referenced_amounts: dict[str, tuple[float, str]] = {}

    for amount_element in all_elements(
        root,
        {
            "GeographicalIntervalPrice",
            "FareStructureElementPrice",
            "PriceGroup",
        },
    ):
        amount_text = child_text(amount_element, {"Amount"})

        try:
            amount = round(float(amount_text or ""), 2)
        except ValueError:
            continue

        if amount <= 0:
            continue

        element_id = clean(amount_element.attrib.get("id"))

        if not element_id:
            continue

        source_name = local_name(amount_element.tag)

        for alias in identifier_aliases(element_id):
            referenced_amounts[alias] = (
                amount,
                source_name,
            )

    prices: list[dict[str, Any]] = []
    seen_prices: set[tuple[str, str, float]] = set()

    for price in all_elements(root, {"DistanceMatrixElementPrice"}):
        amount: float | None = None
        amount_source = "DistanceMatrixElementPrice"

        amount_text = child_text(price, {"Amount"})

        if amount_text:
            try:
                direct_amount = round(float(amount_text), 2)

                if direct_amount > 0:
                    amount = direct_amount
            except ValueError:
                amount = None

        if amount is None:
            for reference_tag in (
                "GeographicalIntervalPriceRef",
                "FareStructureElementPriceRef",
                "PriceGroupRef",
                "PriceableObjectRef",
            ):
                amount_ref = child_ref(
                    price,
                    {reference_tag},
                )

                if not amount_ref:
                    continue

                resolved = next(
                    (
                        referenced_amounts[alias]
                        for alias in identifier_aliases(
                            amount_ref
                        )
                        if alias in referenced_amounts
                    ),
                    None,
                )

                if resolved:
                    amount, amount_source = resolved
                    break

        if amount is None or amount <= 0:
            continue

        matrix_ref = child_ref(price, {"DistanceMatrixElementRef"})
        start_end: tuple[str, str] | None = None

        if matrix_ref:
            start_end = matrix_elements.get(matrix_ref)

        if not start_end and matrix_ref:
            start_end = parse_matrix_ref(matrix_ref)

        if not start_end:
            price_id = clean(price.attrib.get("id"))
            start_end = parse_matrix_ref(price_id)

        if not start_end:
            continue

        raw_start, raw_end = start_end

        start_keys = ref_keys(raw_start)
        end_keys = ref_keys(raw_end)

        matching_start = next(
            (
                key
                for key in start_keys
                if key in zone_key_to_stops
            ),
            None,
        )
        matching_end = next(
            (
                key
                for key in end_keys
                if key in zone_key_to_stops
            ),
            None,
        )

        if not matching_start or not matching_end:
            continue

        record_key = (
            matching_start,
            matching_end,
            amount,
        )

        if record_key in seen_prices:
            continue

        seen_prices.add(record_key)
        prices.append(
            {
                "startZone": matching_start,
                "endZone": matching_end,
                "amount": amount,
                "amountSource": amount_source,
            }
        )

    if not prices:
        return None

    stop_zones: dict[str, set[str]] = defaultdict(set)

    for zone_key, stops in zone_key_to_stops.items():
        for atco in stops:
            stop_zones[atco].add(zone_key)

    if len(stop_zones) < 2:
        return None

    classification_text = " ".join(
        [
            filename,
            *sorted(product_values),
            *sorted(profile_values),
        ]
    )

    valid_from = None
    valid_to = None

    for frame in all_elements(root, {"ValidityCondition", "ValidityConditions"}):
        valid_from = valid_from or child_text(frame, {"FromDate", "FromDateTime"})
        valid_to = valid_to or child_text(frame, {"ToDate", "ToDateTime"})

    digest = hashlib.sha1(xml_bytes).hexdigest()[:12]

    return {
        "catalogueId": f"{dataset['datasetId']}:{digest}",
        "datasetId": dataset["datasetId"],
        "operatorRefs": dataset["operatorRefs"],
        "operatorNames": dataset["operatorNames"],
        "datasetOperatorName": dataset.get("datasetOperatorName"),
        "file": filename,
        "routeCodes": sorted(line_values),
        "passengerTypes": classify_passengers(classification_text),
        "productKind": classify_product_kind(classification_text),
        "productNames": sorted(product_values),
        "validFrom": valid_from,
        "validTo": valid_to,
        "stopZones": {
            atco: sorted(zones)
            for atco, zones in sorted(stop_zones.items())
        },
        "prices": prices,
    }


def build_fare_catalogue(
    api_key: str,
    max_datasets: int,
    rebuild_downloads: bool,
) -> dict[str, Any]:
    route_index = load_json(ROUTE_INDEX)
    surrey_atcos = set(route_index.get("stops", {}).keys())
    datasets = unique_current_datasets()

    if max_datasets > 0:
        datasets = datasets[:max_datasets]

    print(f"\nCurrent unique BODS datasets to process: {len(datasets)}")

    entries: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    parsed_xml_count = 0

    for position, dataset in enumerate(datasets, start=1):
        dataset_id = dataset["datasetId"]
        operator_label = ", ".join(dataset["operatorNames"]) or clean(
            dataset.get("datasetOperatorName")
        )

        print(
            f"[{position}/{len(datasets)}] "
            f"Dataset {dataset_id} — {operator_label}"
        )

        try:
            path = download_dataset(
                dataset,
                api_key,
                rebuild_downloads,
            )
            file_entry_count = 0

            for filename, xml_bytes in iter_xml_payloads(path):
                parsed_xml_count += 1
                entry = parse_fare_xml(
                    dataset,
                    filename,
                    xml_bytes,
                    surrey_atcos,
                )

                if entry:
                    entries.append(entry)
                    file_entry_count += 1

            print(
                f"    usable fare files: {file_entry_count}"
            )
        except Exception as error:  # noqa: BLE001 - keep catalogue build running.
            message = str(error)
            failures.append(
                {
                    "datasetId": dataset_id,
                    "operatorNames": dataset["operatorNames"],
                    "error": message,
                }
            )
            print(f"    FAILED: {message}")

    price_source_counts = Counter(
        price.get(
            "amountSource",
            "unknown",
        )
        for entry in entries
        for price in entry.get(
            "prices",
            [],
        )
    )

    summary = {
        "datasetCountProcessed": len(datasets),
        "xmlFileCountParsed": parsed_xml_count,
        "usableFareFileCount": len(entries),
        "operatorCountCovered": len(
            {
                operator_ref
                for entry in entries
                for operator_ref in entry["operatorRefs"]
            }
        ),
        "priceSourceCounts": dict(
            sorted(
                price_source_counts.items()
            )
        ),
        "failureCount": len(failures),
    }

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": summary,
        "entries": entries,
        "failures": failures,
    }

    write_compact_json(FARE_CATALOG_OUTPUT, payload)

    print("\nFare catalogue")
    for key, value in summary.items():
        print(f"{key}: {value}")
    print(f"Output: {FARE_CATALOG_OUTPUT}")

    if failures:
        print("\nDatasets that could not be processed")
        for failure in failures:
            print(
                f"{failure['datasetId']}: "
                f"{failure['error']}"
            )

    return payload


def main() -> None:
    args = parse_args()
    api_key = load_api_key()

    build_route_patterns()
    build_fare_catalogue(
        api_key=api_key,
        max_datasets=args.max_datasets,
        rebuild_downloads=args.rebuild_downloads,
    )


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nCancelled.", file=sys.stderr)
        raise SystemExit(130)
