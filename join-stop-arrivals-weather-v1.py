#!/usr/bin/env python3

import argparse
import bisect
import csv
import gzip
import json
import math
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path.cwd()
LOCAL_TIMEZONE = ZoneInfo("Europe/London")

DEFAULT_MAX_WEATHER_LAG_MINUTES = 30.0
DEFAULT_MAX_WEATHER_DISTANCE_KM = 25.0


def parse_args():
    parser = argparse.ArgumentParser(
        description=(
            "Join clean reconstructed stop arrivals to the nearest "
            "weather location and latest weather observation available "
            "at or before each arrival."
        )
    )
    parser.add_argument(
        "--snapshot",
        help=(
            "Snapshot directory, relative to the project root or absolute. "
            "When omitted, the latest weather-join-engineering snapshot is used."
        ),
    )
    parser.add_argument(
        "--max-weather-lag-minutes",
        type=float,
        default=DEFAULT_MAX_WEATHER_LAG_MINUTES,
    )
    parser.add_argument(
        "--max-weather-distance-km",
        type=float,
        default=DEFAULT_MAX_WEATHER_DISTANCE_KM,
    )
    return parser.parse_args()


def resolve_snapshot(argument):
    if argument:
        candidate = Path(argument)
        return (
            candidate
            if candidate.is_absolute()
            else (ROOT / candidate)
        ).resolve()

    snapshot_root = ROOT / "data/analysis-snapshots"
    candidates = sorted(
        path
        for path in snapshot_root.glob(
            "weather-join-engineering-*"
        )
        if path.is_dir()
    )

    if not candidates:
        raise SystemExit(
            "No weather-join-engineering snapshot was found."
        )

    return candidates[-1].resolve()


def numeric(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None

    return number if math.isfinite(number) else None


def parse_iso(value):
    if not value:
        return None

    text = str(value).strip()

    if text.endswith("Z"):
        text = text[:-1] + "+00:00"

    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)

    return parsed.astimezone(timezone.utc)


def iso(value):
    if value is None:
        return None

    return (
        value.astimezone(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def arrival_utc(service_date, seconds):
    seconds_value = numeric(seconds)

    if not service_date or seconds_value is None:
        return None

    try:
        local_midnight = datetime.strptime(
            str(service_date),
            "%Y-%m-%d",
        )
    except ValueError:
        return None

    local_naive = local_midnight + timedelta(
        seconds=seconds_value
    )

    local_aware = local_naive.replace(
        tzinfo=LOCAL_TIMEZONE
    )

    return local_aware.astimezone(timezone.utc)


def haversine_km(lat1, lon1, lat2, lon2):
    radius_km = 6371.0088

    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    value = (
        math.sin(delta_phi / 2) ** 2
        + math.cos(phi1)
        * math.cos(phi2)
        * math.sin(delta_lambda / 2) ** 2
    )

    return (
        2
        * radius_km
        * math.atan2(
            math.sqrt(value),
            math.sqrt(1 - value),
        )
    )


def quantile(values, probability):
    ordered = sorted(
        value
        for value in values
        if value is not None and math.isfinite(value)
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


def read_ndjson(path):
    if not path.exists():
        raise SystemExit(f"Required file not found: {path}")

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
                rows.append(json.loads(line))
            except json.JSONDecodeError as error:
                raise RuntimeError(
                    f"Invalid JSON at {path}:{line_number}: "
                    f"{error}"
                ) from error

    return rows


def write_ndjson(path, rows):
    with path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(
                json.dumps(
                    row,
                    separators=(",", ":"),
                    ensure_ascii=False,
                )
                + "\n"
            )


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
            extrasaction="ignore",
        )
        writer.writeheader()
        writer.writerows(rows)


args = parse_args()
snapshot = resolve_snapshot(args.snapshot)

if args.max_weather_lag_minutes <= 0:
    raise SystemExit(
        "--max-weather-lag-minutes must be greater than zero."
    )

if args.max_weather_distance_km <= 0:
    raise SystemExit(
        "--max-weather-distance-km must be greater than zero."
    )

arrival_file = (
    snapshot
    / "stop-arrivals-v2-clean"
    / "analysis-ready-stop-arrivals.ndjson"
)

weather_file = snapshot / "weather-observations.ndjson"
gtfs_file = snapshot / "gtfs-index.json.gz"

output_dir = snapshot / "stop-arrivals-weather-v1"
output_dir.mkdir(parents=True, exist_ok=True)

arrivals = read_ndjson(arrival_file)
weather_rows = read_ndjson(weather_file)

with gzip.open(gtfs_file, "rt", encoding="utf-8") as handle:
    gtfs = json.load(handle)

stops = gtfs.get("stops", {})

if not isinstance(stops, dict):
    raise SystemExit(
        "Expected gtfs.stops to be an object keyed by stop ID."
    )

weather_by_location = defaultdict(list)
weather_location_coordinates = {}

for row in weather_rows:
    location_id = str(row.get("locationId") or "").strip()
    latitude = numeric(row.get("latitude"))
    longitude = numeric(row.get("longitude"))
    source_observed_at = parse_iso(
        row.get("sourceObservedAt")
    )
    retrieved_at = parse_iso(row.get("retrievedAt"))

    if (
        not location_id
        or latitude is None
        or longitude is None
        or source_observed_at is None
        or retrieved_at is None
    ):
        continue

    prepared = {
        **row,
        "_sourceObservedAt": source_observed_at,
        "_retrievedAt": retrieved_at,
        "_sourceEpoch": source_observed_at.timestamp(),
    }

    weather_by_location[location_id].append(prepared)

    weather_location_coordinates[location_id] = {
        "latitude": latitude,
        "longitude": longitude,
        "locationName": row.get("locationName"),
    }

if not weather_by_location:
    raise SystemExit(
        "No usable weather observations were found."
    )

for location_id, rows in weather_by_location.items():
    rows.sort(
        key=lambda row: (
            row["_sourceObservedAt"],
            row["_retrievedAt"],
        )
    )

weather_source_epochs = {
    location_id: [
        row["_sourceEpoch"] for row in rows
    ]
    for location_id, rows in weather_by_location.items()
}

joined_rows = []
eligible_rows = []
unmatched_rows = []

reason_counts = Counter()
assigned_counts = Counter()
eligible_assigned_counts = Counter()

distance_values = []
source_lag_values = []
retrieval_lag_values = []
arrival_times = []

for arrival in arrivals:
    stop_id = str(arrival.get("stopId") or "")
    stop = stops.get(stop_id)

    stop_latitude = (
        numeric(stop.get("latitude"))
        if isinstance(stop, dict)
        else None
    )

    stop_longitude = (
        numeric(stop.get("longitude"))
        if isinstance(stop, dict)
        else None
    )

    arrival_time = arrival_utc(
        arrival.get("serviceDate"),
        arrival.get("estimatedArrivalSeconds"),
    )

    base = {
        **arrival,
        "estimatedArrivalUtc": iso(arrival_time),
        "stopLatitude": stop_latitude,
        "stopLongitude": stop_longitude,
        "weatherJoinVersion": 1,
        "weatherJoinEligible": False,
        "weatherJoinReason": None,
    }

    if stop_latitude is None or stop_longitude is None:
        base["weatherJoinReason"] = (
            "missing_stop_coordinates"
        )
        reason_counts[base["weatherJoinReason"]] += 1
        joined_rows.append(base)
        unmatched_rows.append(base)
        continue

    if arrival_time is None:
        base["weatherJoinReason"] = (
            "invalid_arrival_timestamp"
        )
        reason_counts[base["weatherJoinReason"]] += 1
        joined_rows.append(base)
        unmatched_rows.append(base)
        continue

    arrival_times.append(arrival_time)

    nearest_location_id = None
    nearest_distance_km = None

    for location_id, coordinates in (
        weather_location_coordinates.items()
    ):
        distance_km = haversine_km(
            stop_latitude,
            stop_longitude,
            coordinates["latitude"],
            coordinates["longitude"],
        )

        if (
            nearest_distance_km is None
            or distance_km < nearest_distance_km
        ):
            nearest_location_id = location_id
            nearest_distance_km = distance_km

    base["weatherLocationId"] = nearest_location_id
    base["weatherLocationName"] = (
        weather_location_coordinates[
            nearest_location_id
        ]["locationName"]
    )
    base["weatherLocationLatitude"] = (
        weather_location_coordinates[
            nearest_location_id
        ]["latitude"]
    )
    base["weatherLocationLongitude"] = (
        weather_location_coordinates[
            nearest_location_id
        ]["longitude"]
    )
    base["weatherDistanceKm"] = rounded(
        nearest_distance_km,
        3,
    )

    assigned_counts[nearest_location_id] += 1
    distance_values.append(nearest_distance_km)

    location_weather = weather_by_location[
        nearest_location_id
    ]

    epochs = weather_source_epochs[
        nearest_location_id
    ]

    candidate_index = bisect.bisect_right(
        epochs,
        arrival_time.timestamp(),
    ) - 1

    selected_weather = None

    while candidate_index >= 0:
        candidate = location_weather[candidate_index]

        # Prevent look-ahead bias: the observation must both
        # describe the past and have been retrieved by arrival time.
        if candidate["_retrievedAt"] <= arrival_time:
            selected_weather = candidate
            break

        candidate_index -= 1

    if selected_weather is None:
        base["weatherJoinReason"] = (
            "no_weather_available_at_arrival"
        )
        reason_counts[base["weatherJoinReason"]] += 1
        joined_rows.append(base)
        unmatched_rows.append(base)
        continue

    source_lag_minutes = (
        arrival_time
        - selected_weather["_sourceObservedAt"]
    ).total_seconds() / 60

    retrieval_lag_minutes = (
        arrival_time
        - selected_weather["_retrievedAt"]
    ).total_seconds() / 60

    source_lag_values.append(source_lag_minutes)
    retrieval_lag_values.append(retrieval_lag_minutes)

    base.update(
        {
            "weatherObservationId":
                selected_weather.get(
                    "observationId"
                ),
            "weatherProvider":
                selected_weather.get("provider"),
            "weatherSourceObservedAt":
                selected_weather.get(
                    "sourceObservedAt"
                ),
            "weatherRetrievedAt":
                selected_weather.get(
                    "retrievedAt"
                ),
            "weatherSourceLagMinutes":
                rounded(source_lag_minutes, 3),
            "weatherRetrievalLagMinutes":
                rounded(retrieval_lag_minutes, 3),
            "temperatureC":
                selected_weather.get(
                    "temperatureC"
                ),
            "feelsLikeC":
                selected_weather.get(
                    "feelsLikeC"
                ),
            "minimumTemperatureC":
                selected_weather.get(
                    "minimumTemperatureC"
                ),
            "maximumTemperatureC":
                selected_weather.get(
                    "maximumTemperatureC"
                ),
            "pressureHpa":
                selected_weather.get(
                    "pressureHpa"
                ),
            "humidityPercent":
                selected_weather.get(
                    "humidityPercent"
                ),
            "visibilityMetres":
                selected_weather.get(
                    "visibilityMetres"
                ),
            "windSpeedMetresPerSecond":
                selected_weather.get(
                    "windSpeedMetresPerSecond"
                ),
            "windDirectionDegrees":
                selected_weather.get(
                    "windDirectionDegrees"
                ),
            "windGustMetresPerSecond":
                selected_weather.get(
                    "windGustMetresPerSecond"
                ),
            "cloudCoverPercent":
                selected_weather.get(
                    "cloudCoverPercent"
                ),
            "rain1hMm":
                selected_weather.get("rain1hMm"),
            "rain3hMm":
                selected_weather.get("rain3hMm"),
            "snow1hMm":
                selected_weather.get("snow1hMm"),
            "snow3hMm":
                selected_weather.get("snow3hMm"),
            "weatherConditionId":
                selected_weather.get(
                    "weatherConditionId"
                ),
            "weatherCondition":
                selected_weather.get(
                    "weatherCondition"
                ),
            "weatherDescription":
                selected_weather.get(
                    "weatherDescription"
                ),
        }
    )

    reasons = []

    if (
        source_lag_minutes
        > args.max_weather_lag_minutes
    ):
        reasons.append("weather_too_old")

    if (
        nearest_distance_km
        > args.max_weather_distance_km
    ):
        reasons.append("weather_location_too_far")

    if reasons:
        base["weatherJoinReason"] = "|".join(reasons)

        for reason in reasons:
            reason_counts[reason] += 1

        joined_rows.append(base)
        unmatched_rows.append(base)
        continue

    base["weatherJoinEligible"] = True
    base["weatherJoinReason"] = "eligible"

    reason_counts["eligible"] += 1
    eligible_assigned_counts[nearest_location_id] += 1

    joined_rows.append(base)
    eligible_rows.append(base)

all_output = (
    output_dir
    / "all-stop-arrivals-with-weather.ndjson"
)

eligible_output = (
    output_dir
    / "analysis-ready-stop-arrivals-weather.ndjson"
)

eligible_csv = (
    output_dir
    / "analysis-ready-stop-arrivals-weather.csv"
)

unmatched_csv = (
    output_dir
    / "weather-join-exclusions.csv"
)

write_ndjson(all_output, joined_rows)
write_ndjson(eligible_output, eligible_rows)
write_csv(eligible_csv, eligible_rows)
write_csv(unmatched_csv, unmatched_rows)

summary = {
    "schemaVersion": 1,
    "joinVersion": "stop_arrivals_weather_v1",
    "generatedAt": iso(datetime.now(timezone.utc)),
    "snapshot": str(snapshot.relative_to(ROOT)),
    "inputFiles": {
        "arrivals": str(arrival_file.relative_to(ROOT)),
        "weather": str(weather_file.relative_to(ROOT)),
        "gtfs": str(gtfs_file.relative_to(ROOT)),
    },
    "outputDirectory": str(
        output_dir.relative_to(ROOT)
    ),
    "timeConversion": {
        "sourceFields": [
            "serviceDate",
            "estimatedArrivalSeconds",
        ],
        "sourceTimezone": "Europe/London",
        "outputTimezone": "UTC",
    },
    "weatherSelectionRule": (
        "Nearest fixed weather location; then latest "
        "sourceObservedAt at or before arrival, requiring "
        "retrievedAt at or before arrival."
    ),
    "eligibilityThresholds": {
        "maximumWeatherSourceLagMinutes":
            args.max_weather_lag_minutes,
        "maximumWeatherDistanceKm":
            args.max_weather_distance_km,
    },
    "counts": {
        "inputArrivals": len(arrivals),
        "joinedWithPastWeather": sum(
            1
            for row in joined_rows
            if row.get("weatherObservationId")
        ),
        "analysisEligibleWeatherRows":
            len(eligible_rows),
        "excludedWeatherRows":
            len(unmatched_rows),
        "weatherJoinReasons":
            dict(reason_counts),
        "assignedByNearestLocation":
            dict(assigned_counts),
        "eligibleByNearestLocation":
            dict(eligible_assigned_counts),
    },
    "coverage": {
        "analysisEligiblePercent": percent(
            len(eligible_rows),
            len(arrivals),
        ),
        "arrivalUtcStart": iso(
            min(arrival_times)
            if arrival_times
            else None
        ),
        "arrivalUtcEnd": iso(
            max(arrival_times)
            if arrival_times
            else None
        ),
    },
    "distanceKm": {
        "p50": rounded(
            quantile(distance_values, 0.50),
            3,
        ),
        "p90": rounded(
            quantile(distance_values, 0.90),
            3,
        ),
        "p95": rounded(
            quantile(distance_values, 0.95),
            3,
        ),
        "maximum": rounded(
            max(distance_values)
            if distance_values
            else None,
            3,
        ),
    },
    "weatherSourceLagMinutes": {
        "p50": rounded(
            quantile(source_lag_values, 0.50),
            3,
        ),
        "p90": rounded(
            quantile(source_lag_values, 0.90),
            3,
        ),
        "p95": rounded(
            quantile(source_lag_values, 0.95),
            3,
        ),
        "maximum": rounded(
            max(source_lag_values)
            if source_lag_values
            else None,
            3,
        ),
    },
    "weatherRetrievalLagMinutes": {
        "p50": rounded(
            quantile(retrieval_lag_values, 0.50),
            3,
        ),
        "p90": rounded(
            quantile(retrieval_lag_values, 0.90),
            3,
        ),
        "p95": rounded(
            quantile(retrieval_lag_values, 0.95),
            3,
        ),
        "maximum": rounded(
            max(retrieval_lag_values)
            if retrieval_lag_values
            else None,
            3,
        ),
    },
    "interpretationGuardrails": [
        (
            "This snapshot validates engineering logic only "
            "and must not be used for final weather-effect conclusions."
        ),
        (
            "Weather is assigned from the nearest of six fixed "
            "locations, not measured at the exact bus stop."
        ),
        (
            "Rows outside the configured spatial or temporal "
            "tolerance remain in the all-rows file but are excluded "
            "from the analysis-ready weather file."
        ),
        (
            "No future weather source observation or future-retrieved "
            "observation is used."
        ),
        (
            "Null precipitation fields are preserved and are not "
            "silently converted to zero."
        ),
    ],
}

(
    output_dir / "summary.json"
).write_text(
    json.dumps(summary, indent=2) + "\n",
    encoding="utf-8",
)

print("UniBus stop-arrival weather join v1")
print(f"Snapshot: {snapshot.relative_to(ROOT)}")
print(f"Input clean arrivals: {len(arrivals)}")
print(
    "Joined to past weather: "
    f"{summary['counts']['joinedWithPastWeather']}"
)
print(
    "Weather-analysis eligible: "
    f"{len(eligible_rows)} "
    f"({summary['coverage']['analysisEligiblePercent']}%)"
)
print(
    f"Excluded: {len(unmatched_rows)}"
)
print()
print("Exclusion/eligibility reasons:")
for reason, count in sorted(
    reason_counts.items(),
    key=lambda item: (-item[1], item[0]),
):
    print(f"  {reason}: {count}")

print()
print("Nearest weather location assignments:")
for location_id, count in sorted(
    assigned_counts.items(),
    key=lambda item: (-item[1], item[0]),
):
    eligible_count = eligible_assigned_counts[
        location_id
    ]
    print(
        f"  {location_id}: assigned={count} "
        f"eligible={eligible_count}"
    )

print()
print("Distance to assigned weather location:")
print(
    f"  p50={summary['distanceKm']['p50']} km"
)
print(
    f"  p90={summary['distanceKm']['p90']} km"
)
print(
    f"  p95={summary['distanceKm']['p95']} km"
)
print(
    f"  max={summary['distanceKm']['maximum']} km"
)

print()
print("Weather source lag:")
print(
    "  p50="
    f"{summary['weatherSourceLagMinutes']['p50']} min"
)
print(
    "  p90="
    f"{summary['weatherSourceLagMinutes']['p90']} min"
)
print(
    "  p95="
    f"{summary['weatherSourceLagMinutes']['p95']} min"
)
print(
    "  max="
    f"{summary['weatherSourceLagMinutes']['maximum']} min"
)

print()
print(
    f"Files written to: "
    f"{output_dir.relative_to(ROOT)}"
)
print("  all-stop-arrivals-with-weather.ndjson")
print("  analysis-ready-stop-arrivals-weather.ndjson")
print("  analysis-ready-stop-arrivals-weather.csv")
print("  weather-join-exclusions.csv")
print("  summary.json")
