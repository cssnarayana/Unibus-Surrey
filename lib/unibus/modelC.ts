import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';

const gunzipAsync = promisify(gunzip);

export const MODEL_C_ARTIFACT_SHA256 = '41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44';
export const MODEL_C_RUNTIME_GZIP_SHA256 = '7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7';
export const MODEL_C_FEATURE_COUNT = 34 as const;

export const MODEL_C_FEATURE_NAMES = [
  'operator',
  'pit_route_id',
  'nominal_remaining_minutes',
  'horizon_band',
  'target_stop_sequence',
  'prediction_weekday_index',
  'prediction_is_weekend',
  'prediction_hour_sin',
  'prediction_hour_cos',
  'target_hour_sin',
  'target_hour_cos',
  'current_progress_ratio',
  'pit_current_delay_seconds',
  'observation_age_seconds',
  'pit_match_confidence',
  'current_bearing_sin',
  'current_bearing_cos',
  'current_bearing_missing',
  'history_available',
  'history_count_900s',
  'history_span_seconds',
  'seconds_since_previous_snapshot',
  'previous_delay_seconds',
  'delay_change_previous_seconds',
  'delay_rate_previous_sec_per_min',
  'prior_delay_mean_900s',
  'prior_delay_sd_900s',
  'delay_trend_900s_sec_per_min',
  'progress_change_previous',
  'progress_rate_previous_per_min',
  'progress_trend_900s_per_min',
  'gps_distance_previous_m',
  'gps_speed_previous_mps',
  'bearing_change_previous_degrees',
] as const;

export type ModelCFeatureName = (typeof MODEL_C_FEATURE_NAMES)[number];

export interface ModelCFeatures {
  operator: string;
  pit_route_id: string;
  nominal_remaining_minutes: number;
  horizon_band: '0_5' | '5_10' | '10_15' | '15_20' | '20_PLUS';
  target_stop_sequence: number;
  prediction_weekday_index: number;
  prediction_is_weekend: number;
  prediction_hour_sin: number;
  prediction_hour_cos: number;
  target_hour_sin: number;
  target_hour_cos: number;
  current_progress_ratio: number;
  pit_current_delay_seconds: number;
  observation_age_seconds: number;
  pit_match_confidence: 'high' | 'medium';
  current_bearing_sin: number | null;
  current_bearing_cos: number | null;
  current_bearing_missing: number;
  history_available: number;
  history_count_900s: number;
  history_span_seconds: number | null;
  seconds_since_previous_snapshot: number | null;
  previous_delay_seconds: number | null;
  delay_change_previous_seconds: number | null;
  delay_rate_previous_sec_per_min: number | null;
  prior_delay_mean_900s: number | null;
  prior_delay_sd_900s: number | null;
  delay_trend_900s_sec_per_min: number | null;
  progress_change_previous: number | null;
  progress_rate_previous_per_min: number | null;
  progress_trend_900s_per_min: number | null;
  gps_distance_previous_m: number | null;
  gps_speed_previous_mps: number | null;
  bearing_change_previous_degrees: number | null;
}

export interface ModelCPrediction {
  modelId: 'C';
  artifactSha256: typeof MODEL_C_ARTIFACT_SHA256;
  featureCount: typeof MODEL_C_FEATURE_COUNT;
  targetDelaySeconds: number;
}

interface RuntimeNode {
  value: number;
  feature: number;
  threshold: number;
  missingLeft: boolean;
  left: number;
  right: number;
  leaf: boolean;
  categorical: boolean;
  bitset: number;
}

interface RuntimeTree {
  nodes: RuntimeNode[];
  leftCategoryBitsets: number[][];
}

interface ModelCRuntime {
  formatVersion: number;
  modelId: 'C';
  modelArtifactSha256: string;
  learner: string;
  trainingRows: number;
  trainingJourneys: number;
  featureNames: string[];
  featureTypes: Array<'categorical' | 'numeric'>;
  categoryMaps: Record<string, Record<string, number>>;
  numericMedians: Record<string, number>;
  unknownCategoryCode: number;
  originalCategoricalIndices: number[];
  originalNumericIndices: number[];
  internalKnownCategoryBitsets: number[][];
  internalFeatureToCategoryBitsetIndex: number[];
  baselinePrediction: number;
  trees: RuntimeTree[];
}

export interface ModelCPredictor {
  readonly modelId: 'C';
  readonly artifactSha256: typeof MODEL_C_ARTIFACT_SHA256;
  readonly featureCount: typeof MODEL_C_FEATURE_COUNT;
  readonly trainingRows: number;
  readonly trainingJourneys: number;
  predict(features: ModelCFeatures): ModelCPrediction;
}

let predictorPromise: Promise<ModelCPredictor> | null = null;

export function getModelCPredictor(): Promise<ModelCPredictor> {
  if (!predictorPromise) {
    predictorPromise = loadPredictor().catch((error) => {
      predictorPromise = null;
      throw error;
    });
  }
  return predictorPromise;
}

async function loadPredictor(): Promise<ModelCPredictor> {
  const filePath = path.join(process.cwd(), 'data', 'runtime', 'unibus-model-c-v1.json.gz');
  const compressed = await readFile(filePath);
  const actualSha = createHash('sha256').update(compressed).digest('hex');
  if (actualSha !== MODEL_C_RUNTIME_GZIP_SHA256) {
    throw new Error('Frozen Model C runtime payload failed its SHA-256 guard.');
  }

  const payload = JSON.parse((await gunzipAsync(compressed)).toString('utf8')) as ModelCRuntime;
  validateRuntime(payload);

  return {
    modelId: 'C',
    artifactSha256: MODEL_C_ARTIFACT_SHA256,
    featureCount: MODEL_C_FEATURE_COUNT,
    trainingRows: payload.trainingRows,
    trainingJourneys: payload.trainingJourneys,
    predict(features: ModelCFeatures): ModelCPrediction {
      const transformed = preprocess(payload, features);
      let prediction = payload.baselinePrediction;
      for (const tree of payload.trees) prediction += predictTree(payload, tree, transformed);
      if (!Number.isFinite(prediction)) {
        throw new Error('Frozen Model C produced a non-finite prediction.');
      }
      return {
        modelId: 'C',
        artifactSha256: MODEL_C_ARTIFACT_SHA256,
        featureCount: MODEL_C_FEATURE_COUNT,
        targetDelaySeconds: prediction,
      };
    },
  };
}

function validateRuntime(payload: ModelCRuntime): void {
  if (payload.formatVersion !== 1 || payload.modelId !== 'C') {
    throw new Error('Unexpected Model C runtime format.');
  }
  if (payload.modelArtifactSha256 !== MODEL_C_ARTIFACT_SHA256) {
    throw new Error('Model C runtime does not reference the frozen Stage-14 artifact.');
  }
  if (payload.featureNames.length !== MODEL_C_FEATURE_COUNT
    || payload.featureTypes.length !== MODEL_C_FEATURE_COUNT
    || payload.featureNames.some((name, index) => name !== MODEL_C_FEATURE_NAMES[index])) {
    throw new Error('Model C feature registry does not match the frozen 34-feature order.');
  }
  if (payload.originalCategoricalIndices.join(',') !== '0,1,3,5,6,14,17,18') {
    throw new Error('Model C categorical feature mapping is inconsistent with the frozen estimator.');
  }
  if (payload.originalNumericIndices.length !== 26
    || payload.internalKnownCategoryBitsets.length !== 8
    || payload.internalFeatureToCategoryBitsetIndex.length !== MODEL_C_FEATURE_COUNT) {
    throw new Error('Model C internal preprocessing metadata is incomplete.');
  }
  if (payload.trees.length !== 240) {
    throw new Error('Model C does not contain the frozen 240 boosting iterations.');
  }
  const nodeCount = payload.trees.reduce((total, tree) => total + tree.nodes.length, 0);
  if (nodeCount !== 30_000) {
    throw new Error(`Model C tree node count changed unexpectedly (${nodeCount}).`);
  }
  if (!Number.isFinite(payload.baselinePrediction)) {
    throw new Error('Model C baseline prediction is invalid.');
  }

  for (const feature of MODEL_C_FEATURE_NAMES) {
    const index = payload.featureNames.indexOf(feature);
    if (payload.featureTypes[index] === 'categorical') {
      if (!payload.categoryMaps[feature]) throw new Error(`Missing category map for ${feature}.`);
    } else if (!Number.isFinite(payload.numericMedians[feature])) {
      throw new Error(`Missing numeric median for ${feature}.`);
    }
  }
}

function preprocess(payload: ModelCRuntime, features: ModelCFeatures): number[] {
  const source = features as unknown as Record<string, string | number | null>;
  const original = new Array<number>(MODEL_C_FEATURE_COUNT);

  for (let index = 0; index < MODEL_C_FEATURE_COUNT; index += 1) {
    const name = payload.featureNames[index];
    const value = source[name];
    if (payload.featureTypes[index] === 'categorical') {
      const mapping = payload.categoryMaps[name] ?? {};
      const key = String(value);
      const encoded = Object.prototype.hasOwnProperty.call(mapping, key)
        ? Number(mapping[key])
        : payload.unknownCategoryCode;
      original[index] = encoded;
    } else {
      const numeric = typeof value === 'number' ? value : Number.NaN;
      // Stage-14 constructed the final training/evaluation matrices as
      // np.float32. Reproduce that input precision before sklearn's fitted
      // preprocessor/tree thresholds are applied; plain JS float64 traversal
      // can otherwise cross a threshold on rare edge cases.
      original[index] = Math.fround(
        Number.isFinite(numeric)
          ? numeric
          : payload.numericMedians[name],
      );
    }
  }

  // scikit-learn 1.9 HistGradientBoosting's fitted ColumnTransformer places
  // categorical features first, followed by the numeric features. The external
  // Stage-14 category maps are contiguous 0..K-1; the estimator's internal
  // OrdinalEncoder therefore preserves those codes. Unseen external categories
  // become NaN, exactly matching handle_unknown='use_encoded_value'.
  const transformed: number[] = [];
  for (const index of payload.originalCategoricalIndices) {
    const value = original[index];
    transformed.push(value < 0 ? Number.NaN : value);
  }
  for (const index of payload.originalNumericIndices) transformed.push(original[index]);
  return transformed;
}

function predictTree(payload: ModelCRuntime, tree: RuntimeTree, features: number[]): number {
  let nodeIndex = 0;

  for (;;) {
    const node = tree.nodes[nodeIndex];
    if (!node) throw new Error('Model C tree references an invalid node.');
    if (node.leaf) return node.value;

    const value = features[node.feature];
    if (Number.isNaN(value)) {
      nodeIndex = node.missingLeft ? node.left : node.right;
      continue;
    }

    if (node.categorical) {
      if (value < 0) {
        nodeIndex = node.missingLeft ? node.left : node.right;
        continue;
      }
      if (bitsetContains(tree.leftCategoryBitsets[node.bitset], value)) {
        nodeIndex = node.left;
        continue;
      }
      const featureBitsetIndex = payload.internalFeatureToCategoryBitsetIndex[node.feature];
      const known = payload.internalKnownCategoryBitsets[featureBitsetIndex];
      nodeIndex = bitsetContains(known, value)
        ? node.right
        : node.missingLeft ? node.left : node.right;
      continue;
    }

    nodeIndex = value <= node.threshold ? node.left : node.right;
  }
}

function bitsetContains(bitset: number[] | undefined, value: number): boolean {
  if (!bitset || !Number.isInteger(value) || value < 0 || value > 255) return false;
  const word = value >>> 5;
  const mask = (1 << (value & 31)) >>> 0;
  return (((bitset[word] ?? 0) >>> 0) & mask) !== 0;
}
