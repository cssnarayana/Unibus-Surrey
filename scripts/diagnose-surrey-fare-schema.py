#!/usr/bin/env python3
"""Inspect the NeTEx schema used by cached Surrey fare datasets.

This script does not download anything and does not read the API key.

Inputs:
- data/downloads/bods-fares/*
- data/derived/surrey-fare-reference-diagnostic.json

Output:
- data/derived/surrey-fare-schema-diagnostic.json
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

CACHE = Path("data/downloads/bods-fares")
REFERENCE_DIAGNOSTIC = Path(
    "data/derived/surrey-fare-reference-diagnostic.json"
)
OUTPUT = Path(
    "data/derived/surrey-fare-schema-diagnostic.json"
)

SURREY_ATCO_RE = re.compile(
    r"\b400044[A-Za-z0-9]+\b",
    re.IGNORECASE,
)

RELEVANT_TAGS = {
    "FareZone",
    "TariffZone",
    "ScheduledStopPoint",
    "ScheduledStopPointRef",
    "StopPlaceRef",
    "QuayRef",
    "DistanceMatrixElement",
    "DistanceMatrixElementPrice",
    "GeographicalInterval",
    "GeographicalIntervalPrice",
    "FareStructureElement",
    "FareStructureElementPrice",
    "PriceGroup",
    "PriceableObject",
    "StartTariffZoneRef",
    "EndTariffZoneRef",
    "StartFareZoneRef",
    "EndFareZoneRef",
    "StartGeographicalIntervalRef",
    "EndGeographicalIntervalRef",
    "StartStopPointRef",
    "EndStopPointRef",
    "DistanceMatrixElementRef",
    "FareStructureElementRef",
    "GeographicalIntervalRef",
    "Amount",
}

MAX_XML_FILES_PER_DATASET = 12
MAX_SAMPLES_PER_TYPE = 8


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def compact(value: str | None) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def load_reference_diagnostic() -> list[dict[str, Any]]:
    if not REFERENCE_DIAGNOSTIC.exists():
        raise SystemExit(
            f"Missing {REFERENCE_DIAGNOSTIC}"
        )

    payload = json.loads(
        REFERENCE_DIAGNOSTIC.read_text(
            encoding="utf-8"
        )
    )

    return payload.get(
        "datasetsWithLiteralSurreyAtco",
        [],
    )


def iter_xml(path: Path):
    data = path.read_bytes()

    if data.startswith(b"PK\x03\x04"):
        with zipfile.ZipFile(
            io.BytesIO(data)
        ) as archive:
            for member in archive.infolist():
                if (
                    member.is_dir()
                    or not member.filename.lower().endswith(
                        ".xml"
                    )
                ):
                    continue

                yield (
                    member.filename,
                    archive.read(member),
                )
    else:
        yield path.name, data


def add_sample(
    target: list[Any],
    value: Any,
) -> None:
    if value in target:
        return

    if len(target) >= MAX_SAMPLES_PER_TYPE:
        return

    target.append(value)


def element_signature(
    element: ET.Element,
) -> dict[str, Any]:
    children = [
        local_name(child.tag)
        for child in list(element)
    ]

    descendant_refs: list[dict[str, str]] = []

    for descendant in element.iter():
        ref = compact(
            descendant.attrib.get("ref")
        )

        if not ref:
            continue

        descendant_refs.append(
            {
                "tag": local_name(
                    descendant.tag
                ),
                "ref": ref,
            }
        )

        if (
            len(descendant_refs)
            >= MAX_SAMPLES_PER_TYPE
        ):
            break

    return {
        "id": compact(
            element.attrib.get("id")
        ),
        "children": children,
        "refs": descendant_refs,
        "text": compact(
            " ".join(
                value
                for value in element.itertext()
                if value
            )
        )[:240],
    }


def inspect_xml(
    filename: str,
    xml_bytes: bytes,
) -> dict[str, Any] | None:
    text = xml_bytes.decode(
        "utf-8",
        errors="ignore",
    )

    atcos = sorted(
        {
            match.upper()
            for match in SURREY_ATCO_RE.findall(
                text
            )
        }
    )

    if not atcos:
        return None

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as error:
        return {
            "file": filename,
            "surreyAtcos": atcos[:10],
            "parseError": str(error),
        }

    tag_counts: Counter[str] = Counter()
    matrix_samples: list[dict[str, Any]] = []
    matrix_price_samples: list[
        dict[str, Any]
    ] = []
    interval_samples: list[
        dict[str, Any]
    ] = []
    fare_structure_samples: list[
        dict[str, Any]
    ] = []
    zone_samples: list[
        dict[str, Any]
    ] = []

    for element in root.iter():
        tag = local_name(element.tag)

        if tag in RELEVANT_TAGS:
            tag_counts[tag] += 1

        if tag == "DistanceMatrixElement":
            add_sample(
                matrix_samples,
                element_signature(element),
            )

        elif tag == "DistanceMatrixElementPrice":
            add_sample(
                matrix_price_samples,
                element_signature(element),
            )

        elif tag in {
            "GeographicalInterval",
            "GeographicalIntervalPrice",
        }:
            add_sample(
                interval_samples,
                element_signature(element),
            )

        elif tag in {
            "FareStructureElement",
            "FareStructureElementPrice",
        }:
            add_sample(
                fare_structure_samples,
                element_signature(element),
            )

        elif tag in {
            "FareZone",
            "TariffZone",
        }:
            signature = element_signature(
                element
            )
            signature_text = json.dumps(
                signature
            )

            if any(
                atco in signature_text.upper()
                for atco in atcos[:20]
            ):
                add_sample(
                    zone_samples,
                    signature,
                )

    first_atco = atcos[0]
    context_index = text.upper().find(
        first_atco
    )
    context = ""

    if context_index >= 0:
        start = max(0, context_index - 300)
        end = min(
            len(text),
            context_index + 700,
        )
        context = compact(
            text[start:end]
        )

    return {
        "file": filename,
        "surreyAtcos": atcos[:20],
        "tagCounts": dict(
            sorted(tag_counts.items())
        ),
        "zoneSamplesContainingSurreyAtco": zone_samples,
        "distanceMatrixElementSamples": matrix_samples,
        "distanceMatrixElementPriceSamples": matrix_price_samples,
        "geographicalIntervalSamples": interval_samples,
        "fareStructureElementSamples": fare_structure_samples,
        "firstSurreyAtcoContext": context,
    }


def main() -> None:
    datasets = load_reference_diagnostic()

    if not datasets:
        raise SystemExit(
            "No datasets with literal Surrey ATCO codes were found."
        )

    results: list[dict[str, Any]] = []
    operator_modes: dict[
        str,
        Counter[str],
    ] = defaultdict(Counter)

    for position, dataset in enumerate(
        datasets,
        start=1,
    ):
        dataset_id = int(
            dataset["datasetId"]
        )
        operator = (
            ", ".join(
                dataset.get(
                    "surreyOperatorNames",
                    [],
                )
            )
            or dataset.get(
                "datasetOperatorName"
            )
            or "Unknown"
        )

        cache_file = CACHE / f"{dataset_id}.zip"

        if not cache_file.exists():
            cache_file = CACHE / f"{dataset_id}.xml"

        print(
            f"[{position}/{len(datasets)}] "
            f"{dataset_id} — {operator}"
        )

        if not cache_file.exists():
            results.append(
                {
                    "datasetId": dataset_id,
                    "operator": operator,
                    "error": "Cached file not found",
                }
            )
            continue

        inspected_files: list[
            dict[str, Any]
        ] = []

        for filename, xml_bytes in iter_xml(
            cache_file
        ):
            inspected = inspect_xml(
                filename,
                xml_bytes,
            )

            if not inspected:
                continue

            inspected_files.append(
                inspected
            )

            counts = inspected.get(
                "tagCounts",
                {},
            )

            if counts.get(
                "DistanceMatrixElementPrice",
                0,
            ):
                operator_modes[operator][
                    "distance_matrix"
                ] += 1

            if counts.get(
                "GeographicalIntervalPrice",
                0,
            ):
                operator_modes[operator][
                    "geographical_interval"
                ] += 1

            if counts.get(
                "FareStructureElementPrice",
                0,
            ):
                operator_modes[operator][
                    "fare_structure"
                ] += 1

            if (
                len(inspected_files)
                >= MAX_XML_FILES_PER_DATASET
            ):
                break

        results.append(
            {
                "datasetId": dataset_id,
                "operator": operator,
                "cacheFile": str(cache_file),
                "inspectedFileCount": len(
                    inspected_files
                ),
                "files": inspected_files,
            }
        )

    payload = {
        "summary": {
            "datasetCount": len(results),
            "operatorCount": len(
                {
                    result["operator"]
                    for result in results
                }
            ),
        },
        "operatorFareStructures": {
            operator: dict(counter)
            for operator, counter in sorted(
                operator_modes.items(),
                key=lambda item: item[
                    0
                ].lower(),
            )
        },
        "datasets": results,
    }

    OUTPUT.parent.mkdir(
        parents=True,
        exist_ok=True,
    )
    OUTPUT.write_text(
        json.dumps(
            payload,
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    print("\nOperator fare structures")

    for operator, modes in payload[
        "operatorFareStructures"
    ].items():
        formatted = ", ".join(
            f"{name}={count}"
            for name, count in modes.items()
        )
        print(
            f"{operator}: {formatted or 'no recognised price structure'}"
        )

    print(
        f"\nOutput: {OUTPUT}"
    )


if __name__ == "__main__":
    main()
