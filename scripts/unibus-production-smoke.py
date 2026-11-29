#!/usr/bin/env python3
"""Production HTTP smoke for the UniBus Trust & Journey master pass.

The smoke deliberately checks semantics, not only HTTP 200s: retired/development
routes must stay unavailable, weather needs a real location, journey legs retain
exact patterns, fare responses fail closed, and Chat carries a server-verifiable
journey/passenger context.
"""
from __future__ import annotations

import argparse
import gzip
import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / 'data' / 'runtime'
UTC = timezone.utc


def _last_sunday(year: int, month: int) -> date:
    if month == 12:
        next_month = date(year + 1, 1, 1)
    else:
        next_month = date(year, month + 1, 1)
    final_day = next_month - timedelta(days=1)
    return final_day - timedelta(days=(final_day.weekday() - 6) % 7)


def _london_offset_for_utc(instant: datetime) -> timedelta:
    """Return the Europe/London UTC offset without requiring Python tzdata on Windows."""
    if instant.tzinfo is None:
        raise ValueError('UTC instant must be timezone-aware.')
    utc_instant = instant.astimezone(UTC)
    year = utc_instant.year
    start_day = _last_sunday(year, 3)
    end_day = _last_sunday(year, 10)
    bst_start = datetime(year, 3, start_day.day, 1, 0, tzinfo=UTC)
    bst_end = datetime(year, 10, end_day.day, 1, 0, tzinfo=UTC)
    return timedelta(hours=1) if bst_start <= utc_instant < bst_end else timedelta(0)


def london_today() -> date:
    now_utc = datetime.now(UTC)
    return (now_utc + _london_offset_for_utc(now_utc)).date()


def london_midnight_iso(day: date) -> str:
    """ISO local midnight for a UK service day, including BST/GMT transition dates."""
    start_day = _last_sunday(day.year, 3)
    end_day = _last_sunday(day.year, 10)
    # At local midnight the March transition has not happened yet; at local
    # midnight on the October transition date BST is still in force.
    is_bst = day > start_day and day <= end_day
    offset = timezone(timedelta(hours=1) if is_bst else timedelta(0))
    return datetime(day.year, day.month, day.day, 0, 0, tzinfo=offset).isoformat()


def args() -> argparse.Namespace:
    p = argparse.ArgumentParser()
    p.add_argument('--base-url', default='http://127.0.0.1:3210')
    return p.parse_args()


def request(base: str, path: str, *, method: str = 'GET', body: Any = None) -> tuple[int, dict[str, str], bytes]:
    data = None if body is None else json.dumps(body).encode('utf-8')
    req = urllib.request.Request(base.rstrip('/') + path, data=data, method=method)
    if data is not None:
        req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return response.status, {k.lower(): v for k, v in response.headers.items()}, response.read()
    except urllib.error.HTTPError as error:
        return error.code, {k.lower(): v for k, v in error.headers.items()}, error.read()


def json_request(base: str, path: str, *, method: str = 'GET', body: Any = None) -> tuple[int, dict[str, str], dict[str, Any]]:
    status, headers, raw = request(base, path, method=method, body=body)
    try:
        payload = json.loads(raw.decode('utf-8'))
    except Exception as error:  # noqa: BLE001
        raise AssertionError(f'{path}: expected JSON, got {raw[:200]!r}: {error}') from error
    return status, headers, payload


def assert_eq(actual: Any, expected: Any, message: str) -> None:
    if actual != expected:
        raise AssertionError(f'{message}: expected {expected!r}, got {actual!r}')


def service_runs(service: dict[str, Any], day: date) -> bool:
    key = day.strftime('%Y%m%d')
    exception = (service.get('exceptions') or {}).get(key)
    if exception is not None:
        return int(exception) == 1
    start = str(service.get('startDate') or '')
    end = str(service.get('endDate') or '')
    if start and key < start:
        return False
    if end and key > end:
        return False
    weekdays = service.get('weekdays') or [0] * 7
    return bool(weekdays[day.weekday()]) if len(weekdays) >= 7 else False


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding='utf-8-sig'))


def load_timetable() -> dict[str, Any]:
    with gzip.open(RUNTIME / 'unibus-timetable-v1.json.gz', 'rt', encoding='utf-8') as handle:
        return json.load(handle)


def find_journey_case() -> tuple[str, str, str]:
    places = load_json(RUNTIME / 'unibus-stop-places-v1.json')
    by_atco = places.get('byAtco') or {}
    timetable = load_timetable()
    services = timetable.get('services') or {}
    today = london_today()
    for offset in range(0, 14):
        service_day = today + timedelta(days=offset)
        for pattern in (timetable.get('patterns') or {}).values():
            atcos = list(pattern.get('stopAtcos') or [])
            if len(atcos) < 2:
                continue
            from_place = by_atco.get(atcos[0])
            to_place = by_atco.get(atcos[-1])
            if not from_place or not to_place or from_place == to_place:
                continue
            for trip in pattern.get('trips') or []:
                if service_runs(services.get(str(trip.get('serviceId') or ''), {}), service_day):
                    requested = london_midnight_iso(service_day)
                    return str(from_place), str(to_place), requested
    raise AssertionError('Could not find a scheduled exact-pattern journey case in the generated timetable.')


def find_fare_case() -> dict[str, str]:
    places = load_json(RUNTIME / 'unibus-stop-places-v1.json')
    by_atco = places.get('byAtco') or {}
    patterns = load_json(RUNTIME / 'surrey-route-patterns.json').get('patterns') or []
    fares = load_json(RUNTIME / 'unibus-fare-catalog-v3.json').get('entries') or []
    pattern_index: list[dict[str, Any]] = [p for p in patterns if len(p.get('stopAtcos') or []) >= 2]
    today = london_today()

    for entry in fares:
        if 'adult' not in (entry.get('passengerTypes') or []):
            continue
        valid_from = str(entry.get('validFrom') or '')[:10]
        valid_to = str(entry.get('validTo') or '')[:10]
        travel = today
        if valid_from:
            try:
                travel = max(travel, date.fromisoformat(valid_from))
            except ValueError:
                continue
        if valid_to:
            try:
                if travel > date.fromisoformat(valid_to):
                    continue
            except ValueError:
                continue
        route_codes = {str(x).strip().lower() for x in entry.get('routeCodes') or [] if str(x).strip()}
        operators = {str(x).strip().upper() for x in entry.get('operatorRefs') or [] if str(x).strip()}
        zones = entry.get('stopZones') or {}
        prices = entry.get('prices') or []
        for pattern in pattern_index:
            public = str(pattern.get('routeShortName') or '').strip().lower()
            operator = str(pattern.get('operatorRef') or '').strip().upper()
            if public not in route_codes or operator not in operators:
                continue
            atcos = list(pattern.get('stopAtcos') or [])
            for i, board in enumerate(atcos[:-1]):
                board_zones = set(zones.get(board) or [])
                if not board_zones or board not in by_atco:
                    continue
                for alight in atcos[i + 1:]:
                    alight_zones = set(zones.get(alight) or [])
                    if not alight_zones or alight not in by_atco:
                        continue
                    if any(str(price.get('startZone')) in board_zones and str(price.get('endZone')) in alight_zones for price in prices):
                        return {
                            'fromPlace': str(by_atco[board]),
                            'toPlace': str(by_atco[alight]),
                            'patternId': str(pattern.get('patternId')),
                            'boardAtco': board,
                            'alightAtco': alight,
                            'date': travel.isoformat(),
                            'passenger': 'adult',
                        }
    raise AssertionError('Could not construct an exact adult Fare V3 smoke case from the generated catalogue.')


def main() -> None:
    base = args().base_url.rstrip('/')
    checks: list[str] = []

    status, headers, html = request(base, '/')
    assert_eq(status, 200, 'Home')
    if b'UniBus' not in html:
        raise AssertionError('Home response does not identify UniBus.')
    for header in ('content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'strict-transport-security'):
        if not headers.get(header):
            raise AssertionError(f'Home missing security header: {header}')
    checks.append('Home + security headers')

    status, _, health = json_request(base, '/api/health')
    assert_eq(status, 200, 'Health endpoint')
    if str(health.get('status') or '').lower() not in {'ok', 'healthy'}:
        raise AssertionError(f'Health endpoint is not healthy: {health}')
    checks.append('Health')

    for path in (
        '/api/news', '/api/disruptions', '/api/journey-options', '/api/buses',
        '/api/dev/live-stagecoach-lines', '/api/fares/inspect', '/api/fares/route1', '/api/route1/timetable-inspect',
    ):
        status, _, _ = request(base, path)
        assert_eq(status, 404, f'Retired/development-only endpoint {path}')
    checks.append('Retired + development-only endpoints')

    status, _, weather = json_request(base, '/api/weather')
    assert_eq(status, 400, 'Weather without passenger location')
    assert_eq(weather.get('status'), 'location_required', 'Weather fail-closed status')
    checks.append('Weather location boundary')

    status, _, stops = json_request(base, '/api/stops?q=Friary&limit=5')
    assert_eq(status, 200, 'Passenger stop search')
    if not stops.get('places'):
        raise AssertionError('Passenger stop search returned no Friary stop places.')
    checks.append('Stop Places search')

    from_place, to_place, departure_at = find_journey_case()
    query = urllib.parse.urlencode({'fromPlace': from_place, 'toPlace': to_place, 'departureAt': departure_at, 'limit': '8'})
    status, _, journey = json_request(base, '/api/journey-planner?' + query)
    assert_eq(status, 200, 'Journey planner')
    options = journey.get('options') or []
    scheduled = next((o for o in options if o.get('informationStatus') == 'Scheduled' and o.get('legs')), None)
    if not scheduled:
        raise AssertionError(f'Journey planner did not return a Scheduled exact-pattern option: {journey}')
    for leg in scheduled.get('legs') or []:
        if not leg.get('patternId'):
            raise AssertionError('Journey leg lost exact patternId.')
        schedule = leg.get('schedule') or {}
        if schedule.get('status') != 'Scheduled' or not schedule.get('travelDate'):
            raise AssertionError('Scheduled journey leg lacks evidence status/travelDate.')
    checks.append('Exact-pattern Scheduled journey')

    fare_case = find_fare_case()
    status, _, fare = json_request(base, '/api/fares/calculate?' + urllib.parse.urlencode(fare_case))
    if status not in (200, 503):
        raise AssertionError(f'Fare API unexpected status {status}: {fare}')
    fare_status = fare.get('status')
    if fare_status not in {'official', 'ambiguous', 'unavailable'}:
        raise AssertionError(f'Fare API does not use a fail-closed status: {fare_status!r}')
    products = fare.get('products') or []
    if fare_status == 'ambiguous' and any(p.get('amount') is not None for p in products if p.get('status') == 'ambiguous'):
        raise AssertionError('Ambiguous fare exposed a numeric price instead of withholding it.')
    if fare_status == 'official':
        official = [p for p in products if p.get('status') == 'official']
        if not official or any(p.get('amount') is None for p in official):
            raise AssertionError('Official fare response is missing an official amount.')
        if any('Official fare' not in str(p.get('provenance') or '') for p in official):
            raise AssertionError('Official fare response lacks provenance.')
    checks.append(f'Fare V3 exact-case ({fare_status})')

    status, _, hello = json_request(base, '/api/chat', method='POST', body={'message': 'hello'})
    assert_eq(status, 200, 'Chat greeting')
    if 'where are you heading' not in str(hello.get('reply') or '').lower():
        raise AssertionError('Chat greeting is not natural/passenger-oriented.')

    context = {
        'conversation': {
            'from': {'placeId': from_place, 'name': 'Origin'},
            'to': {'placeId': to_place, 'name': 'Destination'},
            'passenger': 'adult',
            'selectedJourney': scheduled,
        }
    }
    status, _, chat_fare = json_request(base, '/api/chat', method='POST', body={'message': 'where is the fare?', 'context': context})
    assert_eq(status, 200, 'Chat shared fare context')
    reply = str(chat_fare.get('reply') or '').lower()
    if 'verifying' in reply:
        raise AssertionError('Chat retained the retired fare placeholder instead of using Fare V3.')
    returned_context = chat_fare.get('context') or {}
    status, _, student = json_request(base, '/api/chat', method='POST', body={'message': "I'm a student", 'context': {'conversation': returned_context}})
    assert_eq(status, 200, 'Chat passenger follow-up')
    if (student.get('context') or {}).get('passenger') != 'student':
        raise AssertionError('Chat did not retain the journey while switching passenger to Student.')
    checks.append('Chat shared Journey/Fare/passenger context')

    print(json.dumps({'status': 'PASS', 'baseUrl': base, 'checks': checks}, indent=2))


if __name__ == '__main__':
    main()
