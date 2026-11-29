#!/usr/bin/env python3

import csv
import json
import math
import statistics
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path.cwd()

BASE = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z"
)

PROPAGATION_FILE = (
    BASE / "reliability-kpis-v1/delay-propagation.csv"
)

ANALYSIS_DIR = (
    BASE / "delay-propagation-analysis-v1"
)

SUMMARY_FILE = ANALYSIS_DIR / "summary.json"
HOTSPOTS_FILE = ANALYSIS_DIR / "segment-hotspots.csv"

OUTPUT_DIR = (
    BASE / "delay-propagation-audit-v1"
)

MAJOR_CHANGE_MINUTES = 2.0


def numeric(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None

    return number if math.isfinite(number) else None


def integer(value):
    value = numeric(value)
    return int(round(value)) if value is not None else None


def boolean(value):
    return str(value).strip().lower() == "true"


def read_csv(path):
    if not path.exists():
        raise SystemExit(f"Missing file: {path}")

    with path.open(
        "r",
        encoding="utf-8-sig",
        newline="",
    ) as handle:
        return list(csv.DictReader(handle))


def quantile(values, probability):
    ordered = sorted(
        value for value in values if value is not None
    )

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


def rounded(value, digits=3):
    if value is None or not math.isfinite(value):
        return None

    return round(value, digits)


def percent(numerator, denominator):
    if denominator <= 0:
        return None

    return round(numerator * 100.0 / denominator, 2)


def metrics(rows):
    changes = [
        row["delayChangeMinutes"]
        for row in rows
        if row["delayChangeMinutes"] is not None
    ]

    deviations = [
        row["segmentDeviationMinutes"]
        for row in rows
        if row["segmentDeviationMinutes"] is not None
    ]

    return {
        "rows": len(rows),
        "uniqueJourneys": len(
            {row["journeyKey"] for row in rows}
        ),
        "medianDelayChangeMinutes": rounded(
            quantile(changes, 0.5)
        ),
        "p10DelayChangeMinutes": rounded(
            quantile(changes, 0.1)
        ),
        "p90DelayChangeMinutes": rounded(
            quantile(changes, 0.9)
        ),
        "meanDelayChangeMinutes": rounded(
            statistics.fmean(changes)
            if changes
            else None
        ),
        "medianSegmentDeviationMinutes": rounded(
            quantile(deviations, 0.5)
        ),
        "p90SegmentDeviationMinutes": rounded(
            quantile(deviations, 0.9)
        ),
        "delayGainPercent": percent(
            sum(1 for value in changes if value > 0),
            len(changes),
        ),
        "recoveryPercent": percent(
            sum(1 for value in changes if value < 0),
            len(changes),
        ),
        "majorDelayGainPercent": percent(
            sum(
                1
                for value in changes
                if value >= MAJOR_CHANGE_MINUTES
            ),
            len(changes),
        ),
        "majorRecoveryPercent": percent(
            sum(
                1
                for value in changes
                if value <= -MAJOR_CHANGE_MINUTES
            ),
            len(changes),
        ),
    }


if not SUMMARY_FILE.exists():
    raise SystemExit(f"Missing file: {SUMMARY_FILE}")

summary = json.loads(
    SUMMARY_FILE.read_text(encoding="utf-8")
)

raw_rows = read_csv(PROPAGATION_FILE)
hotspot_rows = read_csv(HOTSPOTS_FILE)

segments = []

for row in raw_rows:
    segments.append(
        {
            **row,
            "stopSequenceGap":
                integer(row.get("stopSequenceGap")),
            "scheduledSegmentSeconds":
                numeric(row.get("scheduledSegmentSeconds")),
            "observedSegmentSeconds":
                numeric(row.get("observedSegmentSeconds")),
            "delayChangeMinutes":
                numeric(row.get("delayChangeMinutes")),
            "segmentDeviationMinutes":
                numeric(row.get("segmentDeviationMinutes")),
            "bothHighConfidence":
                boolean(row.get("bothHighConfidence")),
        }
    )

consecutive = [
    row for row in segments
    if row["stopSequenceGap"] == 1
]

nonconsecutive = [
    row for row in segments
    if row["stopSequenceGap"] != 1
]

positive_schedule = [
    row for row in consecutive
    if (
        row["scheduledSegmentSeconds"] is not None
        and row["scheduledSegmentSeconds"] > 0
    )
]

zero_schedule = [
    row for row in consecutive
    if row["scheduledSegmentSeconds"] == 0
]

negative_schedule = [
    row for row in consecutive
    if (
        row["scheduledSegmentSeconds"] is not None
        and row["scheduledSegmentSeconds"] < 0
    )
]

missing_schedule = [
    row for row in consecutive
    if row["scheduledSegmentSeconds"] is None
]

high_confidence = [
    row for row in consecutive
    if row["bothHighConfidence"]
]

positive_high_confidence = [
    row for row in positive_schedule
    if row["bothHighConfidence"]
]

scenarios = [
    {
        "scenario": "all_consecutive",
        "description":
            "All consecutive observed stop pairs",
        **metrics(consecutive),
    },
    {
        "scenario": "positive_scheduled_time_only",
        "description":
            "Consecutive pairs with scheduled segment time above zero",
        **metrics(positive_schedule),
    },
    {
        "scenario": "both_high_confidence",
        "description":
            "Consecutive pairs where both arrivals are high confidence",
        **metrics(high_confidence),
    },
    {
        "scenario": "positive_schedule_and_high_confidence",
        "description":
            "Positive scheduled time and both arrivals high confidence",
        **metrics(positive_high_confidence),
    },
    {
        "scenario": "zero_scheduled_time_diagnostic",
        "description":
            "Consecutive pairs sharing the same timetable minute",
        **metrics(zero_schedule),
    },
]

baseline = scenarios[0]

for scenario in scenarios:
    scenario["coveragePercentOfBaseline"] = percent(
        scenario["rows"],
        baseline["rows"],
    )

    scenario["medianDifferenceFromBaselineMinutes"] = rounded(
        scenario["medianDelayChangeMinutes"]
        - baseline["medianDelayChangeMinutes"]
        if (
            scenario["medianDelayChangeMinutes"] is not None
            and baseline["medianDelayChangeMinutes"] is not None
        )
        else None
    )

    scenario["p90DifferenceFromBaselineMinutes"] = rounded(
        scenario["p90DelayChangeMinutes"]
        - baseline["p90DelayChangeMinutes"]
        if (
            scenario["p90DelayChangeMinutes"] is not None
            and baseline["p90DelayChangeMinutes"] is not None
        )
        else None
    )

zero_groups = Counter()

for row in zero_schedule:
    key = (
        row.get("operatorName") or row.get("operatorRef"),
        row.get("lineRef"),
        row.get("direction"),
    )
    zero_groups[key] += 1

zero_schedule_preview = []

for (
    operator_name,
    line_ref,
    direction,
), count in zero_groups.most_common(25):
    zero_schedule_preview.append(
        {
            "operatorName": operator_name,
            "lineRef": line_ref,
            "direction": direction,
            "zeroScheduledSegmentRows": count,
        }
    )

eligible_hotspot_count = sum(
    1
    for row in hotspot_rows
    if str(row.get("comparisonEligible", "")).lower()
    == "true"
)

summary_counts = summary.get("counts", {})

checks = [
    {
        "check": "all propagation rows",
        "actual": len(segments),
        "expected":
            summary_counts.get("allPropagationRows"),
    },
    {
        "check": "consecutive segments",
        "actual": len(consecutive),
        "expected":
            summary_counts.get("consecutiveStopSegments"),
    },
    {
        "check": "non-consecutive rows",
        "actual": len(nonconsecutive),
        "expected":
            summary_counts.get(
                "nonConsecutiveStopSequenceRows"
            ),
    },
    {
        "check": "segment groups",
        "actual": len(hotspot_rows),
        "expected":
            summary_counts.get("segmentGroups"),
    },
    {
        "check": "eligible segment groups",
        "actual": eligible_hotspot_count,
        "expected":
            summary_counts.get("eligibleSegmentGroups"),
    },
]

for check in checks:
    check["passed"] = (
        check["expected"] is not None
        and int(check["actual"])
        == int(check["expected"])
    )

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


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


write_csv(
    OUTPUT_DIR / "segment-sensitivity.csv",
    scenarios,
)

write_csv(
    OUTPUT_DIR / "zero-scheduled-time-preview.csv",
    zero_schedule_preview,
)

payload = {
    "schemaVersion": 1,
    "auditVersion":
        "delay_propagation_audit_v1",
    "generatedAt":
        __import__("datetime").datetime.now(
            __import__("datetime").timezone.utc
        ).isoformat(),
    "inputFiles": {
        "propagation": str(
            PROPAGATION_FILE.relative_to(ROOT)
        ),
        "analysisSummary": str(
            SUMMARY_FILE.relative_to(ROOT)
        ),
        "hotspots": str(
            HOTSPOTS_FILE.relative_to(ROOT)
        ),
    },
    "counts": {
        "allRows": len(segments),
        "consecutiveRows": len(consecutive),
        "nonConsecutiveRows": len(nonconsecutive),
        "positiveScheduledTimeRows":
            len(positive_schedule),
        "zeroScheduledTimeRows":
            len(zero_schedule),
        "negativeScheduledTimeRows":
            len(negative_schedule),
        "missingScheduledTimeRows":
            len(missing_schedule),
        "zeroScheduledTimePercentOfConsecutive":
            percent(
                len(zero_schedule),
                len(consecutive),
            ),
    },
    "checks": checks,
    "scenarios": scenarios,
    "interpretationGuardrails": [
        (
            "A zero scheduled segment time usually means adjacent "
            "stops share the same minute in the timetable; it does "
            "not automatically mean the reconstructed arrivals are invalid."
        ),
        (
            "Delay-change analysis remains mathematically usable, "
            "but scheduled-versus-observed segment-time interpretation "
            "is less precise where timetable times are minute-rounded."
        ),
        (
            "Robustness should be judged by comparing all consecutive "
            "segments with the positive-scheduled-time and high-confidence "
            "subsets."
        ),
        (
            "Only 78 physical segment groups currently meet the pilot "
            "sample threshold, so hotspot names remain provisional."
        ),
    ],
}

(
    OUTPUT_DIR / "summary.json"
).write_text(
    json.dumps(payload, indent=2) + "\n",
    encoding="utf-8",
)

print("UniBus delay propagation audit v1")
print()

for check in checks:
    marker = "PASS" if check["passed"] else "FAIL"
    print(
        f"{marker:<4}  {check['check']:<30} "
        f"actual={check['actual']} "
        f"expected={check['expected']}"
    )

print()
print("Scheduled segment-time quality:")
print(
    f"  Positive: {len(positive_schedule)}"
)
print(
    f"  Zero:     {len(zero_schedule)} "
    f"({percent(len(zero_schedule), len(consecutive))}%)"
)
print(
    f"  Negative: {len(negative_schedule)}"
)
print(
    f"  Missing:  {len(missing_schedule)}"
)

print()
print(
    f"{'Scenario':<38}"
    f"{'Rows':>8}"
    f"{'Coverage':>10}"
    f"{'Median':>10}"
    f"{'P90':>10}"
    f"{'Major+':>10}"
    f"{'Major-':>10}"
)

for scenario in scenarios:
    print(
        f"{scenario['scenario']:<38}"
        f"{scenario['rows']:>8}"
        f"{scenario['coveragePercentOfBaseline']:>9.2f}%"
        f"{scenario['medianDelayChangeMinutes']:>10.3f}"
        f"{scenario['p90DelayChangeMinutes']:>10.3f}"
        f"{scenario['majorDelayGainPercent']:>9.2f}%"
        f"{scenario['majorRecoveryPercent']:>9.2f}%"
    )

print()
if all(check["passed"] for check in checks):
    print("AUDIT RESULT: ALL COUNT CHECKS PASSED")
else:
    print("AUDIT RESULT: ONE OR MORE COUNT CHECKS FAILED")

print()
print(
    f"Files written to: "
    f"{OUTPUT_DIR.relative_to(ROOT)}"
)
print("  segment-sensitivity.csv")
print("  zero-scheduled-time-preview.csv")
print("  summary.json")
