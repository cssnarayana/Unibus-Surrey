#!/usr/bin/env python3
from __future__ import annotations

import argparse
import gzip
import json
import sqlite3
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DB = Path('data/derived/surrey-gtfs.sqlite')
PATTERNS_RUNTIME = Path('data/runtime/surrey-route-patterns.json')
PATTERNS_DERIVED = Path('data/derived/surrey-route-patterns.json')
OUTPUT = Path('data/runtime/unibus-timetable-v1.json.gz')
SURREY_PREFIX = '400044'


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description='Build exact-pattern Surrey timetable runtime index.')
    p.add_argument('--database', type=Path, default=DB)
    p.add_argument('--output', type=Path, default=OUTPUT)
    return p.parse_args()


def clean(v: Any) -> str:
    return str(v or '').strip()


def pattern_key(route_id: str, operator_ref: str, direction_id: Any, atcos: list[str]) -> tuple[Any, ...]:
    return (clean(route_id), clean(operator_ref).upper(), None if direction_id is None else int(direction_id), tuple(atcos))


def main() -> None:
    a = parse_args()
    if not a.database.exists():
        raise SystemExit(f'Missing {a.database}')
    patterns_path = PATTERNS_RUNTIME if PATTERNS_RUNTIME.exists() else PATTERNS_DERIVED
    if not patterns_path.exists():
        raise SystemExit(f'Missing {PATTERNS_RUNTIME} or {PATTERNS_DERIVED}')

    patterns_payload = json.loads(patterns_path.read_text(encoding='utf-8-sig'))
    patterns = patterns_payload.get('patterns') or []
    pattern_lookup = {
        pattern_key(p.get('routeId'), p.get('operatorRef'), p.get('directionId'), list(p.get('stopAtcos') or [])): p
        for p in patterns
    }

    con = sqlite3.connect(a.database)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            '''
            SELECT t.trip_id,t.route_id,t.service_id,t.trip_headsign,t.direction_id,
                   COALESCE(r.operator_ref,r.agency_id,'') AS operator_ref,
                   COALESCE(r.operator_name,a.agency_name,'') AS operator_name,
                   r.route_short_name,r.route_long_name,
                   st.stop_sequence,COALESCE(s.atco_code,s.stop_id) AS atco,
                   st.arrival_secs,st.departure_secs,st.pickup_type,st.drop_off_type
            FROM trips t
            JOIN routes r ON r.route_id=t.route_id
            LEFT JOIN agencies a ON a.agency_id=r.agency_id
            JOIN stop_times st ON st.trip_id=t.trip_id
            JOIN stops s ON s.stop_id=st.stop_id
            WHERE COALESCE(s.atco_code,s.stop_id) LIKE ?
            ORDER BY t.trip_id, st.stop_sequence
            ''',
            (f'{SURREY_PREFIX}%',),
        )
        trips_raw: dict[str, dict[str, Any]] = {}
        for row in rows:
            trip_id = clean(row['trip_id'])
            trip = trips_raw.setdefault(trip_id, {
                'tripId': trip_id,
                'routeId': clean(row['route_id']),
                'serviceId': clean(row['service_id']),
                'headsign': clean(row['trip_headsign']),
                'directionId': row['direction_id'],
                'operatorRef': clean(row['operator_ref']).upper(),
                'operatorName': clean(row['operator_name']),
                'routeShortName': clean(row['route_short_name']),
                'routeLongName': clean(row['route_long_name']),
                'stops': [],
            })
            trip['stops'].append({
                'atco': clean(row['atco']),
                'sequence': int(row['stop_sequence']),
                'arrivalSecs': row['arrival_secs'],
                'departureSecs': row['departure_secs'],
                'pickupType': row['pickup_type'],
                'dropOffType': row['drop_off_type'],
            })

        services: dict[str, dict[str, Any]] = {}
        for row in con.execute('SELECT * FROM services'):
            services[clean(row['service_id'])] = {
                'weekdays': [int(row[x] or 0) for x in ('monday','tuesday','wednesday','thursday','friday','saturday','sunday')],
                'startDate': clean(row['start_date']) or None,
                'endDate': clean(row['end_date']) or None,
                'exceptions': {},
            }
        for row in con.execute('SELECT service_id,service_date,exception_type FROM service_exceptions'):
            sid = clean(row['service_id'])
            services.setdefault(sid, {'weekdays':[0]*7,'startDate':None,'endDate':None,'exceptions':{}})
            services[sid]['exceptions'][clean(row['service_date'])] = int(row['exception_type'])
    finally:
        con.close()

    pattern_trips: dict[str, list[dict[str, Any]]] = defaultdict(list)
    unmatched = 0
    for trip in trips_raw.values():
        atcos = [s['atco'] for s in trip['stops']]
        pattern = pattern_lookup.get(pattern_key(trip['routeId'], trip['operatorRef'], trip['directionId'], atcos))
        if not pattern:
            unmatched += 1
            continue
        usable_stops = [s for s in trip['stops'] if s['arrivalSecs'] is not None or s['departureSecs'] is not None]
        if len(usable_stops) < 2:
            continue
        pattern_trips[pattern['patternId']].append({
            'tripId': trip['tripId'],
            'serviceId': trip['serviceId'],
            'headsign': trip['headsign'],
            'stops': usable_stops,
        })

    patterns_out: dict[str, Any] = {}
    for p in patterns:
        trips = pattern_trips.get(p['patternId'], [])
        if not trips:
            continue
        trips.sort(key=lambda t: (t['stops'][0].get('departureSecs') or t['stops'][0].get('arrivalSecs') or 10**9, t['tripId']))
        patterns_out[p['patternId']] = {
            'patternId': p['patternId'],
            'routeId': p.get('routeId'),
            'routeShortName': p.get('routeShortName'),
            'routeLongName': p.get('routeLongName'),
            'operatorRef': p.get('operatorRef'),
            'operatorName': p.get('operatorName'),
            'directionId': p.get('directionId'),
            'stopAtcos': p.get('stopAtcos'),
            'trips': trips,
        }

    payload = {
        'version': 1,
        'generatedAt': datetime.now(timezone.utc).isoformat(),
        'source': str(a.database),
        'timezone': 'Europe/London',
        'summary': {
            'patternCount': len(patterns_out),
            'tripCount': sum(len(p['trips']) for p in patterns_out.values()),
            'serviceCount': len(services),
            'unmatchedTripCount': unmatched,
        },
        'services': services,
        'patterns': patterns_out,
    }
    a.output.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    with gzip.open(a.output, 'wb', compresslevel=9) as f:
        f.write(encoded)
    print(json.dumps(payload['summary'], indent=2))
    print(f'Wrote {a.output} ({a.output.stat().st_size:,} bytes gzip)')


if __name__ == '__main__':
    main()
