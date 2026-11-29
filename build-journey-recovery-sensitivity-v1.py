#!/usr/bin/env python3

import csv
import json
import math
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path.cwd()

INPUT_FILE = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "stop-arrivals-v2-clean/analysis-ready-stop-arrivals.ndjson"
)

OUTPUT_DIR = ROOT / (
    "data/analysis-snapshots/pilot-20260724T142533Z/"
    "journey-recovery-sensitivity-v1"
)

MEANINGFUL_DELAY_GAIN_MINUTES = 1.0

SCENARIOS = [
    {
        "scenario": "baseline_all_clean",
        "description": "All clean observed stops",
        "tieRule": "all",
        "highConfidenceOnly": False,
    },
    {
        "scenario": "first_stop_per_schedule_time",
        "description": (
            "Keep the first stop in each consecutive group "
            "sharing the same scheduled arrival time"
        ),
        "tieRule": "first",
        "highConfidenceOnly": False,
    },
    {
        "scenario": "last_stop_per_schedule_time",
        "description": (
            "Keep the last stop in each consecutive group "
            "sharing the same scheduled arrival time"
        ),
        "tieRule": "last",
        "highConfidenceOnly": False,
    },
    {
        "scenario": "first_stop_per_schedule_time_high_confidence",
        "description": (
            "High-confidence stops only, keeping the first stop "
            "for each repeated scheduled arrival time"
        ),
        "tieRule": "first",
        "highConfidenceOnly": True,
    },
    {
        "scenario": "last_stop_per_schedule_time_high_confidence",
        "description": (
            "High-confidence stops only, keeping the last stop "
            "for each repeated scheduled arrival time"
        ),
        "tieRule": "last",
        "highConfidenceOnly": True,
    },
]


def numeric(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None

    return number if math.isfinite(number) else None


def integer(value):
    value = numeric(value)
    return int(round(value)) if value is not None else None


def rounded(value, digits=3):
    if value is None or not math.isfinite(value):
        return None

    return round(value, digits)


def percent(numerator, denominator):
    if denominator <= 0:
        return None

    return round(numerator * 100.0 / denominator, 2)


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


def read_rows(path):
    if not path.exists():
        raise SystemExit(f"Input file not found: {path}")

    rows = []

    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw_line in enumerate(
            handle,
            start=1,
        ):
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
            scheduled = numeric(
                row.get("scheduledArrivalSeconds")
            )
            stop_sequence = integer(
                row.get("stopSequence")
            )

            if (
                delay is None
                or scheduled is None
                or stop_sequence is None
            ):
                continue

            rows.append(
                {
                    "serviceDate": row.get("serviceDate"),
                    "journeyKey": row.get("journeyKey"),
                    "operatorRef": row.get("operatorRef"),
                    "operatorName": row.get("operatorName"),
                    "lineRef": row.get("lineRef"),
                    "matchedRouteId": row.get("matchedRouteId"),
                    "matchedTripId": row.get("matchedTripId"),
                    "stopId": row.get("stopId"),
                    "stopName": row.get("stopName"),
                    "stopSequence": stop_sequence,
                    "scheduledArrivalSeconds": scheduled,
                    "estimatedArrivalSeconds": numeric(
                        row.get("estimatedArrivalSeconds")
                    ),
                    "delayMinutes": delay,
                    "arrivalConfidence": row.get(
                        "arrivalConfidence"
                    ),
                    "arrivalMethod": row.get(
                        "arrivalMethod"
                    ),
                    "sourceGapSeconds": numeric(
                        row.get("sourceGapSeconds")
                    ),
                }
            )

    return rows


def split_equal_schedule_runs(rows):
    if not rows:
        return []

    runs = []
    current = [rows[0]]

    for row in rows[1:]:
        if (
            row["scheduledArrivalSeconds"]
            == current[-1]["scheduledArrivalSeconds"]
        ):
            current.append(row)
        else:
            runs.append(current)
            current = [row]

    runs.append(current)

    return runs


def apply_scenario(journey_rows, scenario):
    filtered = [
        row
        for row in journey_rows
        if (
            not scenario["highConfidenceOnly"]
            or row["arrivalConfidence"] == "high"
        )
    ]

    if not filtered:
        return []

    tie_rule = scenario["tieRule"]

    if tie_rule == "all":
        return filtered

    runs = split_equal_schedule_runs(filtered)

    if tie_rule == "first":
        return [run[0] for run in runs]

    if tie_rule == "last":
        return [run[-1] for run in runs]

    raise RuntimeError(f"Unknown tie rule: {tie_rule}")


def build_journey_metric(
    scenario_id,
    journey_key,
    rows,
    original_stop_count,
):
    if not rows:
        return {
            "scenario": scenario_id,
            "journeyKey": journey_key,
            "retainedStops": 0,
            "originalStops": original_stop_count,
            "retainedPercent": 0.0,
            "recoveryStatus": "insufficient_observed_stops",
        }

    first = rows[0]
    last = rows[-1]

    delays = [row["delayMinutes"] for row in rows]

    first_delay = first["delayMinutes"]
    last_delay = last["delayMinutes"]
    maximum_delay = max(delays)
    minimum_delay = min(delays)

    delay_gained = maximum_delay - first_delay
    delay_recovered = maximum_delay - last_delay

    recovery_rate_raw = None
    recovery_rate_capped = None
    recovery_status = "insufficient_delay_gain"

    if len(rows) < 2:
        recovery_status = "insufficient_observed_stops"
    elif delay_gained >= MEANINGFUL_DELAY_GAIN_MINUTES:
        recovery_rate_raw = (
            delay_recovered / delay_gained
        )
        recovery_rate_capped = min(
            1.0,
            max(0.0, recovery_rate_raw),
        )

        if delay_recovered <= 0:
            recovery_status = "no_recovery"
        elif delay_recovered >= delay_gained:
            recovery_status = "full_recovery"
        else:
            recovery_status = "partial_recovery"

    return {
        "scenario": scenario_id,
        "serviceDate": first["serviceDate"],
        "journeyKey": journey_key,
        "operatorRef": first["operatorRef"],
        "operatorName": first["operatorName"],
        "lineRef": first["lineRef"],
        "matchedRouteId": first["matchedRouteId"],
        "matchedTripId": first["matchedTripId"],
        "originalStops": original_stop_count,
        "retainedStops": len(rows),
        "retainedPercent": percent(
            len(rows),
            original_stop_count,
        ),
        "firstRetainedStopId": first["stopId"],
        "firstRetainedStopName": first["stopName"],
        "firstRetainedStopSequence":
            first["stopSequence"],
        "lastRetainedStopId": last["stopId"],
        "lastRetainedStopName": last["stopName"],
        "lastRetainedStopSequence":
            last["stopSequence"],
        "firstObservedDelayMinutes": rounded(
            first_delay
        ),
        "lastObservedDelayMinutes": rounded(
            last_delay
        ),
        "minimumDelayMinutes": rounded(
            minimum_delay
        ),
        "maximumDelayMinutes": rounded(
            maximum_delay
        ),
        "netDelayChangeMinutes": rounded(
            last_delay - first_delay
        ),
        "delayGainedMinutes": rounded(
            delay_gained
        ),
        "delayRecoveredMinutes": rounded(
            delay_recovered
        ),
        "recoveryRateRaw": rounded(
            recovery_rate_raw,
            4,
        ),
        "recoveryRateCapped": rounded(
            recovery_rate_capped,
            4,
        ),
        "recoveryStatus": recovery_status,
    }


def scenario_metrics(
    scenario,
    journey_metrics,
    retained_stop_count,
    baseline_stop_count,
):
    usable = [
        row
        for row in journey_metrics
        if row["retainedStops"] >= 2
    ]

    meaningful = [
        row
        for row in usable
        if row["recoveryStatus"]
        in {
            "no_recovery",
            "partial_recovery",
            "full_recovery",
        }
    ]

    statuses = Counter(
        row["recoveryStatus"]
        for row in journey_metrics
    )

    meaningful_statuses = Counter(
        row["recoveryStatus"]
        for row in meaningful
    )

    return {
        "scenario": scenario["scenario"],
        "description": scenario["description"],
        "tieRule": scenario["tieRule"],
        "highConfidenceOnly":
            scenario["highConfidenceOnly"],
        "retainedStops": retained_stop_count,
        "retainedStopCoveragePercent": percent(
            retained_stop_count,
            baseline_stop_count,
        ),
        "journeys": len(journey_metrics),
        "journeysWithAtLeastTwoRetainedStops":
            len(usable),
        "journeysWithAtLeastTwoStopsPercent":
            percent(
                len(usable),
                len(journey_metrics),
            ),
        "meaningfulGainJourneys": len(meaningful),
        "meaningfulGainPercentOfUsableJourneys":
            percent(
                len(meaningful),
                len(usable),
            ),
        "insufficientObservedStopsJourneys":
            statuses["insufficient_observed_stops"],
        "insufficientDelayGainJourneys":
            statuses["insufficient_delay_gain"],
        "noRecoveryJourneys":
            statuses["no_recovery"],
        "partialRecoveryJourneys":
            statuses["partial_recovery"],
        "fullRecoveryJourneys":
            statuses["full_recovery"],
        "noRecoveryPercentOfMeaningful":
            percent(
                meaningful_statuses["no_recovery"],
                len(meaningful),
            ),
        "partialRecoveryPercentOfMeaningful":
            percent(
                meaningful_statuses[
                    "partial_recovery"
                ],
                len(meaningful),
            ),
        "fullRecoveryPercentOfMeaningful":
            percent(
                meaningful_statuses[
                    "full_recovery"
                ],
                len(meaningful),
            ),
        "medianFirstObservedDelayMinutes":
            rounded(
                quantile(
                    [
                        row[
                            "firstObservedDelayMinutes"
                        ]
                        for row in usable
                    ],
                    0.5,
                )
            ),
        "medianLastObservedDelayMinutes":
            rounded(
                quantile(
                    [
                        row[
                            "lastObservedDelayMinutes"
                        ]
                        for row in usable
                    ],
                    0.5,
                )
            ),
        "medianNetDelayChangeMinutes":
            rounded(
                quantile(
                    [
                        row[
                            "netDelayChangeMinutes"
                        ]
                        for row in usable
                    ],
                    0.5,
                )
            ),
        "medianDelayGainedMinutes":
            rounded(
                quantile(
                    [
                        row["delayGainedMinutes"]
                        for row in meaningful
                    ],
                    0.5,
                )
            ),
        "medianDelayRecoveredMinutes":
            rounded(
                quantile(
                    [
                        row[
                            "delayRecoveredMinutes"
                        ]
                        for row in meaningful
                    ],
                    0.5,
                )
            ),
        "medianCappedRecoveryRate":
            rounded(
                quantile(
                    [
                        row[
                            "recoveryRateCapped"
                        ]
                        for row in meaningful
                    ],
                    0.5,
                ),
                4,
            ),
        "p25CappedRecoveryRate":
            rounded(
                quantile(
                    [
                        row[
                            "recoveryRateCapped"
                        ]
                        for row in meaningful
                    ],
                    0.25,
                ),
                4,
            ),
        "p75CappedRecoveryRate":
            rounded(
                quantile(
                    [
                        row[
                            "recoveryRateCapped"
                        ]
                        for row in meaningful
                    ],
                    0.75,
                ),
                4,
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


rows = read_rows(INPUT_FILE)

if not rows:
    raise SystemExit(
        "No analysis-ready stop arrivals were found."
    )

journey_groups = defaultdict(list)

for row in rows:
    journey_groups[row["journeyKey"]].append(row)

for journey_rows in journey_groups.values():
    journey_rows.sort(
        key=lambda row: (
            row["stopSequence"],
            row["estimatedArrivalSeconds"]
            if row["estimatedArrivalSeconds"]
            is not None
            else float("inf"),
        )
    )

baseline_stop_count = len(rows)
all_journey_metrics = []
scenario_summaries = []

for scenario in SCENARIOS:
    scenario_journey_metrics = []
    retained_stop_count = 0

    for journey_key, journey_rows in (
        journey_groups.items()
    ):
        retained = apply_scenario(
            journey_rows,
            scenario,
        )

        retained_stop_count += len(retained)

        scenario_journey_metrics.append(
            build_journey_metric(
                scenario["scenario"],
                journey_key,
                retained,
                len(journey_rows),
            )
        )

    all_journey_metrics.extend(
        scenario_journey_metrics
    )

    scenario_summaries.append(
        scenario_metrics(
            scenario,
            scenario_journey_metrics,
            retained_stop_count,
            baseline_stop_count,
        )
    )

baseline = scenario_summaries[0]

for summary in scenario_summaries:
    summary[
        "meaningfulGainJourneyDifferenceFromBaseline"
    ] = (
        summary["meaningfulGainJourneys"]
        - baseline["meaningfulGainJourneys"]
    )

    summary[
        "medianRecoveryRateDifferenceFromBaseline"
    ] = rounded(
        (
            summary["medianCappedRecoveryRate"]
            - baseline["medianCappedRecoveryRate"]
        )
        if (
            summary["medianCappedRecoveryRate"]
            is not None
            and baseline["medianCappedRecoveryRate"]
            is not None
        )
        else None,
        4,
    )

    summary[
        "partialRecoveryPointDifferenceFromBaseline"
    ] = rounded(
        (
            summary[
                "partialRecoveryPercentOfMeaningful"
            ]
            - baseline[
                "partialRecoveryPercentOfMeaningful"
            ]
        )
        if (
            summary[
                "partialRecoveryPercentOfMeaningful"
            ]
            is not None
            and baseline[
                "partialRecoveryPercentOfMeaningful"
            ]
            is not None
        )
        else None,
        2,
    )

    summary[
        "fullRecoveryPointDifferenceFromBaseline"
    ] = rounded(
        (
            summary[
                "fullRecoveryPercentOfMeaningful"
            ]
            - baseline[
                "fullRecoveryPercentOfMeaningful"
            ]
        )
        if (
            summary[
                "fullRecoveryPercentOfMeaningful"
            ]
            is not None
            and baseline[
                "fullRecoveryPercentOfMeaningful"
            ]
            is not None
        )
        else None,
        2,
    )

OUTPUT_DIR.mkdir(
    parents=True,
    exist_ok=True,
)

write_csv(
    OUTPUT_DIR / "scenario-summary.csv",
    scenario_summaries,
)

write_csv(
    OUTPUT_DIR / "journey-recovery-by-scenario.csv",
    all_journey_metrics,
)

payload = {
    "schemaVersion": 1,
    "analysisVersion":
        "journey_recovery_sensitivity_v1",
    "generatedAt":
        datetime.now(timezone.utc).isoformat(),
    "inputFile": str(INPUT_FILE.relative_to(ROOT)),
    "outputDirectory": str(
        OUTPUT_DIR.relative_to(ROOT)
    ),
    "meaningfulDelayGainMinutes":
        MEANINGFUL_DELAY_GAIN_MINUTES,
    "scenarioDefinitions": [
        {
            "scenario": scenario["scenario"],
            "description":
                scenario["description"],
            "tieRule":
                scenario["tieRule"],
            "highConfidenceOnly":
                scenario["highConfidenceOnly"],
        }
        for scenario in SCENARIOS
    ],
    "scenarios": scenario_summaries,
    "interpretationGuardrails": [
        (
            "Repeated scheduled arrival times arise from "
            "minute-level timetable granularity."
        ),
        (
            "The first-stop and last-stop tie rules provide "
            "alternative bounds rather than asserting that "
            "either representative is ground truth."
        ),
        (
            "A journey is eligible for recovery classification "
            "only when at least two stops remain after filtering."
        ),
        (
            "Recovery rate is calculated only when the retained "
            "journey gains at least one minute of delay."
        ),
        (
            "First and last observed delay still refer to the "
            "first and last retained clean observations, not "
            "necessarily the scheduled origin and destination."
        ),
        (
            "These remain descriptive findings from the frozen "
            "one-day pilot."
        ),
    ],
}

(
    OUTPUT_DIR / "summary.json"
).write_text(
    json.dumps(payload, indent=2) + "\n",
    encoding="utf-8",
)

print("UniBus journey recovery sensitivity v1")
print(f"Input arrivals: {len(rows)}")
print(f"Journeys: {len(journey_groups)}")
print()
print(
    f"{'Scenario':<48}"
    f"{'Stops':>8}"
    f"{'Usable J':>10}"
    f"{'Meaningful':>11}"
    f"{'No rec':>9}"
    f"{'Partial':>9}"
    f"{'Full':>9}"
    f"{'Med rate':>10}"
)

for summary in scenario_summaries:
    print(
        f"{summary['scenario']:<48}"
        f"{summary['retainedStops']:>8}"
        f"{summary['journeysWithAtLeastTwoRetainedStops']:>10}"
        f"{summary['meaningfulGainJourneys']:>11}"
        f"{summary['noRecoveryPercentOfMeaningful']:>8.2f}%"
        f"{summary['partialRecoveryPercentOfMeaningful']:>8.2f}%"
        f"{summary['fullRecoveryPercentOfMeaningful']:>8.2f}%"
        f"{summary['medianCappedRecoveryRate']:>10.4f}"
    )

print()
print(
    f"Files written to: "
    f"{OUTPUT_DIR.relative_to(ROOT)}"
)
print("  scenario-summary.csv")
print("  journey-recovery-by-scenario.csv")
print("  summary.json")
