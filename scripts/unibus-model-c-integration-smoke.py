#!/usr/bin/env python3
"""Production HTTP contract smoke for frozen Model C with B1/Scheduled fail-closed fallback."""
from __future__ import annotations

import argparse
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

MODEL_SHA = '41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44'
PIT_FRESHNESS_SECONDS = 90


def get_json(base: str, path: str, timeout: float = 20.0):
    started = time.perf_counter()
    req = urllib.request.Request(base.rstrip('/') + path, headers={'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        body = json.loads(response.read().decode('utf-8'))
        return response.status, body, time.perf_counter() - started


def inspect_eta(body: dict) -> tuple[int, int]:
    estimated_meta = body.get('estimated') or {}
    assert 'modelCCount' in estimated_meta, 'ETA response lacks modelCCount.'
    assert 'b1FallbackCount' in estimated_meta, 'ETA response lacks b1FallbackCount.'
    model_c_meta_count = int(estimated_meta.get('modelCCount') or 0)
    b1_meta_count = int(estimated_meta.get('b1FallbackCount') or 0)

    rows = body.get('departures') or []
    model_c_rows = 0
    b1_rows = 0
    for row in rows:
        state = row.get('informationStatus')
        evidence = row.get('liveEvidence')
        if state == 'Scheduled':
            assert evidence is None, 'Scheduled row carries live evidence.'
            continue
        assert state == 'Estimated', f'Unexpected ETA state: {state!r}'
        assert isinstance(evidence, dict), 'Estimated row lacks liveEvidence.'
        assert evidence.get('confidence') == 'high', 'Estimated row is not high-confidence.'
        assert float(evidence.get('ageSeconds')) <= PIT_FRESHNESS_SECONDS, 'Stale live evidence was exposed.'
        method = evidence.get('method')
        if method == 'Model C':
            model_c_rows += 1
            model = evidence.get('model')
            assert isinstance(model, dict), 'Model C row lacks frozen model provenance.'
            assert model.get('modelId') == 'C', 'Wrong model id exposed.'
            assert model.get('artifactSha256') == MODEL_SHA, 'Wrong Stage-14 Model C SHA exposed.'
            assert int(model.get('featureCount') or 0) == 34, 'Wrong Model C feature count exposed.'
            assert row.get('estimatedAt'), 'Model C row lacks estimatedAt.'
        elif method == 'B1 current-delay persistence':
            b1_rows += 1
            assert evidence.get('model') is None, 'B1 fallback claims Model C provenance.'
        else:
            raise AssertionError(f'Unexpected Estimated method: {method!r}')

    assert model_c_rows == model_c_meta_count, f'modelCCount mismatch: metadata={model_c_meta_count} rows={model_c_rows}'
    assert b1_rows == b1_meta_count, f'b1FallbackCount mismatch: metadata={b1_meta_count} rows={b1_rows}'
    if model_c_rows:
        assert estimated_meta.get('frozenModelArtifactSha256') == MODEL_SHA, 'ETA metadata lost Model C artifact provenance.'
    return model_c_rows, b1_rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--base-url', default='http://127.0.0.1:3000')
    args = parser.parse_args()

    checks: list[str] = []
    total_c = 0
    total_b1 = 0
    max_elapsed = 0.0

    # Known passenger stop members. A live Model C row is not required at test time;
    # if no row is eligible the production-safe outcome is B1 or Scheduled.
    for stop in ('40004412042B', '40004407470A', '40004407985C'):
        query = urllib.parse.urlencode({
            'stop': stop,
            'limit': 8,
            'departureAt': datetime.now(timezone.utc).isoformat(),
        })
        status, body, elapsed = get_json(args.base_url, '/api/eta?' + query)
        assert status == 200, f'ETA endpoint returned HTTP {status}.'
        c_count, b1_count = inspect_eta(body)
        total_c += c_count
        total_b1 += b1_count
        max_elapsed = max(max_elapsed, elapsed)

    checks.append(f'Model C/B1/Scheduled ETA contract across 3 stops (max {max_elapsed:.2f}s)')

    future = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=12, minute=0, second=0, microsecond=0)
    query = urllib.parse.urlencode({
        'stop': '40004412042B',
        'limit': 8,
        'departureAt': future.isoformat(),
    })
    status, body, elapsed = get_json(args.base_url, '/api/eta?' + query)
    assert status == 200, f'Future ETA query returned HTTP {status}.'
    c_count, b1_count = inspect_eta(body)
    assert c_count == 0 and b1_count == 0, 'Future journey incorrectly received a current live estimator.'
    assert all(row.get('informationStatus') == 'Scheduled' for row in (body.get('departures') or [])), 'Future journey did not fail closed to Scheduled.'
    checks.append(f'Future-date live-model isolation ({elapsed:.2f}s)')

    checks.append(f'Current observed methods: Model C rows={total_c}; B1 fallback rows={total_b1}; zero live rows remains a valid fail-closed state')
    print(json.dumps({'status': 'PASS', 'baseUrl': args.base_url, 'checks': checks}, indent=2))


if __name__ == '__main__':
    main()
