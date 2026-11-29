#!/usr/bin/env python3
"""Submission-focused interaction/performance smoke for UniBus.

Runs after the normal production semantic smoke. It checks that autocomplete stays
responsive during a harder journey request and that Chat understands a natural
single-place answer followed by a temporal follow-up.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import gzip
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / 'data' / 'runtime'
UTC = timezone.utc


def args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument('--base-url', default='http://127.0.0.1:3000')
    return parser.parse_args()


def request_json(base: str, path: str, *, method: str = 'GET', body: Any = None, timeout: float = 12.0) -> tuple[int, dict[str, Any], float]:
    payload = None if body is None else json.dumps(body).encode('utf-8')
    request = urllib.request.Request(base.rstrip('/') + path, data=payload, method=method)
    if payload is not None:
        request.add_header('Content-Type', 'application/json')
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            status = response.status
    except urllib.error.HTTPError as error:
        raw = error.read()
        status = error.code
    elapsed = time.perf_counter() - started
    return status, json.loads(raw.decode('utf-8')), elapsed


def load_places() -> dict[str, Any]:
    return json.loads((RUNTIME / 'unibus-stop-places-v1.json').read_text(encoding='utf-8-sig'))


def load_timetable() -> dict[str, Any]:
    with gzip.open(RUNTIME / 'unibus-timetable-v1.json.gz', 'rt', encoding='utf-8') as handle:
        return json.load(handle)


def _last_sunday(year: int, month: int) -> date:
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    final_day = next_month - timedelta(days=1)
    return final_day - timedelta(days=(final_day.weekday() - 6) % 7)


def london_today() -> date:
    now = datetime.now(UTC)
    start = datetime(now.year, 3, _last_sunday(now.year, 3).day, 1, tzinfo=UTC)
    end = datetime(now.year, 10, _last_sunday(now.year, 10).day, 1, tzinfo=UTC)
    offset = timedelta(hours=1) if start <= now < end else timedelta(0)
    return (now + offset).date()


def london_midnight_iso(day: date) -> str:
    start_day = _last_sunday(day.year, 3)
    end_day = _last_sunday(day.year, 10)
    offset = timezone(timedelta(hours=1) if day > start_day and day <= end_day else timedelta(0))
    return datetime(day.year, day.month, day.day, 0, 0, tzinfo=offset).isoformat()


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


def normalise(value: str) -> str:
    return ' '.join(''.join(ch.lower() if ch.isalnum() else ' ' for ch in value).split())


def find_unique_chat_case() -> tuple[str, str, str, str]:
    places_file = load_places()
    places = places_file.get('places') or []
    by_atco = places_file.get('byAtco') or {}
    by_id = {str(place.get('placeId')): place for place in places}
    counts = Counter(normalise(str(place.get('name') or '')) for place in places)
    timetable = load_timetable()
    services = timetable.get('services') or {}
    today = london_today()

    for offset in range(0, 10):
        service_day = today + timedelta(days=offset)
        for pattern in (timetable.get('patterns') or {}).values():
            atcos = list(pattern.get('stopAtcos') or [])
            if len(atcos) < 2:
                continue
            from_id = by_atco.get(atcos[0])
            to_id = by_atco.get(atcos[-1])
            if not from_id or not to_id or from_id == to_id:
                continue
            destination = by_id.get(str(to_id)) or {}
            name = str(destination.get('name') or '').strip()
            if len(name) < 4 or counts[normalise(name)] != 1:
                continue
            if any(service_runs(services.get(str(trip.get('serviceId') or ''), {}), service_day) for trip in pattern.get('trips') or []):
                return str(from_id), str(atcos[0]), name, london_midnight_iso(service_day)
    raise AssertionError('Could not find a unique-name scheduled journey for the natural Chat smoke.')


def far_pair() -> tuple[str, str]:
    places = load_places().get('places') or []
    candidates = [p for p in places if isinstance(p.get('lat'), (int, float)) and isinstance(p.get('lon'), (int, float))]
    if len(candidates) < 2:
        raise AssertionError('Not enough Stop Places for performance smoke.')
    southwest = min(candidates, key=lambda p: float(p['lat']) + float(p['lon']))
    northeast = max(candidates, key=lambda p: float(p['lat']) + float(p['lon']))
    return str(southwest['placeId']), str(northeast['placeId'])


def main() -> None:
    base = args().base_url.rstrip('/')
    checks: list[str] = []

    status, stops, elapsed = request_json(base, '/api/stops?q=Friary&limit=10')
    if status != 200 or not (stops.get('places') or []):
        raise AssertionError(f'Autocomplete smoke failed: status={status}, payload={stops}')
    if elapsed > 2.0:
        raise AssertionError(f'Autocomplete took {elapsed:.2f}s after warm-up; expected <=2.0s.')
    checks.append(f'Autocomplete responsive ({elapsed:.2f}s)')

    status, small_talk, elapsed = request_json(base, '/api/chat', method='POST', body={
        'message': 'How are you?',
        'history': [{'role': 'bot', 'text': 'Hi 👋 Where are you heading?'}],
        'context': {'conversation': None, 'plan': None},
    })
    reply = str(small_talk.get('reply') or '')
    if status != 200 or "can't match" in reply.lower() or 'passenger stop place' in reply.lower():
        raise AssertionError(f'Chat misclassified small talk as a stop place: {small_talk}')
    checks.append('Natural Chat small-talk guard')

    from_place, from_atco, destination_name, departure_at = find_unique_chat_case()
    chat_body = {
        'message': destination_name,
        'history': [{'role': 'bot', 'text': 'Hi 👋 Where are you heading?'}],
        'context': {'nearestStopAtco': from_atco, 'conversation': None, 'plan': None},
    }
    status, chat, elapsed = request_json(base, '/api/chat', method='POST', body=chat_body)
    if status != 200:
        raise AssertionError(f'Natural Chat destination failed: status={status}, payload={chat}')
    context = chat.get('context') or {}
    if not context.get('from') or not context.get('to') or not context.get('selectedJourney'):
        raise AssertionError(f'Natural Chat did not convert a single destination answer into a verified journey: {chat}')
    if elapsed > 5.0:
        raise AssertionError(f'Natural Chat journey took {elapsed:.2f}s; expected <=5.0s.')
    checks.append(f'Natural Chat destination -> journey ({elapsed:.2f}s)')

    status, tomorrow, elapsed = request_json(base, '/api/chat', method='POST', body={
        'message': 'tomorrow',
        'history': [{'role': 'bot', 'text': str(chat.get('reply') or '')}],
        'context': {'conversation': context},
    })
    if status != 200 or 'what time tomorrow' not in str(tomorrow.get('reply') or '').lower():
        raise AssertionError(f'Chat did not understand the temporal follow-up "tomorrow": {tomorrow}')
    checks.append('Chat temporal follow-up')

    def exact_place(name: str) -> dict[str, Any]:
        status, payload, _ = request_json(base, '/api/stops?' + urllib.parse.urlencode({'q': name, 'limit': '15'}))
        if status != 200:
            raise AssertionError(f'Stop lookup failed for {name}: {payload}')
        matches = [place for place in (payload.get('places') or []) if str(place.get('name') or '').strip().lower() == name.lower()]
        if not matches:
            raise AssertionError(f'Exact passenger stop place not found for {name}: {payload}')
        return matches[0]

    veterinary = exact_place('Veterinary School')
    alderstead = exact_place('Alderstead Heath')
    route_path = '/api/journey-planner?' + urllib.parse.urlencode({
        'fromPlace': str(veterinary.get('placeId')),
        'toPlace': str(alderstead.get('placeId')),
        'limit': '5',
    })
    status, route_payload, elapsed = request_json(base, route_path, timeout=8.0)
    if status != 200:
        raise AssertionError(f'Veterinary School -> Alderstead Heath returned HTTP {status}: {route_payload}')
    if route_payload.get('status') == 'search_limited':
        raise AssertionError(f'Known multi-change journey still reached the safe processing limit: {route_payload}')
    if not (route_payload.get('options') or []):
        raise AssertionError(f'Known structural journey produced no route options: {route_payload}')
    if elapsed > 3.0:
        raise AssertionError(f'Known multi-change journey took {elapsed:.2f}s; expected <=3.0s.')
    checks.append(f'Veterinary School -> Alderstead Heath structural route ({elapsed:.2f}s)')

    hard_from, hard_to = far_pair()
    hard_query = '/api/journey-planner?' + urllib.parse.urlencode({
        'fromPlace': hard_from,
        'toPlace': hard_to,
        'departureAt': departure_at,
        'limit': '5',
    })

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        journey_future = executor.submit(request_json, base, hard_query, timeout=9.0)
        time.sleep(0.10)
        stop_status, _, stop_elapsed = request_json(base, '/api/stops?q=Guildford&limit=5', timeout=5.0)
        journey_status, journey_payload, journey_elapsed = journey_future.result(timeout=10.0)

    if stop_status != 200:
        raise AssertionError('Stop search failed while a harder journey was being processed.')
    if stop_elapsed > 2.0:
        raise AssertionError(f'Journey processing starved autocomplete for {stop_elapsed:.2f}s; expected <=2.0s.')
    if journey_status != 200:
        raise AssertionError(f'Hard journey request returned HTTP {journey_status}: {journey_payload}')
    if journey_elapsed > 5.5:
        raise AssertionError(f'Hard journey request exceeded the bounded runtime: {journey_elapsed:.2f}s.')
    checks.append(f'Journey does not block stop search ({stop_elapsed:.2f}s concurrent; journey {journey_elapsed:.2f}s)')

    print(json.dumps({'status': 'PASS', 'baseUrl': base, 'checks': checks}, indent=2))


if __name__ == '__main__':
    main()
