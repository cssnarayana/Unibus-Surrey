#!/usr/bin/env python3

import csv
import json
import math
import statistics
from collections import defaultdict
from pathlib import Path

ROOT = Path.cwd()

INPUT_FILE = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "stop-arrivals-v2-clean/analysis-ready-stop-arrivals.ndjson"
)

OUTPUT_DIR = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "reliability-sensitivity-v1"
)

EARLY_BEFORE = -1.0
ON_TIME_THROUGH = 5.0
SEVERE_LATE_AFTER = 10.0

SCENARIOS = [
    {
        "scenario": "baseline_all_clean",
        "description": "All analysis-ready clean arrivals",
        "predicate": lambda row: True,
    },
    {
        "scenario": "high_confidence_only",
        "description": "Arrival confidence is high",
        "predicate": lambda row: row["arrivalConfidence"] == "high",
    },
    {
        "scenario": "source_gap_le_60s",
        "description": "GPS source gap is at most 60 seconds",
        "predicate": lambda row: row["sourceGapSeconds"] is not None
        and row["sourceGapSeconds"] <= 60,
    },
    {
        "scenario": "source_gap_le_120s",
        "description": "GPS source gap is at most 120 seconds",
        "predicate": lambda row: row["sourceGapSeconds"] is not None
        and row["sourceGapSeconds"] <= 120,
    },
    {
        "scenario": "distance_le_75m",
        "description": "Reconstructed stop distance is at most 75 metres",
        "predicate": lambda row: row["distanceMetres"] is not None
        and row["distanceMetres"] <= 75,
    },
    {
        "scenario": "distance_le_150m",
        "description": "Reconstructed stop distance is at most 150 metres",
        "predicate": lambda row: row["distanceMetres"] is not None
        and row["distanceMetres"] <= 150,
    },
    {
        "scenario": "high_conf_gap_le_120s",
        "description": "High confidence and GPS source gap at most 120 seconds",
        "predicate": lambda row: row["arrivalConfidence"] == "high"
        and row["sourceGapSeconds"] is not None
        and row["sourceGapSeconds"] <= 120,
    },
    {
        "scenario": "high_conf_distance_le_75m",
        "description": "High confidence and distance at most 75 metres",
        "predicate": lambda row: row["arrivalConfidence"] == "high"
        and row["distanceMetres"] is not None
        and row["distanceMetres"] <= 75,
    },
    {
        "scenario": "direct_observations_only",
        "description": "Direct GPS stop observations only; diagnostic subset",
        "predicate": lambda row: row["arrivalMethod"] == "direct_observation",
    },
]


def read_ndjson(path):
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
                    f"Invalid JSON on line {line_number}: {error}"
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
                    "arrivalConfidence": row.get("arrivalConfidence"),
                    "arrivalMethod": row.get("arrivalMethod"),
                    "delayMinutes": delay,
                    "sourceGapSeconds": numeric(row.get("sourceGapSeconds")),
                    "distanceMetres": numeric(row.get("distanceMetres")),
                }
            )

    return rows


def numeric(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None

    return number if math.isfinite(number) else None


def quantile(values, probability):
    ordered = sorted(value for value in values if math.isfinite(value))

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
    return ordered[lower] * (1 - weight) + ordered[upper] * weight


def safe_mean(values):
    valid = [value for value in values if math.isfinite(value)]
    return statistics.fmean(valid) if valid else None


def safe_stdev(values):
    valid = [value for value in values if math.isfinite(value)]

    if not valid:
        return None

    if len(valid) == 1:
        return 0.0

    return statistics.stdev(valid)


def percent(numerator, denominator):
    if denominator <= 0:
        return None

    return numerator * 100.0 / denominator


def rounded(value, digits=3):
    if value is None or not math.isfinite(value):
        return None

    return round(value, digits)


def punctuality_class(delay):
    if delay < EARLY_BEFORE:
        return "early"

    if delay <= ON_TIME_THROUGH:
        return "on_time"

    if delay <= SEVERE_LATE_AFTER:
        return "late"

    return "severely_late"


def metrics(rows):
    delays = [row["delayMinutes"] for row in rows]
    classes = [punctuality_class(delay) for delay in delays]
    journey_counts = defaultdict(int)

    for row in rows:
        journey_counts[row["journeyKey"]] += 1

    journeys_with_two_or_more_stops = sum(
        1 for count in journey_counts.values() if count >= 2
    )

    return {
        "arrivals": len(rows),
        "uniqueJourneys": len(journey_counts),
        "journeysWithAtLeastTwoStops": journeys_with_two_or_more_stops,
        "uniqueOperators": len(
            {row["operatorRef"] for row in rows if row["operatorRef"]}
        ),
        "uniqueRoutes": len(
            {row["matchedRouteId"] for row in rows if row["matchedRouteId"]}
        ),
        "uniqueStops": len(
            {row["stopId"] for row in rows if row["stopId"]}
        ),
        "meanDelayMinutes": rounded(safe_mean(delays)),
        "standardDeviationMinutes": rounded(safe_stdev(delays)),
        "medianDelayMinutes": rounded(quantile(delays, 0.50)),
        "p90DelayMinutes": rounded(quantile(delays, 0.90)),
        "p99DelayMinutes": rounded(quantile(delays, 0.99)),
        "earlyPercent": rounded(
            percent(classes.count("early"), len(rows)), 2
        ),
        "onTimePercent": rounded(
            percent(classes.count("on_time"), len(rows)), 2
        ),
        "latePercent": rounded(
            percent(classes.count("late"), len(rows)), 2
        ),
        "severelyLatePercent": rounded(
            percent(classes.count("severely_late"), len(rows)), 2
        ),
        "withinFiveMinutesPercent": rounded(
            percent(
                sum(1 for delay in delays if abs(delay) <= 5),
                len(rows),
            ),
            2,
        ),
    }


def write_csv(path, rows):
    if not rows:
        path.write_text("", encoding="utf-8")
        return

    columns = []

    for row in rows:
        for key in row:
            if key not in columns:
                columns.append(key)

    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)


if not INPUT_FILE.exists():
    raise SystemExit(f"Input file not found: {INPUT_FILE}")

rows = read_ndjson(INPUT_FILE)

if not rows:
    raise SystemExit("No eligible rows found.")

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

scenario_rows = []
operator_rows = []
baseline = None

for scenario_definition in SCENARIOS:
    subset = [
        row
        for row in rows
        if scenario_definition["predicate"](row)
    ]

    result = {
        "scenario": scenario_definition["scenario"],
        "description": scenario_definition["description"],
        **metrics(subset),
    }

    if baseline is None:
        baseline = result

    result["coveragePercentOfBaseline"] = rounded(
        percent(result["arrivals"], baseline["arrivals"]),
        2,
    )
    result["medianDifferenceFromBaselineMinutes"] = rounded(
        (
            result["medianDelayMinutes"]
            - baseline["medianDelayMinutes"]
        )
        if result["medianDelayMinutes"] is not None
        else None
    )
    result["p90DifferenceFromBaselineMinutes"] = rounded(
        (
            result["p90DelayMinutes"]
            - baseline["p90DelayMinutes"]
        )
        if result["p90DelayMinutes"] is not None
        else None
    )
    result["onTimeDifferenceFromBaselinePoints"] = rounded(
        (
            result["onTimePercent"]
            - baseline["onTimePercent"]
        )
        if result["onTimePercent"] is not None
        else None,
        2,
    )

    scenario_rows.append(result)

    grouped = defaultdict(list)

    for row in subset:
        grouped[(row["operatorRef"], row["operatorName"])].append(row)

    for (operator_ref, operator_name), operator_subset in grouped.items():
        operator_result = metrics(operator_subset)

        operator_rows.append(
            {
                "scenario": scenario_definition["scenario"],
                "operatorRef": operator_ref,
                "operatorName": operator_name,
                **operator_result,
                "descriptiveSampleEligible": (
                    operator_result["uniqueJourneys"] >= 20
                    and operator_result["arrivals"] >= 500
                ),
            }
        )

write_csv(
    OUTPUT_DIR / "sensitivity-summary.csv",
    scenario_rows,
)

write_csv(
    OUTPUT_DIR / "operator-sensitivity.csv",
    sorted(
        operator_rows,
        key=lambda row: (
            row["scenario"],
            -(row["arrivals"] or 0),
            row["operatorName"] or "",
        ),
    ),
)

payload = {
    "schemaVersion": 1,
    "analysisVersion": "reliability_sensitivity_v1",
    "generatedAt": __import__("datetime").datetime.now(
        __import__("datetime").timezone.utc
    ).isoformat(),
    "inputFile": str(INPUT_FILE.relative_to(ROOT)),
    "outputDirectory": str(OUTPUT_DIR.relative_to(ROOT)),
    "punctualityThresholds": {
        "early": f"delay < {EARLY_BEFORE} minutes",
        "onTime": (
            f"{EARLY_BEFORE} <= delay <= "
            f"{ON_TIME_THROUGH} minutes"
        ),
        "late": (
            f"{ON_TIME_THROUGH} < delay <= "
            f"{SEVERE_LATE_AFTER} minutes"
        ),
        "severelyLate": (
            f"delay > {SEVERE_LATE_AFTER} minutes"
        ),
    },
    "scenarios": scenario_rows,
    "interpretationRules": [
        (
            "Treat a result as more robust when median, P90 and "
            "on-time percentage remain similar across high-confidence, "
            "short-gap and short-distance subsets."
        ),
        (
            "The direct-observation scenario is diagnostic only because "
            "it is expected to contain a very small and potentially "
            "unrepresentative subset."
        ),
        (
            "These are one-day pilot results and do not support final "
            "operator rankings or causal claims."
        ),
    ],
}

(OUTPUT_DIR / "summary.json").write_text(
    json.dumps(payload, indent=2) + "\n",
    encoding="utf-8",
)

print("UniBus reliability sensitivity analysis v1")
print(f"Input rows: {len(rows)}")
print(f"Scenarios: {len(scenario_rows)}")
print()
print(
    f"{'Scenario':<30}"
    f"{'Rows':>8}"
    f"{'Coverage':>10}"
    f"{'Median':>10}"
    f"{'P90':>10}"
    f"{'On-time':>10}"
)

for result in scenario_rows:
    print(
        f"{result['scenario']:<30}"
        f"{result['arrivals']:>8}"
        f"{result['coveragePercentOfBaseline']:>9.2f}%"
        f"{result['medianDelayMinutes']:>10.3f}"
        f"{result['p90DelayMinutes']:>10.3f}"
        f"{result['onTimePercent']:>9.2f}%"
    )

print()
print(f"Files written to: {OUTPUT_DIR.relative_to(ROOT)}")
print("  sensitivity-summary.csv")
print("  operator-sensitivity.csv")
print("  summary.json")
