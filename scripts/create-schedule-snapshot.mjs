#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();

const INDEX_DIRECTORY = path.resolve(
  ROOT,
  process.env.SCHEDULE_INDEX_DIRECTORY ??
    'data/derived/surrey-service-stop-index',
);

const INDEX_FILE = path.join(INDEX_DIRECTORY, 'index.json.gz');
const MANIFEST_FILE = path.join(INDEX_DIRECTORY, 'manifest.json');
const VALIDATION_FILE = path.join(INDEX_DIRECTORY, 'validation-report.json');

const OUTPUT_FILE = path.resolve(
  ROOT,
  process.env.SCHEDULE_SNAPSHOT_OUTPUT ??
    'data/history/metadata/schedule-snapshot.json',
);

const [indexStat, manifest, validation, sha256] = await Promise.all([
  fs.stat(INDEX_FILE),
  readJson(MANIFEST_FILE),
  readJson(VALIDATION_FILE),
  hashFile(INDEX_FILE),
]);

const snapshot = {
  scheduleSnapshotId: `surrey-gtfs-${sha256.slice(0, 16)}`,
  createdAt: new Date().toISOString(),
  sourceType: 'BODS GTFS',
  indexPath: path.relative(ROOT, INDEX_FILE).replaceAll('\\', '/'),
  indexSizeBytes: indexStat.size,
  indexSha256: sha256,
  manifest,
  validation,
};

await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
await fs.writeFile(
  OUTPUT_FILE,
  `${JSON.stringify(snapshot, null, 2)}\n`,
  'utf8',
);

console.log('Schedule snapshot recorded');
console.log(`Snapshot ID: ${snapshot.scheduleSnapshotId}`);
console.log(`SHA-256: ${snapshot.indexSha256}`);
console.log(`Output: ${OUTPUT_FILE}`);

async function readJson(filePath) {
  const content = await fs.readFile(filePath, 'utf8');
  return JSON.parse(content);
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  const file = await fs.open(filePath, 'r');

  try {
    for await (const chunk of file.createReadStream()) {
      hash.update(chunk);
    }
  } finally {
    await file.close();
  }

  return hash.digest('hex');
}
