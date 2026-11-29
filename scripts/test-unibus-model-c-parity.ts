import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';

import {
  getModelCPredictor,
  MODEL_C_ARTIFACT_SHA256,
  MODEL_C_FEATURE_COUNT,
  type ModelCFeatures,
} from '../lib/unibus/modelC';

const gunzipAsync = promisify(gunzip);

interface OracleCase {
  features: Record<string, string | number | null>;
  expectedTargetDelaySeconds: number;
}

interface Oracle {
  formatVersion: number;
  modelId: string;
  modelArtifactSha256: string;
  caseCount: number;
  seed: number;
  matrixInputDtype: string;
  tolerance: number;
  cases: OracleCase[];
}

async function main(): Promise<void> {
  const fixturePath = path.join(process.cwd(), 'scripts', 'fixtures', 'model-c-parity-oracle-v1.json.gz');
  const oracle = JSON.parse((await gunzipAsync(await readFile(fixturePath))).toString('utf8')) as Oracle;

  if (oracle.formatVersion !== 1 || oracle.modelId !== 'C') throw new Error('Unexpected Model C parity oracle format.');
  if (oracle.modelArtifactSha256 !== MODEL_C_ARTIFACT_SHA256) throw new Error('Parity oracle references the wrong frozen Model C artefact.');
  if (oracle.matrixInputDtype !== 'float32') throw new Error('Parity oracle does not encode the frozen Stage-14 float32 matrix semantics.');
  if (oracle.caseCount !== oracle.cases.length || oracle.caseCount < 1000) throw new Error('Parity oracle is not substantial enough.');

  const predictor = await getModelCPredictor();
  if (predictor.featureCount !== MODEL_C_FEATURE_COUNT) throw new Error('Model C feature count changed.');

  let maxAbsoluteDifference = 0;
  for (let index = 0; index < oracle.cases.length; index += 1) {
    const testCase = oracle.cases[index];
    const actual = predictor.predict(testCase.features as unknown as ModelCFeatures).targetDelaySeconds;
    const difference = Math.abs(actual - testCase.expectedTargetDelaySeconds);
    if (difference > maxAbsoluteDifference) maxAbsoluteDifference = difference;
    if (!(difference <= oracle.tolerance)) {
      throw new Error(`Model C parity case ${index} diverged by ${difference}; expected ${testCase.expectedTargetDelaySeconds}, got ${actual}.`);
    }
  }

  console.log(JSON.stringify({
    status: 'PASS',
    modelId: predictor.modelId,
    modelArtifactSha256: predictor.artifactSha256,
    featureCount: predictor.featureCount,
    oracleCases: oracle.caseCount,
    oracleSeed: oracle.seed,
    matrixInputDtype: oracle.matrixInputDtype,
    tolerance: oracle.tolerance,
    maxAbsolutePredictionDifference: maxAbsoluteDifference,
  }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
