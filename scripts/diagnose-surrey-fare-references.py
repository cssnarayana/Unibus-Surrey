#!/usr/bin/env python3
"""Diagnose why non-Stagecoach BODS fare files did not map to Surrey ATCO stops.

Reads the already downloaded cache only. It does not call BODS and does not
read or print the API key.

Inputs:
- data/downloads/bods-fares/*
- data/derived/surrey-fare-datasets.json

Output:
- data/derived/surrey-fare-reference-diagnostic.json
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any

CACHE = Path("data/downloads/bods-fares")
DATASET_INDEX = Path("data/derived/surrey-fare-datasets.json")
OUTPUT = Path("data/derived/surrey-fare-reference-diagnostic.json")

SURREY_ATCO_RE = re.compile(r"\b400044[A-Za-z0-9]+\b", re.IGNORECASE)
SCHEDULED_STOP_ID_RE = re.compile(
    r"<ScheduledStopPoint\b[^>]*\bid=[\"']([^\"']+)[\"']",
    re.IGNORECASE,
)
STOP_REF_RE = re.compile(
    r"<(?:ScheduledStopPointRef|StopPlaceRef|QuayRef|FareZoneRef|TariffZoneRef)\b"
    r"[^>]*\bref=[\"']([^\"']+)[\"']",
    re.IGNORECASE,
)
FARE_ZONE_ID_RE = re.compile(
    r"<(?:FareZone|TariffZone)\b[^>]*\bid=[\"']([^\"']+)[\"']",
    re.IGNORECASE,
)


def load_index() -> dict[int, dict[str, Any]]:
    if not DATASET_INDEX.exists():
        raise SystemExit(f"Missing {DATASET_INDEX}")

    payload = json.loads(DATASET_INDEX.read_text(encoding="utf-8"))
    datasets: dict[int, dict[str, Any]] = {}

    for match in payload.get("matches", []):
        if not match.get("isCurrent"):
            continue

        dataset_id = int(match["datasetId"])
        record = datasets.setdefault(
            dataset_id,
            {
                "datasetId": dataset_id,
                "datasetOperatorName": match.get("datasetOperatorName") or "",
                "surreyOperatorNames": set(),
                "surreyOperatorRefs": set(),
            },
        )

        operator_name = str(match.get("surreyOperatorName") or "").strip()
        operator_ref = str(match.get("surreyOperatorRef") or "").strip()

        if operator_name:
            record["surreyOperatorNames"].add(operator_name)

        if operator_ref:
            record["surreyOperatorRefs"].add(operator_ref)

    for record in datasets.values():
        record["surreyOperatorNames"] = sorted(record["surreyOperatorNames"])
        record["surreyOperatorRefs"] = sorted(record["surreyOperatorRefs"])

    return datasets


def iter_xml(path: Path):
    data = path.read_bytes()

    if data.startswith(b"PK\x03\x04"):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.infolist():
                if member.is_dir() or not member.filename.lower().endswith(".xml"):
                    continue

                yield member.filename, archive.read(member)
    else:
        yield path.name, data


def sample_unique(target: list[str], values, limit: int = 8) -> None:
    seen = set(target)

    for value in values:
        value = str(value).strip()

        if not value or value in seen:
            continue

        target.append(value)
        seen.add(value)

        if len(target) >= limit:
            return


def main() -> None:
    if not CACHE.exists():
        raise SystemExit(f"Missing cache directory: {CACHE}")

    index = load_index()
    per_dataset: dict[int, dict[str, Any]] = {}
    xml_file_count = 0

    cache_files = sorted(
        [
            path
            for path in CACHE.iterdir()
            if path.is_file() and path.suffix.lower() in {".zip", ".xml"}
        ],
        key=lambda path: int(path.stem) if path.stem.isdigit() else 10**12,
    )

    for cache_file in cache_files:
        try:
            dataset_id = int(cache_file.stem)
        except ValueError:
            continue

        metadata = index.get(
            dataset_id,
            {
                "datasetId": dataset_id,
                "datasetOperatorName": "",
                "surreyOperatorNames": [],
                "surreyOperatorRefs": [],
            },
        )

        record = per_dataset.setdefault(
            dataset_id,
            {
                **metadata,
                "cacheFile": str(cache_file),
                "xmlFiles": 0,
                "xmlFilesWithLiteralSurreyAtco": 0,
                "literalSurreyAtcoCount": 0,
                "scheduledStopPointCount": 0,
                "stopReferenceCount": 0,
                "fareZoneCount": 0,
                "sampleSurreyAtcos": [],
                "sampleScheduledStopIds": [],
                "sampleStopRefs": [],
                "sampleFareZoneIds": [],
                "sampleFilesWithSurreyAtco": [],
            },
        )

        try:
            for filename, xml_bytes in iter_xml(cache_file):
                xml_file_count += 1
                record["xmlFiles"] += 1

                text = xml_bytes.decode("utf-8", errors="ignore")

                atcos = SURREY_ATCO_RE.findall(text)
                scheduled_stop_ids = SCHEDULED_STOP_ID_RE.findall(text)
                stop_refs = STOP_REF_RE.findall(text)
                fare_zone_ids = FARE_ZONE_ID_RE.findall(text)

                record["scheduledStopPointCount"] += len(scheduled_stop_ids)
                record["stopReferenceCount"] += len(stop_refs)
                record["fareZoneCount"] += len(fare_zone_ids)

                sample_unique(
                    record["sampleScheduledStopIds"],
                    scheduled_stop_ids,
                )
                sample_unique(
                    record["sampleStopRefs"],
                    stop_refs,
                )
                sample_unique(
                    record["sampleFareZoneIds"],
                    fare_zone_ids,
                )

                if atcos:
                    record["xmlFilesWithLiteralSurreyAtco"] += 1
                    record["literalSurreyAtcoCount"] += len(atcos)
                    sample_unique(
                        record["sampleSurreyAtcos"],
                        [value.upper() for value in atcos],
                    )
                    sample_unique(
                        record["sampleFilesWithSurreyAtco"],
                        [filename],
                    )
        except Exception as error:  # keep diagnosis running
            record["error"] = str(error)

    datasets_with_surrey_atco = [
        record
        for record in per_dataset.values()
        if record["literalSurreyAtcoCount"] > 0
    ]

    datasets_without_literal_atco_but_with_stops = [
        record
        for record in per_dataset.values()
        if record["literalSurreyAtcoCount"] == 0
        and (
            record["scheduledStopPointCount"] > 0
            or record["stopReferenceCount"] > 0
        )
    ]

    operator_hits: dict[str, set[int]] = defaultdict(set)

    for record in datasets_with_surrey_atco:
        names = (
            record["surreyOperatorNames"]
            or [record["datasetOperatorName"] or "Unknown"]
        )

        for name in names:
            operator_hits[name].add(record["datasetId"])

    payload = {
        "summary": {
            "cacheDatasetCount": len(per_dataset),
            "xmlFileCount": xml_file_count,
            "datasetsWithLiteralSurreyAtco": len(datasets_with_surrey_atco),
            "datasetsWithoutLiteralAtcoButWithStopStructures": len(
                datasets_without_literal_atco_but_with_stops
            ),
            "operatorsWithLiteralSurreyAtco": len(operator_hits),
        },
        "operatorsWithLiteralSurreyAtco": {
            name: sorted(dataset_ids)
            for name, dataset_ids in sorted(
                operator_hits.items(),
                key=lambda item: item[0].lower(),
            )
        },
        "datasetsWithLiteralSurreyAtco": sorted(
            datasets_with_surrey_atco,
            key=lambda item: (
                ",".join(item["surreyOperatorNames"]).lower(),
                item["datasetId"],
            ),
        ),
        "sampleDatasetsUsingOtherStopIdentifiers": sorted(
            datasets_without_literal_atco_but_with_stops,
            key=lambda item: (
                ",".join(item["surreyOperatorNames"]).lower(),
                item["datasetId"],
            ),
        )[:30],
    }

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print("Diagnostic summary")
    for key, value in payload["summary"].items():
        print(f"{key}: {value}")

    print("\nOperators whose cached fare files contain literal Surrey ATCO codes")
    if operator_hits:
        for operator, dataset_ids in payload[
            "operatorsWithLiteralSurreyAtco"
        ].items():
            print(f"{operator}: {', '.join(map(str, dataset_ids))}")
    else:
        print("None")

    print("\nSample datasets using non-ATCO/internal stop identifiers")
    for record in payload["sampleDatasetsUsingOtherStopIdentifiers"][:15]:
        operator = (
            ", ".join(record["surreyOperatorNames"])
            or record["datasetOperatorName"]
            or "Unknown"
        )
        print(
            f"{record['datasetId']} — {operator} — "
            f"ScheduledStopPoints={record['scheduledStopPointCount']}, "
            f"StopRefs={record['stopReferenceCount']}, "
            f"FareZones={record['fareZoneCount']}"
        )
        print(
            "  sample stop IDs: "
            + ", ".join(record["sampleScheduledStopIds"][:3])
        )
        print(
            "  sample refs: "
            + ", ".join(record["sampleStopRefs"][:3])
        )

    print(f"\nOutput: {OUTPUT}")


if __name__ == "__main__":
    main()
