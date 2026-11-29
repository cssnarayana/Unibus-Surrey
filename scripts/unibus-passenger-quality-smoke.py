#!/usr/bin/env python3
"""Passenger-facing regression smoke for the UniBus Model C/B1 passenger experience.

No third-party Python modules and no system timezone database are required.
The test combines static contract checks with a few production HTTP checks.
"""
from __future__ import annotations

import argparse
import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument('--base-url', default='http://127.0.0.1:3000')
    return parser.parse_args()


def request_json(base: str, path: str, *, method: str = 'GET', body: Any = None, timeout: float = 12.0) -> tuple[int, dict[str, Any]]:
    payload = None if body is None else json.dumps(body).encode('utf-8')
    req = urllib.request.Request(base.rstrip('/') + path, data=payload, method=method)
    if payload is not None:
        req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read()
            status = response.status
    except urllib.error.HTTPError as error:
        raw = error.read()
        status = error.code
    return status, json.loads(raw.decode('utf-8'))


def require_text(path: Path, required: list[str], forbidden: list[str] | None = None) -> None:
    text = path.read_text(encoding='utf-8')
    for token in required:
        if token not in text:
            raise AssertionError(f'Missing passenger-quality contract in {path.relative_to(ROOT)}: {token!r}')
    for token in forbidden or []:
        if token in text:
            raise AssertionError(f'Forbidden old passenger copy remains in {path.relative_to(ROOT)}: {token!r}')


def exact_place(base: str, name: str) -> dict[str, Any]:
    status, payload = request_json(base, '/api/stops?' + urllib.parse.urlencode({'q': name, 'limit': '15'}))
    if status != 200:
        raise AssertionError(f'Stop lookup failed for {name}: HTTP {status} {payload}')
    matches = [p for p in (payload.get('places') or []) if str(p.get('name') or '').strip().lower() == name.lower()]
    if not matches:
        raise AssertionError(f'Exact passenger place missing for {name}: {payload}')
    return matches[0]


def main() -> None:
    base = parse_args().base_url.rstrip('/')
    checks: list[str] = []

    require_text(
        ROOT / 'app/api/chat/route.ts',
        [
            'journey.steps.map',
            'walk within ${step.fromName}',
            'walk from ${step.fromName} to ${step.toName}',
            'nextBusAtStopReply',
            'a UniBus model prediction',
            'the validated live fallback',
            'The service pattern is proven, but a published trip time is unavailable',
        ],
    )
    checks.append('Chat preserves walk steps + nearest-stop next-bus evidence')

    require_text(
        ROOT / 'components/JourneyTicketsPlanner.tsx',
        [
            "'Route options'",
            "'Route pattern only'",
            'Walk within ${step.fromName}',
            'between boarding points',
            'Published product: {product.productName}',
            'publisher has supplied open-ended validity',
            'verified service pattern',
        ],
        forbidden=['Scheduled time unavailable ·'],
    )
    checks.append('Plan route-only, transfer and fare wording contracts')

    require_text(
        ROOT / 'app/page.tsx',
        [
            'unibus-chat-log::-webkit-scrollbar',
            "scrollbarWidth: 'none'",
            '>Nearby buses</button>',
        ],
        forbidden=['>Nearby stops</button>'],
    )
    checks.append('Chat scrollbar hidden + Home quick-action wording truthful')

    require_text(
        ROOT / 'components/BusMap.tsx',
        [
            'Live network activity',
            'Buses currently observed near you',
        ],
        forbidden=['Service updates'],
    )
    checks.append('Live vehicle counts no longer presented as service disruption updates')

    veterinary = exact_place(base, 'Veterinary School')

    # A fresh Chat session must be able to answer Next bus from the location-derived
    # nearest stop; it must not demand that the passenger plan a destination first.
    status, next_bus = request_json(base, '/api/chat', method='POST', body={
        'message': 'Next bus',
        'history': [{'role': 'bot', 'text': 'Hi 👋 Where are you heading?'}],
        'context': {
            'nearestStopAtco': str(veterinary.get('preferredAtco') or (veterinary.get('memberAtcos') or ['40004412042B'])[0]),
            'nearestStopName': 'Veterinary School',
            'walkingMins': 3,
            'conversation': None,
            'plan': None,
        },
    }, timeout=20.0)
    reply = str(next_bus.get('reply') or '')
    if status != 200:
        raise AssertionError(f'Fresh nearest-stop Next bus Chat failed: HTTP {status} {next_bus}')
    if 'plan the journey first' in reply.lower() or 'need your location' in reply.lower():
        raise AssertionError(f'Next bus still incorrectly requires a planned journey: {next_bus}')
    if not any(phrase in reply.lower() for phrase in ('next bus from', 'next proven bus from', "can't prove an upcoming departure from")):
        raise AssertionError(f'Next bus reply does not describe nearest-stop departure evidence: {next_bus}')
    checks.append('Chat Next bus works from nearest passenger stop without destination')

    alderstead = exact_place(base, 'Alderstead Heath')
    journey_path = '/api/journey-planner?' + urllib.parse.urlencode({
        'fromPlace': str(veterinary.get('placeId')),
        'toPlace': str(alderstead.get('placeId')),
        'limit': '5',
    })
    status, journey = request_json(base, journey_path, timeout=10.0)
    options = journey.get('options') or []
    if status != 200 or not options:
        raise AssertionError(f'Known structural route missing during passenger-quality smoke: HTTP {status} {journey}')
    selected = options[0]

    # Reuse the exact selected journey rather than relying on current timetable timing.
    status, transfer = request_json(base, '/api/chat', method='POST', body={
        'message': 'Where do I change?',
        'history': [],
        'context': {
            'conversation': None,
            'plan': {
                'from': {'placeId': veterinary.get('placeId'), 'name': 'Veterinary School'},
                'to': {'placeId': alderstead.get('placeId'), 'name': 'Alderstead Heath'},
                'passenger': 'adult',
                'departureAt': None,
                'selectedJourney': selected,
            },
        },
    })
    transfer_reply = str(transfer.get('reply') or '')
    if status != 200:
        raise AssertionError(f'Chat transfer explanation failed: HTTP {status} {transfer}')
    if 'scheduled time unavailable' in transfer_reply.lower():
        raise AssertionError(f'Old route-only debug wording leaked into Chat: {transfer}')
    walk_steps = [s for s in (selected.get('steps') or []) if s.get('type') == 'walk']
    if walk_steps and 'walk' not in transfer_reply.lower():
        raise AssertionError(f'Chat dropped a proven walking transfer from journey.steps: {transfer}')
    checks.append('Chat transfer explanation retains proven walking steps')

    print(json.dumps({'status': 'PASS', 'baseUrl': base, 'checks': checks}, indent=2))


if __name__ == '__main__':
    main()
