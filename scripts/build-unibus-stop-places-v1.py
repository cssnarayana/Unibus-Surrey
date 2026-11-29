#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DB = Path('data/derived/surrey-gtfs.sqlite')
ROUTE_INDEX = Path('data/derived/surrey-route-index.json')
OUTPUT = Path('data/runtime/unibus-stop-places-v1.json')
SURREY_PREFIX = '400044'
SAME_NAME_MAX_M = 160.0


def args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description='Build passenger-facing Surrey stop places.')
    p.add_argument('--database', type=Path, default=DB)
    p.add_argument('--route-index', type=Path, default=ROUTE_INDEX)
    p.add_argument('--output', type=Path, default=OUTPUT)
    return p.parse_args()


def norm(value: str) -> str:
    value = value.lower().replace('&', ' and ')
    value = re.sub(r'[^a-z0-9]+', ' ', value)
    return re.sub(r'\s+', ' ', value).strip()


def distance_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6_371_000.0
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


class DSU:
    def __init__(self, keys: list[str]) -> None:
        self.parent = {k: k for k in keys}

    def find(self, x: str) -> str:
        p = self.parent[x]
        if p != x:
            self.parent[x] = self.find(p)
        return self.parent[x]

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra


def main() -> None:
    a = args()
    if not a.database.exists():
        raise SystemExit(f'Missing {a.database}')
    if not a.route_index.exists():
        raise SystemExit(f'Missing {a.route_index}')

    route_index = json.loads(a.route_index.read_text(encoding='utf-8-sig'))
    routes_by_atco: dict[str, list[dict[str, Any]]] = {
        k: list(v.get('routes') or []) for k, v in (route_index.get('stops') or {}).items()
    }

    con = sqlite3.connect(a.database)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            '''
            SELECT stop_id, stop_code, atco_code, stop_name, stop_lat, stop_lon,
                   parent_station, platform_code
            FROM stops
            WHERE COALESCE(atco_code, stop_id) LIKE ?
              AND stop_lat IS NOT NULL AND stop_lon IS NOT NULL
            ''',
            (f'{SURREY_PREFIX}%',),
        ).fetchall()
    finally:
        con.close()

    stops: dict[str, dict[str, Any]] = {}
    for row in rows:
        atco = str(row['atco_code'] or row['stop_id'] or '').strip()
        if not atco:
            continue
        name = str(row['stop_name'] or '').strip() or atco
        stops[atco] = {
            'atco': atco,
            'stopId': str(row['stop_id'] or '').strip(),
            'stopCode': str(row['stop_code'] or '').strip() or None,
            'name': name,
            'normalisedName': norm(name),
            'lat': float(row['stop_lat']),
            'lon': float(row['stop_lon']),
            'parentStation': str(row['parent_station'] or '').strip() or None,
            'platformCode': str(row['platform_code'] or '').strip() or None,
            'routes': routes_by_atco.get(atco, []),
        }

    keys = sorted(stops)
    dsu = DSU(keys)

    # Explicit GTFS parent station is the strongest grouping evidence available locally.
    parent_groups: dict[str, list[str]] = defaultdict(list)
    name_groups: dict[str, list[str]] = defaultdict(list)
    for atco, stop in stops.items():
        if stop['parentStation']:
            parent_groups[stop['parentStation']].append(atco)
        if stop['normalisedName']:
            name_groups[stop['normalisedName']].append(atco)

    for members in parent_groups.values():
        for other in members[1:]:
            dsu.union(members[0], other)

    # Otherwise, only collapse the same passenger-visible name when the *entire*
    # proposed cluster remains spatially close. Pairwise chain-linking is unsafe:
    # A can be close to B and B close to C while A and C are genuinely separate.
    for members in name_groups.values():
        if len(members) < 2:
            continue
        for i, a_atco in enumerate(members):
            for b_atco in members[i + 1:]:
                root_a, root_b = dsu.find(a_atco), dsu.find(b_atco)
                if root_a == root_b:
                    continue
                cluster_a = [key for key in keys if dsu.find(key) == root_a]
                cluster_b = [key for key in keys if dsu.find(key) == root_b]
                if all(
                    distance_m((stops[left]['lat'], stops[left]['lon']), (stops[right]['lat'], stops[right]['lon'])) <= SAME_NAME_MAX_M
                    for left in cluster_a
                    for right in cluster_b
                ):
                    dsu.union(a_atco, b_atco)

    groups: dict[str, list[str]] = defaultdict(list)
    for atco in keys:
        groups[dsu.find(atco)].append(atco)

    places: list[dict[str, Any]] = []
    by_atco: dict[str, str] = {}

    for member_atcos in groups.values():
        members = [stops[x] for x in sorted(member_atcos)]
        names = Counter(m['name'] for m in members)
        display_name = sorted(names.items(), key=lambda kv: (-kv[1], len(kv[0]), kv[0].lower()))[0][0]
        canonical = f"{norm(display_name)}|{'|'.join(member_atcos)}"
        place_id = 'SP-' + hashlib.sha1(canonical.encode('utf-8')).hexdigest()[:14]
        lat = sum(m['lat'] for m in members) / len(members)
        lon = sum(m['lon'] for m in members) / len(members)

        route_map: dict[tuple[str, str, str], dict[str, Any]] = {}
        for member in members:
            by_atco[member['atco']] = place_id
            for route in member['routes']:
                key = (
                    str(route.get('operatorRef') or ''),
                    str(route.get('routeId') or ''),
                    str(route.get('routeShortName') or ''),
                )
                route_map[key] = route

        routes = sorted(
            route_map.values(),
            key=lambda r: (
                str(r.get('operatorName') or '').lower(),
                str(r.get('routeShortName') or r.get('routeId') or '').lower(),
            ),
        )
        operators = sorted({str(r.get('operatorName') or r.get('operatorRef') or '').strip() for r in routes if str(r.get('operatorName') or r.get('operatorRef') or '').strip()})

        places.append({
            'placeId': place_id,
            'name': display_name,
            'normalisedName': norm(display_name),
            'lat': round(lat, 7),
            'lon': round(lon, 7),
            'memberAtcos': member_atcos,
            'members': [
                {
                    'atco': m['atco'],
                    'stopId': m['stopId'],
                    'stopCode': m['stopCode'],
                    'name': m['name'],
                    'lat': m['lat'],
                    'lon': m['lon'],
                    'platformCode': m['platformCode'],
                    'parentStation': m['parentStation'],
                }
                for m in members
            ],
            'routes': routes,
            'operators': operators,
        })

    places.sort(key=lambda p: (p['name'].lower(), p['placeId']))
    payload = {
        'version': 1,
        'generatedAt': datetime.now(timezone.utc).isoformat(),
        'rules': {
            'sameNameMaximumDistanceM': SAME_NAME_MAX_M,
            'parentStationGrouping': True,
            'distantSameNamesRemainSeparate': True,
        },
        'summary': {
            'stopPointCount': len(stops),
            'placeCount': len(places),
            'groupedPlaceCount': sum(1 for p in places if len(p['memberAtcos']) > 1),
            'largestPlaceMemberCount': max((len(p['memberAtcos']) for p in places), default=0),
        },
        'places': places,
        'byAtco': by_atco,
    }
    a.output.parent.mkdir(parents=True, exist_ok=True)
    a.output.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(json.dumps(payload['summary'], indent=2))
    print(f'Wrote {a.output}')


if __name__ == '__main__':
    main()
