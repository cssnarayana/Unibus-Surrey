#!/usr/bin/env python3

from pathlib import Path
import re
import sys

ROOT = Path.cwd()
SCRIPTS = ROOT / "scripts"

def replace_once(text, pattern, replacement, label):
    updated, count = re.subn(
        pattern,
        replacement,
        text,
        count=1,
        flags=re.DOTALL,
    )

    if count != 1:
        raise RuntimeError(
            f"{label}: expected exactly one replacement, found {count}"
        )

    return updated


# 1. Snapshot-aware journey matcher
source = SCRIPTS / "build-journey-matches-v2-3.mjs"
target = SCRIPTS / "build-journey-matches-v2-3-snapshot.mjs"

text = source.read_text(encoding="utf-8")

matcher_pattern = r"""const historyDirectory = path\.resolve\(
  ROOT,
  'data/history/vehicle-observations',
\);

const date = args\.date \?\? await latestObservationDate\(historyDirectory\);

const observationFile = path\.join\(
  historyDirectory,
  `\$\{date\}\.ndjson`,
\);

const gtfsIndexFile = path\.resolve\(
  ROOT,
  'data/derived/surrey-service-stop-index/index\.json\.gz',
\);

const outputDirectory = path\.resolve\(
  ROOT,
  'data/derived/journey-matches-v2-3',
\);

const outputFile = path\.join\(
  outputDirectory,
  `\$\{date\}\.ndjson`,
\);

const summaryFile = path\.join\(
  outputDirectory,
  `\$\{date\}-summary\.json`,
\);"""

matcher_replacement = """const snapshotPath = args.snapshot
  ? path.resolve(ROOT, args.snapshot)
  : null;

let snapshotManifest = null;

if (snapshotPath) {
  snapshotManifest = JSON.parse(
    await fs.readFile(
      path.join(snapshotPath, 'manifest.json'),
      'utf8',
    ),
  );
}

const historyDirectory = path.resolve(
  ROOT,
  'data/history/vehicle-observations',
);

let date = args.date ?? snapshotManifest?.sourceDate;

if (!date) {
  date = await latestObservationDate(historyDirectory);
}

const observationFile = snapshotPath
  ? path.join(snapshotPath, 'vehicle-observations.ndjson')
  : path.join(historyDirectory, `${date}.ndjson`);

const gtfsIndexFile = snapshotPath
  ? path.join(snapshotPath, 'gtfs-index.json.gz')
  : path.resolve(
      ROOT,
      'data/derived/surrey-service-stop-index/index.json.gz',
    );

const outputDirectory = snapshotPath
  ? snapshotPath
  : path.resolve(
      ROOT,
      'data/derived/journey-matches-v2-3',
    );

const outputFile = snapshotPath
  ? path.join(snapshotPath, 'journey-matches-v2-3.ndjson')
  : path.join(outputDirectory, `${date}.ndjson`);

const summaryFile = snapshotPath
  ? path.join(snapshotPath, 'journey-matches-v2-3-summary.json')
  : path.join(outputDirectory, `${date}-summary.json`);"""

text = replace_once(
    text,
    matcher_pattern,
    matcher_replacement,
    "journey matcher",
)

target.write_text(text, encoding="utf-8")


# 2. Snapshot-aware stop reconstruction
source = SCRIPTS / "reconstruct-stop-arrivals-v2.mjs"
target = SCRIPTS / "reconstruct-stop-arrivals-v2-snapshot.mjs"

text = source.read_text(encoding="utf-8")

reconstruct_pattern = r"""const snapshotRoot = path\.join\(ROOT, 'data/analysis-snapshots'\);
const snapshotName = fs
  \.readdirSync\(snapshotRoot\)
  \.filter\(\(name\) => name\.startsWith\('pilot-'\)\)
  \.sort\(\)
  \.at\(-1\);

if \(!snapshotName\) \{
  throw new Error\('No frozen pilot snapshot was found\.'\);
\}

const snapshot = path\.join\(snapshotRoot, snapshotName\);"""

reconstruct_replacement = """const snapshotRoot = path.join(ROOT, 'data/analysis-snapshots');

const snapshotArgumentIndex = process.argv.indexOf('--snapshot');
const snapshotArgument =
  snapshotArgumentIndex >= 0
    ? process.argv[snapshotArgumentIndex + 1]
    : null;

const snapshotName = snapshotArgument
  ? null
  : fs
      .readdirSync(snapshotRoot)
      .filter((name) => name.startsWith('pilot-'))
      .sort()
      .at(-1);

if (!snapshotArgument && !snapshotName) {
  throw new Error('No frozen pilot snapshot was found.');
}

const snapshot = snapshotArgument
  ? path.resolve(ROOT, snapshotArgument)
  : path.join(snapshotRoot, snapshotName);"""

text = replace_once(
    text,
    reconstruct_pattern,
    reconstruct_replacement,
    "stop reconstruction",
)

target.write_text(text, encoding="utf-8")


# 3. Snapshot-aware quality filter
source = SCRIPTS / "filter-stop-arrivals-quality-v1.mjs"
target = SCRIPTS / "filter-stop-arrivals-quality-v1-snapshot.mjs"

text = source.read_text(encoding="utf-8")

quality_pattern = r"""const SNAPSHOT_ROOT = path\.join\(ROOT, 'data/analysis-snapshots'\);

const snapshotName = fs
  \.readdirSync\(SNAPSHOT_ROOT\)
  \.filter\(\(name\) => name\.startsWith\('pilot-'\)\)
  \.sort\(\)
  \.at\(-1\);

if \(!snapshotName\) \{
  throw new Error\('No frozen pilot snapshot was found\.'\);
\}

const snapshot = path\.join\(SNAPSHOT_ROOT, snapshotName\);"""

quality_replacement = """const SNAPSHOT_ROOT = path.join(ROOT, 'data/analysis-snapshots');

const snapshotArgumentIndex = process.argv.indexOf('--snapshot');
const snapshotArgument =
  snapshotArgumentIndex >= 0
    ? process.argv[snapshotArgumentIndex + 1]
    : null;

const snapshotName = snapshotArgument
  ? null
  : fs
      .readdirSync(SNAPSHOT_ROOT)
      .filter((name) => name.startsWith('pilot-'))
      .sort()
      .at(-1);

if (!snapshotArgument && !snapshotName) {
  throw new Error('No frozen pilot snapshot was found.');
}

const snapshot = snapshotArgument
  ? path.resolve(ROOT, snapshotArgument)
  : path.join(SNAPSHOT_ROOT, snapshotName);"""

text = replace_once(
    text,
    quality_pattern,
    quality_replacement,
    "quality filter",
)

target.write_text(text, encoding="utf-8")

for file in (
    SCRIPTS / "build-journey-matches-v2-3-snapshot.mjs",
    SCRIPTS / "reconstruct-stop-arrivals-v2-snapshot.mjs",
    SCRIPTS / "filter-stop-arrivals-quality-v1-snapshot.mjs",
):
    file.chmod(0o750)
    print(f"Created: {file.relative_to(ROOT)}")

print("Snapshot-aware replay scripts created successfully.")
