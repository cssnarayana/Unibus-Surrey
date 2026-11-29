#!/usr/bin/env python3

import csv
import json
import math
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path.cwd()

INPUT_FILE = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "stop-arrivals-v2-clean/analysis-ready-stop-arrivals.ndjson"
)

OUTPUT_DIR = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "punctuality-definition-sensitivity-v1"
)

DEFINITIONS = {
    "strict_pm1": {
        "label": "Within ±1 minute",
        "predicate": lambda delay: -1 <= delay <= 1,
    },
    "passenger_minus1_plus5": {
        "label": "Passenger-oriented: -1 to +5 minutes",
        "predicate": lambda delay: -1 <= delay <= 5,
    },
    "symmetric_pm3": {
        "label": "Within ±3 minutes",
        "predicate": lambda delay: -3 <= delay <= 3,
    },
    "symmetric_pm5": {
        "label": "Within ±5 minutes",
        "predicate": lambda delay: -5 <= delay <= 5,
    },
    "early_before_minus1": {
        "label": "Earlier than -1 minute",
        "predicate": lambda delay: delay < -1,
    },
    "late_over5": {
        "label": "Later than +5 minutes",
        "predicate": lambda delay: delay > 5,
    },
    "severe_late_over10": {
        "label": "Later than +10 minutes",
        "predicate": lambda delay: delay > 10,
    },
}


def numeric(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None

    return number if math.isfinite(number) else None


def percent(numerator, denominator):
    if denominator <= 0:
        return None

    return round(numerator * 100.0 / denominator, 2)


def quantile(values, probability):
    ordered = sorted(values)

    if not ordered:
        return None

    if len(ordered) == 1:
        return ordered[0]

    position = (len(ordered) - 1) * probability
    lower = math.floor(position)
    upper = math.ceil(position)

    if lower == upper:
        return ordered[lower]

    weight = position - lower

    return (
        ordered[lower] * (1 - weight)
        + ordered[upper] * weight
    )


def read_rows(path):
    rows = []

    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw_line in enumerate(handle, start=1):
            line = raw_line.strip()

            if not line:
                continue

            try:
                row = json.loads(line)
            except json.JSONDecodeError as error:
                raise RuntimeError(
                    f"Invalid JSON at line {line_number}: {error}"
                ) from error

            if row.get("analysisEligible") is not True:
                continue

            delay = numeric(row.get("delayMinutes"))

            if delay is None:
                continue

            rows.append(
                {
                    "serviceDate": row.get("serviceDate"),
                    "journeyKey": row.get("journeyKey"),
                    "operatorRef": row.get("operatorRef"),
                    "operatorName": row.get("operatorName"),
                    "lineRef": row.get("lineRef"),
                    "matchedRouteId": row.get("matchedRouteId"),
                    "stopId": row.get("stopId"),
                    "delayMinutes": delay,
                }
            )

    return rows


def calculate_group_metrics(rows):
    delays = [row["delayMinutes"] for row in rows]

    result = {
        "arrivals": len(rows),
        "uniqueJourneys": len(
            {row["journeyKey"] for row in rows}
        ),
        "uniqueRoutes": len(
            {
                row["matchedRouteId"]
                for row in rows
                if row["matchedRouteId"]
            }
        ),
        "uniqueStops": len(
            {row["stopId"] for row in rows if row["stopId"]}
        ),
        "medianDelayMinutes": round(
            quantile(delays, 0.50),
            3,
        ),
        "p90DelayMinutes": round(
            quantile(delays, 0.90),
            3,
        ),
        "p99DelayMinutes": round(
            quantile(delays, 0.99),
            3,
        ),
    }

    for definition_id, definition in DEFINITIONS.items():
        count = sum(
            1
            for delay in delays
            if definition["predicate"](delay)
        )

        result[f"{definition_id}Count"] = count
        result[f"{definition_id}Percent"] = percent(
            count,
            len(delays),
        )

    return result


def write_csv(path, rows):
    if not rows:
        path.write_text("", encoding="utf-8")
        return

    columns = []

    for row in rows:
        for key in row:
            if key not in columns:
                columns.append(key)

    with path.open(
        "w",
        encoding="utf-8",
        newline="",
    ) as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=columns,
        )
        writer.writeheader()
        writer.writerows(rows)


if not INPUT_FILE.exists():
    raise SystemExit(f"Input file not found: {INPUT_FILE}")

rows = read_rows(INPUT_FILE)

if not rows:
    raise SystemExit("No analysis-ready arrivals were found.")

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

global_metrics = calculate_group_metrics(rows)

summary_rows = []

for definition_id, definition in DEFINITIONS.items():
    summary_rows.append(
        {
            "definitionId": definition_id,
            "definition": definition["label"],
            "count": global_metrics[
                f"{definition_id}Count"
            ],
            "percent": global_metrics[
                f"{definition_id}Percent"
            ],
        }
    )

operator_groups = defaultdict(list)

for row in rows:
    operator_groups[
        (
            row["operatorRef"],
            row["operatorName"],
        )
    ].append(row)

operator_rows = []

for (
    operator_ref,
    operator_name,
), operator_subset in operator_groups.items():
    metrics = calculate_group_metrics(operator_subset)

    operator_rows.append(
        {
            "operatorRef": operator_ref,
            "operatorName": operator_name,
            **metrics,
            "descriptiveSampleEligible": (
                metrics["uniqueJourneys"] >= 20
                and metrics["arrivals"] >= 500
            ),
        }
    )

operator_rows.sort(
    key=lambda row: (
        -(row["arrivals"] or 0),
        row["operatorName"] or "",
    )
)

write_csv(
    OUTPUT_DIR / "punctuality-definition-summary.csv",
    summary_rows,
)

write_csv(
    OUTPUT_DIR / "operator-punctuality-definitions.csv",
    operator_rows,
)

payload = {
    "schemaVersion": 1,
    "analysisVersion":
        "punctuality_definition_sensitivity_v1",
    "generatedAt":
        datetime.now(timezone.utc).isoformat(),
    "inputFile": str(INPUT_FILE.relative_to(ROOT)),
    "outputDirectory": str(
        OUTPUT_DIR.relative_to(ROOT)
    ),
    "globalMetrics": global_metrics,
    "definitions": {
        definition_id: definition["label"]
        for definition_id, definition
        in DEFINITIONS.items()
    },
    "interpretation": [
        (
            "The symmetric ±5-minute measure should be "
            "reported as timetable proximity, not as the "
            "primary on-time rate."
        ),
        (
            "Early running is reported separately because "
            "a bus departing before the timetable can cause "
            "passengers to miss the service."
        ),
        (
            "Continuous measures such as median and P90 delay "
            "remain the primary reliability evidence."
        ),
        (
            "These are descriptive results from a one-day "
            "frozen pilot and do not support final operator "
            "rankings."
        ),
    ],
}

(
    OUTPUT_DIR / "summary.json"
).write_text(
    json.dumps(payload, indent=2) + "\n",
    encoding="utf-8",
)

print("UniBus punctuality-definition sensitivity v1")
print(f"Input arrivals: {len(rows)}")
print()
print(f"{'Definition':<44}{'Count':>9}{'Percent':>11}")

for row in summary_rows:
    print(
        f"{row['definition']:<44}"
        f"{row['count']:>9}"
        f"{row['percent']:>10.2f}%"
    )

print()
print(
    "Key contrast:"
)
print(
    "  Passenger-oriented (-1 to +5): "
    f"{global_metrics['passenger_minus1_plus5Percent']:.2f}%"
)
print(
    "  Symmetric within ±5:            "
    f"{global_metrics['symmetric_pm5Percent']:.2f}%"
)
print(
    "  Early before -1 minute:         "
    f"{global_metrics['early_before_minus1Percent']:.2f}%"
)
print()
print(
    f"Files written to: "
    f"{OUTPUT_DIR.relative_to(ROOT)}"
)
print("  punctuality-definition-summary.csv")
print("  operator-punctuality-definitions.csv")
print("  summary.json")
