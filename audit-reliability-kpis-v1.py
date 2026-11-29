#!/usr/bin/env python3

import csv
import json
import math
import sys
from collections import Counter
from pathlib import Path

ROOT = Path.cwd()
BASE = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "reliability-kpis-v1"
)

SUMMARY_FILE = BASE / "summary.json"
JOURNEY_FILE = BASE / "journey-kpis.csv"
PROPAGATION_FILE = BASE / "delay-propagation.csv"
STOP_FILE = BASE / "stop-kpis.csv"
ROUTE_FILE = BASE / "route-kpis.csv"
OPERATOR_FILE = BASE / "operator-kpis.csv"

TOLERANCE = 0.02


def fail(message):
    print(f"ERROR: {message}")
    sys.exit(1)


def read_csv(path):
    if not path.exists():
        fail(f"Missing file: {path}")
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def number(value):
    if value is None:
        return None
    text = str(value).strip()
    if text == "":
        return None
    try:
        return float(text)
    except ValueError:
        return None


def integer(value):
    value = number(value)
    return int(round(value)) if value is not None else None


def close(a, b, tolerance=TOLERANCE):
    if a is None or b is None:
        return False
    return abs(a - b) <= tolerance


def first_present(mapping, *keys):
    for key in keys:
        if key in mapping:
            return mapping[key]
    return None


def summary_count(summary, *keys):
    counts = summary.get("counts", {})
    for key in keys:
        if key in counts:
            return int(counts[key])
    return None


def print_check(label, passed, detail):
    marker = "PASS" if passed else "FAIL"
    print(f"{marker:<4}  {label:<44} {detail}")


if not SUMMARY_FILE.exists():
    fail(f"Missing file: {SUMMARY_FILE}")

summary = json.loads(SUMMARY_FILE.read_text(encoding="utf-8"))
journeys = read_csv(JOURNEY_FILE)
segments = read_csv(PROPAGATION_FILE)
stops = read_csv(STOP_FILE)
routes = read_csv(ROUTE_FILE)
operators = read_csv(OPERATOR_FILE)

expected_arrivals = summary_count(
    summary, "analysisReadyRows", "analysisEligibleRows"
)
expected_journeys = summary_count(summary, "journeys")
expected_segments = summary_count(summary, "propagationSegments")
expected_stop_groups = summary_count(summary, "stopKpiGroups")
expected_route_groups = summary_count(summary, "routeKpiGroups")
expected_operator_groups = summary_count(summary, "operatorKpiGroups")

print("UniBus reliability KPI audit v1")
print(f"Directory: {BASE.relative_to(ROOT)}")
print()

checks = []

checks.append((
    "Journey CSV row count",
    len(journeys) == expected_journeys,
    f"actual={len(journeys)} expected={expected_journeys}",
))
checks.append((
    "Propagation CSV row count",
    len(segments) == expected_segments,
    f"actual={len(segments)} expected={expected_segments}",
))
checks.append((
    "Stop KPI group count",
    len(stops) == expected_stop_groups,
    f"actual={len(stops)} expected={expected_stop_groups}",
))
checks.append((
    "Route KPI group count",
    len(routes) == expected_route_groups,
    f"actual={len(routes)} expected={expected_route_groups}",
))
checks.append((
    "Operator KPI group count",
    len(operators) == expected_operator_groups,
    f"actual={len(operators)} expected={expected_operator_groups}",
))

journey_keys = [row.get("journeyKey", "") for row in journeys]
duplicate_journeys = len(journey_keys) - len(set(journey_keys))
checks.append((
    "Unique journey keys",
    duplicate_journeys == 0,
    f"duplicates={duplicate_journeys}",
))

observed_stop_total = sum(
    integer(row.get("observedStops")) or 0 for row in journeys
)
checks.append((
    "Journey observed-stop total",
    observed_stop_total == expected_arrivals,
    f"actual={observed_stop_total} expected={expected_arrivals}",
))

expected_segment_total = sum(
    max((integer(row.get("observedStops")) or 0) - 1, 0)
    for row in journeys
)
checks.append((
    "Segments equal sum(observed stops - 1)",
    expected_segment_total == len(segments),
    f"actual={len(segments)} expected={expected_segment_total}",
))

for label, rows in (
    ("Stop KPI arrival total", stops),
    ("Route KPI arrival total", routes),
    ("Operator KPI arrival total", operators),
):
    total = sum(integer(row.get("arrivals")) or 0 for row in rows)
    checks.append((
        label,
        total == expected_arrivals,
        f"actual={total} expected={expected_arrivals}",
    ))

recovery_counts = Counter(
    row.get("recoveryStatus", "") for row in journeys
)
checks.append((
    "Recovery statuses cover every journey",
    sum(recovery_counts.values()) == len(journeys),
    f"count={sum(recovery_counts.values())}",
))

journey_equation_issues = []
rate_issues = []
insufficient_rate_issues = []

for row in journeys:
    initial = number(row.get("initialDelayMinutes"))
    final = number(row.get("finalDelayMinutes"))
    maximum = number(row.get("maximumDelayMinutes"))
    gained = number(row.get("delayGainedMinutes"))
    recovered = number(row.get("delayRecoveredMinutes"))
    rate = number(row.get("recoveryRateCapped"))
    status = row.get("recoveryStatus", "")

    if None not in (initial, maximum, gained):
        if not close(gained, maximum - initial):
            journey_equation_issues.append(row.get("journeyKey"))

    if None not in (final, maximum, recovered):
        if not close(recovered, maximum - final):
            journey_equation_issues.append(row.get("journeyKey"))

    if rate is not None and not (-TOLERANCE <= rate <= 1 + TOLERANCE):
        rate_issues.append(row.get("journeyKey"))

    if status == "insufficient_delay_gain" and rate is not None:
        insufficient_rate_issues.append(row.get("journeyKey"))

checks.append((
    "Journey gain/recovery equations",
    len(journey_equation_issues) == 0,
    f"issues={len(set(journey_equation_issues))}",
))
checks.append((
    "Capped recovery rates lie in [0,1]",
    len(rate_issues) == 0,
    f"issues={len(rate_issues)}",
))
checks.append((
    "No rate for insufficient-gain journeys",
    len(insufficient_rate_issues) == 0,
    f"issues={len(insufficient_rate_issues)}",
))

segment_equation_issues = []
segment_time_issues = []

for row in segments:
    from_delay = number(row.get("fromDelayMinutes"))
    to_delay = number(row.get("toDelayMinutes"))
    change = number(row.get("delayChangeMinutes"))

    scheduled = number(row.get("scheduledSegmentSeconds"))
    observed = number(row.get("observedSegmentSeconds"))
    deviation = number(row.get("segmentDeviationSeconds"))

    if None not in (from_delay, to_delay, change):
        if not close(change, to_delay - from_delay):
            segment_equation_issues.append(row.get("journeyKey"))

    if None not in (scheduled, observed, deviation):
        if not close(deviation, observed - scheduled, tolerance=0.2):
            segment_time_issues.append(row.get("journeyKey"))

checks.append((
    "Propagation delay-change equations",
    len(segment_equation_issues) == 0,
    f"issues={len(segment_equation_issues)}",
))
checks.append((
    "Propagation segment-time equations",
    len(segment_time_issues) == 0,
    f"issues={len(segment_time_issues)}",
))

for label, passed, detail in checks:
    print_check(label, passed, detail)

print()
print("Recovery-status counts:")
for status in (
    "insufficient_delay_gain",
    "no_recovery",
    "partial_recovery",
    "full_recovery",
):
    print(f"  {status:<26} {recovery_counts.get(status, 0):>5}")

one_stop_journeys = sum(
    1 for row in journeys
    if (integer(row.get("observedStops")) or 0) <= 1
)

print()
print(f"One-stop journeys: {one_stop_journeys}")

eligible_operators = [
    row for row in operators
    if str(
        first_present(
            row,
            "comparisonEligible",
            "headlineBenchmarkEligible",
        )
    ).lower() == "true"
]

print(
    "Operator groups meeting the current descriptive "
    f"sample threshold: {len(eligible_operators)}/{len(operators)}"
)

print()
print("Operator coverage preview (descriptive only):")
preview = sorted(
    operators,
    key=lambda row: integer(row.get("arrivals")) or 0,
    reverse=True,
)

for row in preview:
    name = row.get("operatorName") or row.get("operatorRef") or "unknown"
    arrivals = integer(row.get("arrivals")) or 0
    journeys_count = integer(row.get("uniqueJourneys")) or 0
    median = number(
        first_present(row, "medianMinutes", "medianDelayMinutes")
    )
    p90 = number(
        first_present(row, "p90Minutes", "p90DelayMinutes")
    )
    eligible = first_present(
        row,
        "comparisonEligible",
        "headlineBenchmarkEligible",
    )
    print(
        f"  {name[:26]:<26} "
        f"arrivals={arrivals:>5} "
        f"journeys={journeys_count:>4} "
        f"median={median if median is not None else 'NA':>6} "
        f"p90={p90 if p90 is not None else 'NA':>6} "
        f"eligible={eligible}"
    )

failed = [label for label, passed, _ in checks if not passed]

print()
if failed:
    print(f"AUDIT RESULT: FAILED ({len(failed)} checks)")
    for label in failed:
        print(f"  - {label}")
    sys.exit(2)

print("AUDIT RESULT: ALL INTERNAL CONSISTENCY CHECKS PASSED")
print()
print("Interpretation guardrails:")
print("  - This is a one-day frozen pilot.")
print("  - Initial and final delays refer to the first and last CLEAN OBSERVED stops,")
print("    not necessarily the scheduled origin and destination.")
print("  - Current operator and route results are descriptive, not adjusted comparisons.")
print("  - Most arrivals are reconstructed by segment interpolation, so sensitivity")
print("    analysis must later test reconstruction assumptions.")
