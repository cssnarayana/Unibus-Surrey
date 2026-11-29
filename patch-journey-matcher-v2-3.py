from pathlib import Path

source = Path("scripts/build-journey-matches-v2-2.mjs")
target = Path("scripts/build-journey-matches-v2-3.mjs")

if not source.exists():
    raise SystemExit(f"Source file not found: {source}")

text = source.read_text(encoding="utf-8")

replacements = [
(
"""      candidate.temporalScore >= 0.12 &&
      candidate.rawIntervalGapSeconds <= 20 * 60 &&
      candidate.medianNearestStopDistanceMetres <= 3500,""",
"""      candidate.temporalScore >= 0.12 &&
      candidate.rawIntervalGapSeconds <= 20 * 60 &&
      candidate.durationCompatible &&
      candidate.medianNearestStopDistanceMetres <= 3500,"""
),
(
"""  const temporalScore = temporalOverlapScore(
    alignedObserved.start,""",
"""  const observedDurationSeconds = Math.max(
    0,
    alignedObserved.end - alignedObserved.start,
  );

  const scheduledDurationSeconds = Math.max(
    60,
    scheduledEnd - scheduledStart,
  );

  const durationRatio =
    observedDurationSeconds / scheduledDurationSeconds;

  const durationCompatible =
    observedDurationSeconds <=
      scheduledDurationSeconds + 45 * 60 &&
    durationRatio <= 3;

  const temporalScore = temporalOverlapScore(
    alignedObserved.start,"""
),
(
"""    maximumNearestStopDistanceMetres,
    rawIntervalGapSeconds,
  };""",
"""    maximumNearestStopDistanceMetres,
    rawIntervalGapSeconds,
    observedDurationSeconds,
    scheduledDurationSeconds,
    durationRatio,
    durationCompatible,
  };"""
),
(
"""  const destinationConflict = candidate
    ? candidate.destinationScore < 0.45
    : true;""",
"""  const destinationConflict = candidate
    ? candidate.destinationScore < 0.45
    : true;

  const durationConflict = candidate
    ? !candidate.durationCompatible
    : true;"""
),
(
"""          rawIntervalGapMinutes: round(
            candidate.rawIntervalGapSeconds / 60,
            1,
          ),""",
"""          rawIntervalGapMinutes: round(
            candidate.rawIntervalGapSeconds / 60,
            1,
          ),
          observedDurationMinutes: round(
            candidate.observedDurationSeconds / 60,
            1,
          ),
          scheduledDurationMinutes: round(
            candidate.scheduledDurationSeconds / 60,
            1,
          ),
          durationRatio: round(
            candidate.durationRatio,
            2,
          ),"""
),
(
"""    validation: {
      temporalConflict,
      destinationConflict,
    },""",
"""    validation: {
      temporalConflict,
      destinationConflict,
      durationConflict,
    },"""
),
(
"""      match.validation.temporalConflict ||
      match.validation.destinationConflict""",
"""      match.validation.temporalConflict ||
      match.validation.destinationConflict ||
      match.validation.durationConflict"""
),
(
"""  `Matched rows with temporal/destination conflict: ${conflicts.length}`,""",
"""  `Matched rows with temporal/destination/duration conflict: ${conflicts.length}`,"""
),
(
"""        match.validation.temporalConflict ||
        match.validation.destinationConflict""",
"""        match.validation.temporalConflict ||
        match.validation.destinationConflict ||
        match.validation.durationConflict"""
),
]

for old, new in replacements:
    if old not in text:
        raise SystemExit(
            "Expected code section was not found. "
            "The source file was left unchanged."
        )
    text = text.replace(old, new, 1)

text = text.replace(
    "data/derived/journey-matches-v2-2",
    "data/derived/journey-matches-v2-3",
)

text = text.replace(
    "UniBus hybrid journey matcher v2.2",
    "UniBus hybrid journey matcher v2.3",
)

target.write_text(text, encoding="utf-8")
print("Created:", target)
