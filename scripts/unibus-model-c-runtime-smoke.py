#!/usr/bin/env python3
"""Deterministic integrity and inference smoke for the frozen UniBus Model C runtime."""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import struct
from pathlib import Path

ROOT = Path.cwd()
RUNTIME = ROOT / 'data' / 'runtime' / 'unibus-model-c-v1.json.gz'
EXPECTED_RUNTIME_SHA = '7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7'
EXPECTED_MODEL_SHA = '41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44'
EXPECTED_FEATURES = 34
EXPECTED_TREES = 240
EXPECTED_NODES = 30000
GOLDEN_ROWS = json.loads('[{"operator":"SFGC","pit_route_id":"2598310","nominal_remaining_minutes":25.39839049738451,"horizon_band":"20_PLUS","target_stop_sequence":35.998282667652106,"prediction_weekday_index":6,"prediction_is_weekend":1,"prediction_hour_sin":0.5671589048719277,"prediction_hour_cos":1.8789064611050783,"target_hour_sin":1.769025719210413,"target_hour_cos":-1.639088374607684,"current_progress_ratio":null,"pit_current_delay_seconds":142.45474688187392,"observation_age_seconds":0,"pit_match_confidence":"high","current_bearing_sin":0.616804572094404,"current_bearing_cos":-1.5661272302582043,"current_bearing_missing":0,"history_available":99999,"history_count_900s":15.841521907548447,"history_span_seconds":201.1816053830156,"seconds_since_previous_snapshot":424.74621681747107,"previous_delay_seconds":158.5972310031476,"delay_change_previous_seconds":null,"delay_rate_previous_sec_per_min":10.469645800954371,"prior_delay_mean_900s":91.43667468311702,"prior_delay_sd_900s":-56.34509970747638,"delay_trend_900s_sec_per_min":-1.2846148373151332,"progress_change_previous":-0.38742486212902705,"progress_rate_previous_per_min":null,"progress_trend_900s_per_min":-0.8002141411604633,"gps_distance_previous_m":1295.5624026198116,"gps_speed_previous_mps":10.607795029437462,"bearing_change_previous_degrees":0},{"operator":"__UNSEEN__","pit_route_id":"2302","nominal_remaining_minutes":17.506106537213746,"horizon_band":"5_10","target_stop_sequence":0,"prediction_weekday_index":3,"prediction_is_weekend":1,"prediction_hour_sin":0.8902405438982153,"prediction_hour_cos":0.14726375340988573,"target_hour_sin":1.2992899926488057,"target_hour_cos":-1.448295582496382,"current_progress_ratio":0.22270926084904152,"pit_current_delay_seconds":-42.66539386415387,"observation_age_seconds":53.2590868134429,"pit_match_confidence":"medium","current_bearing_sin":-1.9703004648537297,"current_bearing_cos":-1.3512780152918151,"current_bearing_missing":0,"history_available":0,"history_count_900s":8.64930311872699,"history_span_seconds":1365.9051416305479,"seconds_since_previous_snapshot":92.8681834778941,"previous_delay_seconds":-53.47134461442357,"delay_change_previous_seconds":-6.9952286760713385,"delay_rate_previous_sec_per_min":4.654868425848812,"prior_delay_mean_900s":null,"prior_delay_sd_900s":-92.20289316067294,"delay_trend_900s_sec_per_min":1.814135287945387,"progress_change_previous":1.0721154262972545,"progress_rate_previous_per_min":-1.7723569036502371,"progress_trend_900s_per_min":0.6974560738216868,"gps_distance_previous_m":1972.5540074498263,"gps_speed_previous_mps":0,"bearing_change_previous_degrees":119.58260828585297},{"operator":"FALC","pit_route_id":"__UNSEEN__","nominal_remaining_minutes":24.002471416009065,"horizon_band":"5_10","target_stop_sequence":0,"prediction_weekday_index":6,"prediction_is_weekend":1,"prediction_hour_sin":1.4308006740120707,"prediction_hour_cos":-0.6537240456037008,"target_hour_sin":-2.453063850986,"target_hour_cos":-0.758350340720054,"current_progress_ratio":0.33650869917684956,"pit_current_delay_seconds":-25.72093809714694,"observation_age_seconds":56.23895014007829,"pit_match_confidence":"medium","current_bearing_sin":-0.18763183932809513,"current_bearing_cos":null,"current_bearing_missing":0,"history_available":1,"history_count_900s":2.9477945781766723,"history_span_seconds":1506.261272199914,"seconds_since_previous_snapshot":0,"previous_delay_seconds":-15.624915878438912,"delay_change_previous_seconds":-5.6870705421602015,"delay_rate_previous_sec_per_min":4.471464499309538,"prior_delay_mean_900s":-8.252264499136132,"prior_delay_sd_900s":10.163958623219123,"delay_trend_900s_sec_per_min":-3.427119960953047,"progress_change_previous":-1.4356701116294015,"progress_rate_previous_per_min":null,"progress_trend_900s_per_min":-0.8482549585829944,"gps_distance_previous_m":1514.0080055385683,"gps_speed_previous_mps":0,"bearing_change_previous_degrees":0},{"operator":"METR","pit_route_id":"79932","nominal_remaining_minutes":34.62079854262874,"horizon_band":"10_15","target_stop_sequence":0,"prediction_weekday_index":2,"prediction_is_weekend":0,"prediction_hour_sin":-0.3193704623685778,"prediction_hour_cos":1.816064649616739,"target_hour_sin":-2.6564630149224353,"target_hour_cos":null,"current_progress_ratio":1,"pit_current_delay_seconds":-48.64880721744751,"observation_age_seconds":2.7797139324852704,"pit_match_confidence":"high","current_bearing_sin":-0.7077964660555995,"current_bearing_cos":2.1865125824796072,"current_bearing_missing":0,"history_available":0,"history_count_900s":0,"history_span_seconds":0,"seconds_since_previous_snapshot":147.61361735617805,"previous_delay_seconds":148.28427935088823,"delay_change_previous_seconds":-6.094267903884617,"delay_rate_previous_sec_per_min":4.283099308013193,"prior_delay_mean_900s":59.281364317337044,"prior_delay_sd_900s":86.21415697676736,"delay_trend_900s_sec_per_min":-0.4615382481777748,"progress_change_previous":-1.9927624155077783,"progress_rate_previous_per_min":2.1885506124261696,"progress_trend_900s_per_min":1.7986739859136556,"gps_distance_previous_m":1143.3582851478036,"gps_speed_previous_mps":1.2850988884972727,"bearing_change_previous_degrees":0},{"operator":"FALC","pit_route_id":"13408","nominal_remaining_minutes":25.922120864596245,"horizon_band":"0_5","target_stop_sequence":59.05793891656273,"prediction_weekday_index":6,"prediction_is_weekend":1,"prediction_hour_sin":0.6339975300314151,"prediction_hour_cos":1.592823478840839,"target_hour_sin":-0.2637111259298446,"target_hour_cos":-1.231893764934488,"current_progress_ratio":0.7405357700317943,"pit_current_delay_seconds":-31.757641821490736,"observation_age_seconds":47.21314012481313,"pit_match_confidence":"medium","current_bearing_sin":1.025689714630189,"current_bearing_cos":-2.001915860560601,"current_bearing_missing":1,"history_available":0,"history_count_900s":16.57400341061175,"history_span_seconds":533.3892237015145,"seconds_since_previous_snapshot":18.678383026046376,"previous_delay_seconds":120.93412973934642,"delay_change_previous_seconds":8.643933244256557,"delay_rate_previous_sec_per_min":7.840985011170673,"prior_delay_mean_900s":41.65858780169018,"prior_delay_sd_900s":142.84231115805616,"delay_trend_900s_sec_per_min":-1.6922935465273268,"progress_change_previous":-2.4454517629674895,"progress_rate_previous_per_min":-2.4504454620565843,"progress_trend_900s_per_min":-1.8683315444419288,"gps_distance_previous_m":0,"gps_speed_previous_mps":11.974157144434642,"bearing_change_previous_degrees":85.58399963691156}]')
GOLDEN_EXPECTED = json.loads('[19.1105898482151,-36.55423877842613,-4.975762711412314,-199.34655718749656,-51.18312358015817]')


def bitset_contains(bitset, value):
    if not isinstance(value, int) or value < 0 or value > 255:
        return False
    word = value >> 5
    return bool((int(bitset[word]) if word < len(bitset) else 0) & (1 << (value & 31)))


def preprocess(payload, row):
    original = []
    for name, kind in zip(payload['featureNames'], payload['featureTypes']):
        value = row.get(name)
        if kind == 'categorical':
            mapping = payload['categoryMaps'].get(name, {})
            encoded = mapping.get(str(value), payload['unknownCategoryCode'])
            original.append(float(encoded))
        else:
            numeric = float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else math.nan
            selected = numeric if math.isfinite(numeric) else float(payload['numericMedians'][name])
            # Stage-14 built the model matrices as np.float32. Keep this smoke
            # aligned with the actual frozen inference precision without adding
            # a NumPy dependency to the production regression suite.
            original.append(struct.unpack('<f', struct.pack('<f', selected))[0])

    transformed = []
    for idx in payload['originalCategoricalIndices']:
        value = original[idx]
        transformed.append(math.nan if value < 0 else value)
    for idx in payload['originalNumericIndices']:
        transformed.append(original[idx])
    return transformed


def predict_tree(payload, tree, features):
    node_index = 0
    while True:
        node = tree['nodes'][node_index]
        if node['leaf']:
            return float(node['value'])
        value = features[int(node['feature'])]
        if math.isnan(value):
            node_index = int(node['left'] if node['missingLeft'] else node['right'])
            continue
        if node['categorical']:
            if value < 0:
                node_index = int(node['left'] if node['missingLeft'] else node['right'])
                continue
            category = int(value)
            left_sets = tree.get('leftCategoryBitsets') or []
            bitset_index = int(node['bitset'])
            left_set = left_sets[bitset_index] if 0 <= bitset_index < len(left_sets) else []
            if bitset_contains(left_set, category):
                node_index = int(node['left'])
                continue
            feature_bitset_index = int(payload['internalFeatureToCategoryBitsetIndex'][int(node['feature'])])
            known_sets = payload['internalKnownCategoryBitsets']
            known = known_sets[feature_bitset_index] if 0 <= feature_bitset_index < len(known_sets) else []
            node_index = int(node['right']) if bitset_contains(known, category) else int(node['left'] if node['missingLeft'] else node['right'])
            continue
        node_index = int(node['left'] if value <= float(node['threshold']) else node['right'])


def predict(payload, row):
    features = preprocess(payload, row)
    value = float(payload['baselinePrediction'])
    for tree in payload['trees']:
        value += predict_tree(payload, tree, features)
    return value


def main():
    if not RUNTIME.exists():
        raise SystemExit('FAIL: Model C runtime payload is missing.')
    compressed = RUNTIME.read_bytes()
    actual_sha = hashlib.sha256(compressed).hexdigest()
    assert actual_sha == EXPECTED_RUNTIME_SHA, f'Runtime SHA mismatch: {actual_sha}'
    payload = json.loads(gzip.decompress(compressed).decode('utf-8'))
    assert payload.get('modelId') == 'C', 'Frozen runtime modelId is not C.'
    assert payload.get('modelArtifactSha256') == EXPECTED_MODEL_SHA, 'Stage-14 model SHA changed.'
    assert len(payload.get('featureNames') or []) == EXPECTED_FEATURES, 'Feature count changed.'
    assert len(payload.get('trees') or []) == EXPECTED_TREES, 'Tree count changed.'
    node_count = sum(len(tree.get('nodes') or []) for tree in payload['trees'])
    assert node_count == EXPECTED_NODES, f'Node count changed: {node_count}'

    max_error = 0.0
    for index, (row, expected) in enumerate(zip(GOLDEN_ROWS, GOLDEN_EXPECTED)):
        actual = predict(payload, row)
        error = abs(actual - float(expected))
        max_error = max(max_error, error)
        assert error <= 1e-10, f'Golden inference {index} diverged by {error}.'

    print(json.dumps({
        'status': 'PASS',
        'modelId': payload['modelId'],
        'modelArtifactSha256': payload['modelArtifactSha256'],
        'runtimeSha256': actual_sha,
        'featureCount': len(payload['featureNames']),
        'treeCount': len(payload['trees']),
        'nodeCount': node_count,
        'goldenCases': len(GOLDEN_ROWS),
        'maxAbsolutePredictionDifference': max_error,
    }, indent=2))


if __name__ == '__main__':
    main()
