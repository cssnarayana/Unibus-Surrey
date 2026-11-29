#!/usr/bin/env python3
"""Trust-boundary smoke test for UniBus Model C / B1 / Scheduled ETA hierarchy."""

import argparse
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

PIT_FRESHNESS_SECONDS = 90
HIGH_SCORE_MAX = 0.3996
HIGH_DISTANCE_MAX_METRES = 95.2387
HIGH_ABS_RESIDUAL_MAX_SECONDS = 7.4061 * 60


def get_json(base_url: str, path: str, timeout: float = 20.0):
    started = time.perf_counter()
    request = urllib.request.Request(base_url.rstrip('/') + path, headers={'Accept': 'application/json'})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = json.loads(response.read().decode('utf-8'))
        status = response.status
    return status, body, time.perf_counter() - started


def assert_departure_contract(body):
    departures = body.get('departures') or []
    for row in departures:
        state = row.get('informationStatus')
        evidence = row.get('liveEvidence')
        if state == 'Estimated':
            assert evidence, 'Estimated departure is missing liveEvidence.'
            method = evidence.get('method')
            assert method in {'Model C', 'B1 current-delay persistence'}, f'Unexpected ETA method: {method!r}'
            model = evidence.get('model')
            if method == 'Model C':
                assert isinstance(model, dict), 'Model C estimate is missing model provenance.'
                assert model.get('modelId') == 'C', 'Model C evidence has the wrong modelId.'
                assert model.get('artifactSha256') == '41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44', 'Model C evidence has the wrong frozen artifact SHA.'
                assert int(model.get('featureCount') or 0) == 34, 'Model C evidence does not prove 34 features.'
            else:
                assert model is None, 'B1 fallback must not claim Model C provenance.'
            assert evidence.get('confidence') == 'high', 'Live ETA is not high-confidence.'
            assert float(evidence.get('ageSeconds')) <= PIT_FRESHNESS_SECONDS, 'Stale vehicle was labelled Estimated.'
            assert float(evidence.get('spatialDistanceM')) <= HIGH_DISTANCE_MAX_METRES + 1e-6, 'Spatial envelope violated.'
            assert abs(float(evidence.get('scheduleResidualSeconds'))) <= HIGH_ABS_RESIDUAL_MAX_SECONDS + 1.0, 'Temporal envelope violated.'
            assert float(evidence.get('matchScore')) <= HIGH_SCORE_MAX + 1e-6, 'Matcher score envelope violated.'
            assert row.get('estimatedAt'), 'Estimated departure missing estimatedAt.'
            assert row.get('estimatedDepartureTime'), 'Estimated departure missing display time.'
            assert row.get('tripId') and row.get('serviceDate') and row.get('patternId'), 'Estimated departure missing exact trip identity.'
        elif state == 'Scheduled':
            assert evidence is None, 'Scheduled departure must not carry live evidence.'
            assert row.get('estimatedAt') is None, 'Scheduled departure must not carry estimatedAt.'
        else:
            raise AssertionError(f'Unexpected departure informationStatus: {state!r}')
    return departures


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base-url', default='http://127.0.0.1:3000')
    args = parser.parse_args()

    checks = []
    # Multiple well-known passenger stops make this a useful live exercise without requiring
    # a qualifying vehicle to exist at a particular stop at test time.
    stops = [
        '40004412042B',  # Veterinary School
        '40004407470A',  # Nursery
        '40004407985C',  # Friary Bus Station member
    ]

    max_elapsed = 0.0
    total_estimated = 0
    max_global_matches = 0

    for stop in stops:
        query = urllib.parse.urlencode({
            'stop': stop,
            'limit': 8,
            'departureAt': datetime.now(timezone.utc).isoformat(),
        })
        status, body, elapsed = get_json(args.base_url, f'/api/eta?{query}')
        max_elapsed = max(max_elapsed, elapsed)
        assert status == 200, f'ETA endpoint returned HTTP {status} for {stop}.'
        departures = assert_departure_contract(body)
        assert body.get('displayMode') in {'estimated', 'scheduled', 'unavailable'}, 'Invalid displayMode.'
        total_estimated += sum(row.get('informationStatus') == 'Estimated' for row in departures)
        live = body.get('live') or {}
        max_global_matches = max(max_global_matches, int(live.get('matchedVehicleCount') or 0))

    checks.append(f'Current ETA endpoint trust contract ({len(stops)} stops; max {max_elapsed:.2f}s)')

    # Use a UTC timestamp two days ahead so this fail-closed check has no
    # dependency on the optional Windows tzdata package. The endpoint owns
    # Europe/London service-date interpretation; the smoke only needs a
    # definitely future request that must never attach the current live bus.
    future = (datetime.now(timezone.utc) + timedelta(days=2)).replace(
        hour=12, minute=0, second=0, microsecond=0
    )
    future_query = urllib.parse.urlencode({
        'stop': '40004412042B',
        'limit': 8,
        'departureAt': future.isoformat(),
    })
    status, future_body, elapsed = get_json(args.base_url, f'/api/eta?{future_query}')
    assert status == 200, f'Future ETA query returned HTTP {status}.'
    future_departures = assert_departure_contract(future_body)
    assert all(row.get('informationStatus') == 'Scheduled' for row in future_departures), 'Future journey incorrectly received live ETA.'
    assert (future_body.get('estimated') or {}).get('available') is False, 'Future request exposed Estimated availability.'
    checks.append(f'Future service-date fail-closed ({elapsed:.2f}s)')

    # Passenger semantics: any Estimated row must be simultaneously backed by live evidence;
    # zero estimates is a valid real-time state and must not be fabricated to make this test green.
    checks.append(f'Estimated rows currently observed: {total_estimated}; strict matched vehicles reported: {max_global_matches}')
    checks.append('Estimated => fresh high-confidence Model C or B1 evidence; Scheduled => no liveEvidence')

    print(json.dumps({
        'status': 'PASS',
        'baseUrl': args.base_url,
        'checks': checks,
    }, indent=2))


if __name__ == '__main__':
    main()
