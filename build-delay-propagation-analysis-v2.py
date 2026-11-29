#!/usr/bin/env python3

import csv
import json
import math
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path.cwd()

BASE = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "reliability-kpis-v1"
)

JOURNEY_FILE = BASE / "journey-kpis.csv"
PROPAGATION_FILE = BASE / "delay-propagation.csv"

OUTPUT_DIR = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "delay-propagation-analysis-v2"
)

MIN_SEGMENT_JOURNEYS = 10
MIN_SEGMENT_OBSERVATIONS = 20
MIN_ROUTE_JOURNEYS = 20
MIN_OPERATOR_JOURNEYS = 20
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


def rounded(value, digits=3):
    if value is None or not math.isfinite(value):
        return None

    return round(value, digits)


def percent(numerator, denominator):
    if denominator <= 0:
        return None

    return round(numerator * 100.0 / denominator, 2)


def safe_mean(values):
    valid = [value for value in values if value is not None]

    if not valid:
        return None

    return statistics.fmean(valid)


def safe_stdev(values):
    valid = [value for value in values if value is not None]

    if not valid:
        return None

    if len(valid) == 1:
        return 0.0

    return statistics.stdev(valid)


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


def read_csv(path):
    if not path.exists():
        raise SystemExit(f"Missing input file: {path}")

    with path.open(
        "r",
        encoding="utf-8-sig",
        newline="",
    ) as handle:
        return list(csv.DictReader(handle))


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


def segment_metrics(rows):
    delay_changes = [
        row["delayChangeMinutes"]
        for row in rows
        if row["delayChangeMinutes"] is not None
    ]

    deviations = [
        row["segmentDeviationMinutes"]
        for row in rows
        if row["segmentDeviationMinutes"] is not None
    ]

    unique_journeys = len(
        {row["journeyKey"] for row in rows}
    )

    return {
        "segmentObservations": len(rows),
        "uniqueJourneys": unique_journeys,
        "comparisonEligible": (
            len(rows) >= MIN_SEGMENT_OBSERVATIONS
            and unique_journeys >= MIN_SEGMENT_JOURNEYS
        ),
        "meanDelayChangeMinutes": rounded(
            safe_mean(delay_changes)
        ),
        "standardDeviationDelayChangeMinutes": rounded(
            safe_stdev(delay_changes)
        ),
        "medianDelayChangeMinutes": rounded(
            quantile(delay_changes, 0.5)
        ),
        "p10DelayChangeMinutes": rounded(
            quantile(delay_changes, 0.1)
        ),
        "p90DelayChangeMinutes": rounded(
            quantile(delay_changes, 0.9)
        ),
        "meanSegmentDeviationMinutes": rounded(
            safe_mean(deviations)
        ),
        "medianSegmentDeviationMinutes": rounded(
            quantile(deviations, 0.5)
        ),
        "p90SegmentDeviationMinutes": rounded(
            quantile(deviations, 0.9)
        ),
        "delayGainPercent": percent(
            sum(1 for value in delay_changes if value > 0),
            len(delay_changes),
        ),
        "recoveryPercent": percent(
            sum(1 for value in delay_changes if value < 0),
            len(delay_changes),
        ),
        "stablePercent": percent(
            sum(1 for value in delay_changes if value == 0),
            len(delay_changes),
        ),
        "majorDelayGainPercent": percent(
            sum(
                1
                for value in delay_changes
                if value >= MAJOR_CHANGE_MINUTES
            ),
            len(delay_changes),
        ),
        "majorRecoveryPercent": percent(
            sum(
                1
                for value in delay_changes
                if value <= -MAJOR_CHANGE_MINUTES
            ),
            len(delay_changes),
        ),
        "bothHighConfidencePercent": percent(
            sum(
                1
                for row in rows
                if row["bothHighConfidence"]
            ),
            len(rows),
        ),
        "medianScheduledSegmentSeconds": rounded(
            quantile(
                [
                    row["scheduledSegmentSeconds"]
                    for row in rows
                ],
                0.5,
            ),
            1,
        ),
        "medianObservedSegmentSeconds": rounded(
            quantile(
                [
                    row["observedSegmentSeconds"]
                    for row in rows
                ],
                0.5,
            ),
            1,
        ),
    }


def recovery_metrics(rows):
    meaningful = [
        row
        for row in rows
        if row["recoveryStatus"] != "insufficient_delay_gain"
    ]

    statuses = Counter(
        row["recoveryStatus"] for row in rows
    )

    meaningful_statuses = Counter(
        row["recoveryStatus"] for row in meaningful
    )

    return {
        "journeys": len(rows),
        "journeysWithAtLeastTwoObservedStops": sum(
            1 for row in rows if row["observedStops"] >= 2
        ),
        "meaningfulGainJourneys": len(meaningful),
        "meaningfulGainPercent": percent(
            len(meaningful),
            len(rows),
        ),
        "insufficientDelayGainJourneys":
            statuses["insufficient_delay_gain"],
        "noRecoveryJourneys":
            statuses["no_recovery"],
        "partialRecoveryJourneys":
            statuses["partial_recovery"],
        "fullRecoveryJourneys":
            statuses["full_recovery"],
        "noRecoveryPercentOfMeaningful": percent(
            meaningful_statuses["no_recovery"],
            len(meaningful),
        ),
        "partialRecoveryPercentOfMeaningful": percent(
            meaningful_statuses["partial_recovery"],
            len(meaningful),
        ),
        "fullRecoveryPercentOfMeaningful": percent(
            meaningful_statuses["full_recovery"],
            len(meaningful),
        ),
        "medianFirstObservedDelayMinutes": rounded(
            quantile(
                [
                    row["firstObservedDelayMinutes"]
                    for row in rows
                ],
                0.5,
            )
        ),
        "medianLastObservedDelayMinutes": rounded(
            quantile(
                [
                    row["lastObservedDelayMinutes"]
                    for row in rows
                ],
                0.5,
            )
        ),
        "medianNetDelayChangeMinutes": rounded(
            quantile(
                [
                    row["netDelayChangeMinutes"]
                    for row in rows
                ],
                0.5,
            )
        ),
        "medianDelayGainedMinutes": rounded(
            quantile(
                [
                    row["delayGainedMinutes"]
                    for row in meaningful
                ],
                0.5,
            )
        ),
        "medianDelayRecoveredMinutes": rounded(
            quantile(
                [
                    row["delayRecoveredMinutes"]
                    for row in meaningful
                ],
                0.5,
            )
        ),
        "medianCappedRecoveryRate": rounded(
            quantile(
                [
                    row["recoveryRateCapped"]
                    for row in meaningful
                ],
                0.5,
            ),
            4,
        ),
    }


journey_rows_raw = read_csv(JOURNEY_FILE)
segment_rows_raw = read_csv(PROPAGATION_FILE)

journeys = []

for row in journey_rows_raw:
    journeys.append(
        {
            **row,
            "observedStops":
                integer(row.get("observedStops")) or 0,
            "firstObservedDelayMinutes":
                numeric(row.get("initialDelayMinutes")),
            "lastObservedDelayMinutes":
                numeric(row.get("finalDelayMinutes")),
            "netDelayChangeMinutes":
                numeric(row.get("netDelayChangeMinutes")),
            "delayGainedMinutes":
                numeric(row.get("delayGainedMinutes")),
            "delayRecoveredMinutes":
                numeric(row.get("delayRecoveredMinutes")),
            "recoveryRateCapped":
                numeric(row.get("recoveryRateCapped")),
        }
    )

segments = []

for row in segment_rows_raw:
    segments.append(
        {
            **row,
            "fromStopSequence":
                integer(row.get("fromStopSequence")),
            "toStopSequence":
                integer(row.get("toStopSequence")),
            "stopSequenceGap":
                integer(row.get("stopSequenceGap")),
            "delayChangeMinutes":
                numeric(row.get("delayChangeMinutes")),
            "scheduledSegmentSeconds":
                numeric(row.get("scheduledSegmentSeconds")),
            "observedSegmentSeconds":
                numeric(row.get("observedSegmentSeconds")),
            "segmentDeviationMinutes":
                numeric(row.get("segmentDeviationMinutes")),
            "bothHighConfidence":
                boolean(row.get("bothHighConfidence")),
        }
    )

consecutive = [
    row
    for row in segments
    if row["stopSequenceGap"] == 1
]

headline_segments = [
    row
    for row in consecutive
    if (
        row["scheduledSegmentSeconds"] is not None
        and row["scheduledSegmentSeconds"] > 0
        and row["delayChangeMinutes"] is not None
        and row["segmentDeviationMinutes"] is not None
    )
]

zero_duration_segments = [
    row
    for row in consecutive
    if row["scheduledSegmentSeconds"] == 0
]

nonconsecutive_segments = [
    row
    for row in segments
    if row["stopSequenceGap"] != 1
]

segment_groups = defaultdict(list)

for row in headline_segments:
    key = (
        row.get("operatorRef"),
        row.get("operatorName"),
        row.get("matchedRouteId"),
        row.get("lineRef"),
        row.get("direction"),
        row.get("fromStopId"),
        row.get("fromStopName"),
        row.get("fromStopSequence"),
        row.get("toStopId"),
        row.get("toStopName"),
        row.get("toStopSequence"),
    )
    segment_groups[key].append(row)

segment_hotspots = []

for key, rows in segment_groups.items():
    (
        operator_ref,
        operator_name,
        route_id,
        line_ref,
        direction,
        from_stop_id,
        from_stop_name,
        from_sequence,
        to_stop_id,
        to_stop_name,
        to_sequence,
    ) = key

    segment_hotspots.append(
        {
            "operatorRef": operator_ref,
            "operatorName": operator_name,
            "matchedRouteId": route_id,
            "lineRef": line_ref,
            "direction": direction,
            "fromStopId": from_stop_id,
            "fromStopName": from_stop_name,
            "fromStopSequence": from_sequence,
            "toStopId": to_stop_id,
            "toStopName": to_stop_name,
            "toStopSequence": to_sequence,
            **segment_metrics(rows),
        }
    )

segment_hotspots.sort(
    key=lambda row: (
        row["operatorName"] or "",
        row["lineRef"] or "",
        row["direction"] or "",
        row["fromStopSequence"] or 0,
    )
)

eligible_hotspots = [
    row
    for row in segment_hotspots
    if row["comparisonEligible"]
]

top_delay_gain = sorted(
    eligible_hotspots,
    key=lambda row: (
        -(
            row["medianDelayChangeMinutes"]
            if row["medianDelayChangeMinutes"] is not None
            else -999
        ),
        -row["uniqueJourneys"],
    ),
)[:50]

top_recovery = sorted(
    eligible_hotspots,
    key=lambda row: (
        (
            row["medianDelayChangeMinutes"]
            if row["medianDelayChangeMinutes"] is not None
            else 999
        ),
        -row["uniqueJourneys"],
    ),
)[:50]

route_groups = defaultdict(list)

for row in journeys:
    key = (
        row.get("operatorRef"),
        row.get("operatorName"),
        row.get("matchedRouteId"),
        row.get("lineRef"),
        row.get("direction"),
    )
    route_groups[key].append(row)

route_recovery = []

for key, rows in route_groups.items():
    (
        operator_ref,
        operator_name,
        route_id,
        line_ref,
        direction,
    ) = key

    metrics = recovery_metrics(rows)

    route_recovery.append(
        {
            "operatorRef": operator_ref,
            "operatorName": operator_name,
            "matchedRouteId": route_id,
            "lineRef": line_ref,
            "direction": direction,
            **metrics,
            "comparisonEligible":
                metrics["journeys"] >= MIN_ROUTE_JOURNEYS,
        }
    )

route_recovery.sort(
    key=lambda row: (
        row["operatorName"] or "",
        row["lineRef"] or "",
        row["direction"] or "",
    )
)

operator_groups = defaultdict(list)

for row in journeys:
    key = (
        row.get("operatorRef"),
        row.get("operatorName"),
    )
    operator_groups[key].append(row)

operator_recovery = []

for key, rows in operator_groups.items():
    operator_ref, operator_name = key
    metrics = recovery_metrics(rows)

    operator_recovery.append(
        {
            "operatorRef": operator_ref,
            "operatorName": operator_name,
            **metrics,
            "comparisonEligible":
                metrics["journeys"] >= MIN_OPERATOR_JOURNEYS,
        }
    )

operator_recovery.sort(
    key=lambda row: (
        -(row["journeys"] or 0),
        row["operatorName"] or "",
    )
)

zero_duration_groups = defaultdict(list)

for row in zero_duration_segments:
    key = (
        row.get("operatorRef"),
        row.get("operatorName"),
        row.get("matchedRouteId"),
        row.get("lineRef"),
        row.get("direction"),
        row.get("fromStopId"),
        row.get("fromStopName"),
        row.get("toStopId"),
        row.get("toStopName"),
    )
    zero_duration_groups[key].append(row)

zero_duration_diagnostic = []

for key, rows in zero_duration_groups.items():
    (
        operator_ref,
        operator_name,
        route_id,
        line_ref,
        direction,
        from_stop_id,
        from_stop_name,
        to_stop_id,
        to_stop_name,
    ) = key

    zero_duration_diagnostic.append(
        {
            "operatorRef": operator_ref,
            "operatorName": operator_name,
            "matchedRouteId": route_id,
            "lineRef": line_ref,
            "direction": direction,
            "fromStopId": from_stop_id,
            "fromStopName": from_stop_name,
            "toStopId": to_stop_id,
            "toStopName": to_stop_name,
            "segmentObservations": len(rows),
            "uniqueJourneys": len(
                {row["journeyKey"] for row in rows}
            ),
            "medianObservedSegmentSeconds": rounded(
                quantile(
                    [
                        row["observedSegmentSeconds"]
                        for row in rows
                    ],
                    0.5,
                ),
                1,
            ),
            "medianApparentDelayGainMinutes": rounded(
                quantile(
                    [
                        row["delayChangeMinutes"]
                        for row in rows
                    ],
                    0.5,
                )
            ),
        }
    )

zero_duration_diagnostic.sort(
    key=lambda row: (
        -row["segmentObservations"],
        row["operatorName"] or "",
        row["lineRef"] or "",
    )
)

global_recovery = recovery_metrics(journeys)
global_segments = segment_metrics(headline_segments)

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

write_csv(
    OUTPUT_DIR / "valid-segment-hotspots.csv",
    segment_hotspots,
)

write_csv(
    OUTPUT_DIR / "top-delay-gain-segments.csv",
    top_delay_gain,
)

write_csv(
    OUTPUT_DIR / "top-recovery-segments.csv",
    top_recovery,
)

write_csv(
    OUTPUT_DIR / "route-recovery-kpis.csv",
    route_recovery,
)

write_csv(
    OUTPUT_DIR / "operator-recovery-kpis.csv",
    operator_recovery,
)

write_csv(
    OUTPUT_DIR / "zero-duration-segments-diagnostic.csv",
    zero_duration_diagnostic,
)

summary = {
    "schemaVersion": 2,
    "analysisVersion": "delay_propagation_analysis_v2",
    "generatedAt": datetime.now(
        timezone.utc
    ).isoformat(),
    "inputFiles": {
        "journeyKpis": str(
            JOURNEY_FILE.relative_to(ROOT)
        ),
        "delayPropagation": str(
            PROPAGATION_FILE.relative_to(ROOT)
        ),
    },
    "outputDirectory": str(
        OUTPUT_DIR.relative_to(ROOT)
    ),
    "headlineEligibilityRule": (
        "stopSequenceGap == 1 and scheduledSegmentSeconds > 0"
    ),
    "thresholds": {
        "majorDelayChangeMinutes":
            MAJOR_CHANGE_MINUTES,
        "minimumSegmentJourneys":
            MIN_SEGMENT_JOURNEYS,
        "minimumSegmentObservations":
            MIN_SEGMENT_OBSERVATIONS,
        "minimumRouteJourneys":
            MIN_ROUTE_JOURNEYS,
        "minimumOperatorJourneys":
            MIN_OPERATOR_JOURNEYS,
    },
    "counts": {
        "journeys": len(journeys),
        "allPropagationRows": len(segments),
        "allConsecutiveRows": len(consecutive),
        "headlineValidSegments":
            len(headline_segments),
        "zeroDurationDiagnosticRows":
            len(zero_duration_segments),
        "nonConsecutiveRows":
            len(nonconsecutive_segments),
        "validSegmentGroups":
            len(segment_hotspots),
        "eligibleValidSegmentGroups":
            len(eligible_hotspots),
        "zeroDurationDiagnosticGroups":
            len(zero_duration_diagnostic),
        "routeRecoveryGroups":
            len(route_recovery),
        "operatorRecoveryGroups":
            len(operator_recovery),
    },
    "globalJourneyRecovery": global_recovery,
    "globalValidSegmentMetrics": global_segments,
    "interpretationGuardrails": [
        (
            "Headline propagation metrics and hotspot rankings "
            "exclude adjacent stops with zero scheduled travel time."
        ),
        (
            "Zero-duration timetable segments are retained only "
            "as a diagnostic output because minute-rounded schedule "
            "times mechanically force apparent positive delay growth."
        ),
        (
            "Journey recovery measures are unchanged from v1 because "
            "they are calculated from journey-level delay profiles."
        ),
        (
            "First and last observed delay refer to the first and last "
            "clean observed stops, not necessarily the route origin "
            "and destination."
        ),
        (
            "Only eligible segment groups should be used for provisional "
            "pilot hotspot reporting."
        ),
        (
            "All results remain descriptive one-day pilot findings."
        ),
    ],
}

(
    OUTPUT_DIR / "summary.json"
).write_text(
    json.dumps(summary, indent=2) + "\n",
    encoding="utf-8",
)

print("UniBus delay propagation analysis v2")
print(f"Journeys: {len(journeys)}")
print(f"All propagation rows: {len(segments)}")
print(f"All consecutive rows: {len(consecutive)}")
print(
    "Headline valid segments: "
    f"{len(headline_segments)}"
)
print(
    "Zero-duration rows moved to diagnostic: "
    f"{len(zero_duration_segments)}"
)
print(
    "Non-consecutive rows excluded: "
    f"{len(nonconsecutive_segments)}"
)
print(
    "Eligible valid hotspot groups: "
    f"{len(eligible_hotspots)}/{len(segment_hotspots)}"
)
print()
print("Corrected headline segment metrics:")
print(
    "  Median delay change: "
    f"{global_segments['medianDelayChangeMinutes']} minutes"
)
print(
    "  P90 delay change: "
    f"{global_segments['p90DelayChangeMinutes']} minutes"
)
print(
    "  Delay-gain segments: "
    f"{global_segments['delayGainPercent']}%"
)
print(
    "  Recovery segments: "
    f"{global_segments['recoveryPercent']}%"
)
print(
    "  Major delay-gain segments: "
    f"{global_segments['majorDelayGainPercent']}%"
)
print(
    "  Major recovery segments: "
    f"{global_segments['majorRecoveryPercent']}%"
)
print()
print(
    f"Files written to: "
    f"{OUTPUT_DIR.relative_to(ROOT)}"
)
print("  valid-segment-hotspots.csv")
print("  top-delay-gain-segments.csv")
print("  top-recovery-segments.csv")
print("  route-recovery-kpis.csv")
print("  operator-recovery-kpis.csv")
print("  zero-duration-segments-diagnostic.csv")
print("  summary.json")
