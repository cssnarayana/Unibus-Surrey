#!/usr/bin/env python3
"""Fail-closed trust gate for the UniBus Trust & Journey master pass."""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path.cwd()
RUNTIME = ROOT / 'data' / 'runtime'
DERIVED = ROOT / 'data' / 'derived'
FARE_CACHE = ROOT / 'data' / 'downloads' / 'bods-fares'

failures: list[str] = []
checks: list[str] = []


def ok(message: str) -> None:
    checks.append(message)


def fail(message: str) -> None:
    failures.append(message)


def read_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        fail(f'Missing required runtime asset: {path}')
        return {}
    try:
        return json.loads(path.read_text(encoding='utf-8-sig'))
    except Exception as error:  # noqa: BLE001
        fail(f'Invalid JSON {path}: {error}')
        return {}


def check_stop_places() -> None:
    path = RUNTIME / 'unibus-stop-places-v1.json'
    payload = read_json(path)
    if not payload:
        return
    places = payload.get('places') or []
    by_atco = payload.get('byAtco') or {}
    summary = payload.get('summary') or {}
    if summary.get('stopPointCount') != 4923:
        fail(f"Stop Places expected 4,923 Surrey stop points; found {summary.get('stopPointCount')!r}.")
    if len(by_atco) != 4923:
        fail(f'Stop Places byAtco contains {len(by_atco):,} members rather than 4,923.')
    seen: set[str] = set()
    for place in places:
        members = place.get('memberAtcos') or []
        if not members:
            fail(f"Stop place {place.get('placeId')} has no member ATCOs.")
        for atco in members:
            if atco in seen:
                fail(f'ATCO {atco} appears in more than one passenger stop place.')
            seen.add(atco)
            if by_atco.get(atco) != place.get('placeId'):
                fail(f'ATCO {atco} does not map back to its stop place.')
    # Same-name spatial grouping may never rely on transitive chain-linking.
    # Parent-station groups are allowed to be wider because GTFS explicitly relates them.
    for place in places:
        members = place.get('members') or []
        explicit_parent = {m.get('parentStation') for m in members if m.get('parentStation')}
        if len(members) <= 1 or len(explicit_parent) == 1:
            continue
        normalised_names = {normalise_text(str(m.get('name') or '')) for m in members}
        if len(normalised_names) != 1:
            continue
        for i, left in enumerate(members):
            for right in members[i + 1:]:
                distance = haversine_m(left.get('lat'), left.get('lon'), right.get('lat'), right.get('lon'))
                if distance is not None and distance > 160.01:
                    fail(f"Stop place {place.get('placeId')} chain-links same-name members {distance:.1f}m apart.")
                    break
    if len(seen) == 4923 and len(places) > 0 and not any('Stop place' in item and 'chain-links' in item for item in failures):
        ok(f'Stop Places integrity: 4,923 stop points mapped once into {len(places):,} passenger places without unsafe same-name chain-linking.')


def check_fares() -> None:
    path = RUNTIME / 'unibus-fare-catalog-v3.json'
    payload = read_json(path)
    if not payload:
        return
    if payload.get('version') != 3:
        fail('Fare catalogue is not version 3.')
    rules = payload.get('rules') or {}
    expected_false = ('reverseMatrixAssumption', 'fuzzyRouteMatching', 'cheapestCandidateSelection')
    for key in expected_false:
        if rules.get(key) is not False:
            fail(f'Fare V3 rule {key} is not explicitly false.')
    if rules.get('passengerEligibilitySource') != 'FareTable/pricesFor/UserProfileRef only':
        fail('Fare V3 passenger eligibility source is not the strict FareTable/pricesFor/UserProfileRef rule.')
    entries = payload.get('entries') or []
    if not entries:
        fail('Fare V3 contains no usable fare entries.')
    allowed_passengers = {'adult','student','child','u16','youngPerson','senior','group'}
    for entry in entries:
        if not entry.get('fareTableId') or not entry.get('productId'):
            fail(f"Fare entry {entry.get('catalogueId')} lacks an exact FareTable/product relationship.")
            break
        passengers = set(entry.get('passengerTypes') or [])
        if not passengers or not passengers <= allowed_passengers:
            fail(f"Fare entry {entry.get('catalogueId')} has unsafe passenger classification {sorted(passengers)}.")
            break
        if not entry.get('routeCodes'):
            fail(f"Fare entry {entry.get('catalogueId')} has no published route code.")
            break
        valid_from = str(entry.get('validFrom') or '')[:10]
        valid_to = str(entry.get('validTo') or '')[:10]
        if valid_from and valid_to and valid_from > valid_to:
            fail(f"Fare entry {entry.get('catalogueId')} has inverted validity {valid_from} > {valid_to}.")
            break
    route_scope = str(rules.get('routeScope') or '')
    if 'Line/PublicCode only' not in route_scope:
        fail('Fare V3 route scope is not explicitly limited to FareTable/Tariff LineRef -> Line/PublicCode.')
    generated = parse_dt(payload.get('generatedAt'))
    dataset_index = read_json(DERIVED / 'surrey-fare-datasets.json')
    index_generated = parse_dt(dataset_index.get('generatedAt')) if dataset_index else None
    if generated and index_generated and generated < index_generated:
        fail('Fare V3 catalogue is older than the fare dataset index; rebuild it.')

    # Freshness is checked against each current BODS dataset, not merely against
    # the catalogue build time. If BODS says a publication changed after the
    # local cache file was written, passenger fares must not use that cache.
    freshness_checked = 0
    seen_dataset_ids: set[int] = set()
    for match in (dataset_index.get('matches') or []) if dataset_index else []:
        if match.get('isCurrent') is False:
            continue
        try:
            dataset_id = int(match.get('datasetId'))
        except (TypeError, ValueError):
            fail(f"Current fare dataset has invalid id {match.get('datasetId')!r}.")
            continue
        if dataset_id in seen_dataset_ids:
            continue
        seen_dataset_ids.add(dataset_id)
        remote_modified = parse_dt(match.get('modified'))
        if remote_modified is None:
            fail(f'Current BODS fare dataset {dataset_id} has no parseable modified timestamp; freshness cannot be proven.')
            continue
        cache = next((FARE_CACHE / f'{dataset_id}{suffix}' for suffix in ('.zip', '.xml') if (FARE_CACHE / f'{dataset_id}{suffix}').exists()), None)
        if cache is None:
            fail(f'Current BODS fare dataset {dataset_id} has no local cache file.')
            continue
        local_modified = datetime.fromtimestamp(cache.stat().st_mtime, tz=timezone.utc)
        if local_modified.timestamp() + 2 < remote_modified.timestamp():
            fail(f'Fare cache {cache.name} is older than BODS modified time {remote_modified.isoformat()}.')
            continue
        freshness_checked += 1

    if entries and freshness_checked == len(seen_dataset_ids) and seen_dataset_ids:
        ok(f'Fare V3 integrity: {len(entries):,} strict FareTable/product entries; {freshness_checked:,} current BODS dataset caches freshness-checked.')


def check_timetable() -> None:
    path = RUNTIME / 'unibus-timetable-v1.json.gz'
    if not path.exists():
        fail(f'Missing required runtime asset: {path}')
        return
    try:
        with gzip.open(path, 'rt', encoding='utf-8') as handle:
            timetable = json.load(handle)
    except Exception as error:  # noqa: BLE001
        fail(f'Invalid timetable gzip: {error}')
        return
    route_patterns = read_json(RUNTIME / 'surrey-route-patterns.json')
    expected = {p.get('patternId'): p for p in (route_patterns.get('patterns') or [])}
    actual = timetable.get('patterns') or {}
    mismatches = 0
    for pattern_id, pattern in actual.items():
        source = expected.get(pattern_id)
        if not source or source.get('stopAtcos') != pattern.get('stopAtcos'):
            mismatches += 1
    if mismatches:
        fail(f'Timetable has {mismatches} pattern(s) that do not exactly match the route-pattern asset.')
    missing = sorted(pattern_id for pattern_id, pattern in expected.items() if int(pattern.get('tripCount') or 0) > 0 and pattern_id not in actual)
    if missing:
        fail(f'Timetable is missing {len(missing)} published route pattern(s) with trips; first: {missing[:8]}.')
    if not actual:
        fail('Timetable contains no service patterns.')
    else:
        ok(f"Timetable integrity: {len(actual):,} exact patterns and {sum(len(p.get('trips') or []) for p in actual.values()):,} published trips indexed.")


def check_source_rules() -> None:
    fare_engine = ROOT / 'lib' / 'unibus' / 'fareEngine.ts'
    journey_engine = ROOT / 'lib' / 'unibus' / 'journeyEngine.ts'
    stop_engine = ROOT / 'lib' / 'unibus' / 'stopPlaces.ts'
    chat = ROOT / 'app' / 'api' / 'chat' / 'route.ts'
    eta = ROOT / 'app' / 'api' / 'eta' / 'route.ts'
    live_eta = ROOT / 'lib' / 'unibus' / 'liveEta.ts'
    service_calendar = ROOT / 'lib' / 'unibus' / 'serviceCalendar.ts'
    model_c = ROOT / 'lib' / 'unibus' / 'modelC.ts'
    model_c_runtime = RUNTIME / 'unibus-model-c-v1.json.gz'
    bods_parser = ROOT / 'lib' / 'bods' / 'parseSiriVm.ts'
    trusted_departures = ROOT / 'components' / 'TrustedDepartures.tsx'
    planner = ROOT / 'components' / 'JourneyTicketsPlanner.tsx'
    home = ROOT / 'app' / 'page.tsx'
    weather = ROOT / 'app' / 'api' / 'weather' / 'route.ts'
    fare_builder = ROOT / 'scripts' / 'build-unibus-fare-v3.py'
    next_config = ROOT / 'next.config.ts'
    bus_map = ROOT / 'components' / 'BusMap.tsx'

    fare_text = fare_engine.read_text(encoding='utf-8') if fare_engine.exists() else ''
    journey_text = journey_engine.read_text(encoding='utf-8') if journey_engine.exists() else ''
    stop_text = stop_engine.read_text(encoding='utf-8') if stop_engine.exists() else ''
    chat_text = chat.read_text(encoding='utf-8') if chat.exists() else ''
    eta_text = eta.read_text(encoding='utf-8') if eta.exists() else ''
    live_eta_text = live_eta.read_text(encoding='utf-8') if live_eta.exists() else ''
    service_calendar_text = service_calendar.read_text(encoding='utf-8') if service_calendar.exists() else ''
    model_c_text = model_c.read_text(encoding='utf-8') if model_c.exists() else ''
    bods_parser_text = bods_parser.read_text(encoding='utf-8') if bods_parser.exists() else ''
    trusted_departures_text = trusted_departures.read_text(encoding='utf-8') if trusted_departures.exists() else ''
    planner_text = planner.read_text(encoding='utf-8') if planner.exists() else ''
    home_text = home.read_text(encoding='utf-8') if home.exists() else ''
    weather_text = weather.read_text(encoding='utf-8') if weather.exists() else ''
    builder_text = fare_builder.read_text(encoding='utf-8') if fare_builder.exists() else ''
    next_text = next_config.read_text(encoding='utf-8') if next_config.exists() else ''
    bus_map_text = bus_map.read_text(encoding='utf-8') if bus_map.exists() else ''

    prohibited = {
        'legacy reverse matrix field': 'matrixDirection',
        'legacy fuzzy route helper': 'containsCodeToken',
        'legacy cheapest candidate wording': 'cheapest candidate',
    }
    for label, token in prohibited.items():
        if token in fare_text:
            fail(f'Fare engine still contains prohibited {label}: {token}')
    if 'pattern.routeId' in fare_text[fare_text.find('function routeMatches'):fare_text.find('function validOn')]:
        fail('Fare route matching still accepts internal routeId instead of exact public line code.')
    if 'patternId' not in journey_text or 'lastPatternId' not in journey_text:
        fail('Journey engine does not preserve exact pattern identity through search state.')
    for performance_token in ('SearchMinHeap', 'SEARCH_YIELD_EVERY', 'MAX_SEARCH_MS', 'structuralCache'):
        if performance_token not in journey_text:
            fail(f'Journey engine is missing bounded/non-blocking search control: {performance_token}.')
    if 'MIN_SAME_STOP_TRANSFER_MINS' not in journey_text:
        fail('Journey engine has no explicit same-stop transfer buffer.')
    if 'travelDate' not in journey_text or 'arrivalTravelDate' not in journey_text:
        fail('Journey scheduling does not preserve actual local travel dates for overnight GTFS service.')
    if 'resolveStopPlaceText' not in stop_text or "status: 'ambiguous'" not in stop_text:
        fail('Passenger free-text stop resolution does not fail closed on ambiguity.')
    if 'resolveStopPlaceText' not in chat_text:
        fail('Chat is not using ambiguity-safe passenger stop resolution.')
    if 'searchStopPlaces' in chat_text:
        fail('Chat still uses ranked search as though the first result were truth.')
    if '/api/eta' in chat_text:
        fail('Chat still calls an independent ETA HTTP path rather than the shared evidence engines.')
    if 'leg.schedule?.travelDate' not in chat_text:
        fail('Chat fare checks do not preserve the actual local journey travel date.')
    if 'ensureContextJourney' not in chat_text or 'sameJourneyPattern' not in chat_text:
        fail('Chat does not server-revalidate carried journey context before fare/departure follow-ups.')
    if "import { ROUTE_CONFIG }" in eta_text or "@/lib/route1" in eta_text:
        fail('ETA endpoint still depends on retired Route 1 logic.')
    if "@/lib/unibus/liveEta" not in eta_text or 'listTrustedDepartures' not in eta_text:
        fail('ETA endpoint is not using the shared strict live-ETA evidence engine.')
    required_live_eta_tokens = (
        'PIT_FRESHNESS_SECONDS = 90',
        'HIGH_SCORE_MAX = 0.3996',
        'HIGH_DISTANCE_MAX_METRES = 95.2387',
        'ORIGIN_AIMED_TOLERANCE_SECONDS = 60',
        'MODEL_C_HISTORY_WINDOW_SECONDS = 900',
        'MODEL_C_CADENCE_SECONDS = 120',
        "MODEL_C_SHADOW_MODE = process.env.UNIBUS_MODEL_C_SHADOW === '1'",
        "export type EtaMethod = 'Model C' | 'B1 current-delay persistence'",
        'getModelCPredictor()',
        'buildModelCFeatures(',
        'modelCTargetMatchesFrozenSelection(',
        "method: EtaMethod",
        "informationStatus: 'Scheduled'",
        "'B1 current-delay persistence'",
        'serviceRunsOnDate(',
        'projectToPattern(',
        'scheduleAtProjection(',
        'liveEvidence: null',
    )
    if any(token not in live_eta_text for token in required_live_eta_tokens):
        fail('Strict live-ETA engine is missing a required frozen Model C/B1/Scheduled control.')
    required_service_calendar_tokens = (
        'normaliseServiceDate(',
        'service.exceptions[date]',
        'service.weekdays[mondayIndex]',
    )
    if any(token not in service_calendar_text for token in required_service_calendar_tokens):
        fail('Shared service calendar is missing date validation, exceptions or weekday controls.')

    expected_model_sha = '41c2348858b01c0fc09dc746fe02082211a2350daba262ff7bb0dbbde3c15f44'
    expected_runtime_sha = '7a319374d786ca073d0f817a05272bdad1d3af9cc33376cdfeed62ca9e32b1f7'
    required_model_c_tokens = (
        expected_model_sha,
        expected_runtime_sha,
        'MODEL_C_FEATURE_COUNT = 34',
        "'operator'",
        "'pit_route_id'",
        "'bearing_change_previous_degrees'",
        'payload.trees.length !== 240',
        'nodeCount !== 30_000',
        'Math.fround',
    )
    if any(token not in model_c_text for token in required_model_c_tokens):
        fail('Frozen Model C runtime loader is missing an exact artifact/feature/tree guard.')
    if not model_c_runtime.exists():
        fail('Frozen Model C runtime payload is missing.')
    else:
        actual_runtime_sha = hashlib.sha256(model_c_runtime.read_bytes()).hexdigest()
        if actual_runtime_sha != expected_runtime_sha:
            fail(f'Frozen Model C runtime SHA mismatch: {actual_runtime_sha}.')
        else:
            try:
                model_payload = json.loads(gzip.decompress(model_c_runtime.read_bytes()).decode('utf-8'))
                if model_payload.get('modelId') != 'C':
                    fail('Frozen Model C runtime payload has the wrong modelId.')
                if model_payload.get('modelArtifactSha256') != expected_model_sha:
                    fail('Frozen Model C runtime payload references the wrong Stage-14 artifact.')
                if len(model_payload.get('featureNames') or []) != 34:
                    fail('Frozen Model C runtime payload does not contain 34 features.')
                if len(model_payload.get('trees') or []) != 240:
                    fail('Frozen Model C runtime payload does not contain 240 boosting trees.')
            except Exception as error:  # noqa: BLE001
                fail(f'Frozen Model C runtime payload could not be validated: {error}')
    for token in ('OriginRef', 'DestinationRef', 'OriginAimedDepartureTime'):
        if token not in bods_parser_text:
            fail(f'BODS parser is missing live journey evidence field: {token}.')
    if '/api/eta' not in trusted_departures_text or "informationStatus === 'Estimated'" not in trusted_departures_text:
        fail('Home departures are not consuming the shared Estimated/Scheduled ETA contract.')
    if '/api/eta' not in planner_text or 'Live first bus' not in planner_text:
        fail('Plan does not expose the shared live estimate for the exact first trip when proven.')
    chat_hierarchy_tokens = (
        "import { listTrustedDepartures, resolveLiveJourneyState } from '@/lib/unibus/liveEta';",
        'await resolveLiveJourneyState({vehicleKey:key})',
        'await estimateCatchability(live,location)',
        'async function nextBusReply',
        'async function nextBusAtStopReply',
        'await listTrustedDepartures({',
        "next.informationStatus === 'Estimated'",
        "next.liveEvidence.method === 'Model C'",
    )
    if any(token not in chat_text for token in chat_hierarchy_tokens):
        fail('Chat next-bus replies are not structurally using the shared Model C/B1 live-ETA hierarchy.')
    if '@/lib/route1' in home_text or 'LiveETA' in home_text or 'Senate Square' in home_text:
        fail('Home still contains Route 1/default-stop passenger assumptions.')
    if 'fetchWithDeadline' not in home_text:
        fail('Passenger Chat/weather requests do not have bounded client deadlines.')
    if 'ensureLeafletCss' in bus_map_text or 'unpkg.com/leaflet' in bus_map_text:
        fail('Map still injects external Leaflet CSS instead of using the locally bundled stylesheet.')
    for unsafe_label in ('live buses', 'buses live', 'Live services'):
        if unsafe_label in bus_map_text:
            fail(f'Vehicle map still aggregates stale/delayed observations as live: {unsafe_label}')
    if 'TrustedDepartures' not in home_text or 'no default stop assumed' not in home_text:
        fail('Home does not transparently separate location-derived stop selection from Scheduled departures.')
    shared_state_tokens = (
        'const [sharedPlanContext, setSharedPlanContext]',
        'const onPlannerContextChange = useCallback',
        'const onChatPlanContextChange = useCallback',
        'sharedContext={sharedPlanContext}',
        'onContextChange={onPlannerContextChange}',
        'sharedPlanContext={sharedPlanContext}',
        'onPlanContextChange={onChatPlanContextChange}',
        'syncChatContextToPlan',
        'onPlanContextChange({ from, to, passenger, departureAt, selectedJourney, accessibility })',
    )
    if any(token not in home_text for token in shared_state_tokens):
        fail('Plan and Chat do not write back to one shared passenger/journey client state.')
    if 'Guildford,UK' in weather_text or "set('q', 'Guildford" in weather_text:
        fail('Weather API still hard-codes Guildford as a Surrey-wide observation.')
    if 'readCoordinate' not in weather_text or "status: 'location_required'" not in weather_text:
        fail('Weather API does not fail closed when a real passenger location is absent.')
    if 'line_codes_from_scope' not in builder_text or 'fareTablesWithoutExplicitLineScope' not in builder_text:
        fail('Fare V3 builder does not require an explicit FareTable/Tariff line scope.')
    if 'singleFareTablePriceFallback' in builder_text:
        fail('Fare V3 builder still contains a single-FareTable global price fallback.')
    for retired in ('news', 'disruptions'):
        if (ROOT / 'app' / 'api' / retired / 'route.ts').exists():
            fail(f'Retired {retired} API is still present.')
    legacy_buses = ROOT / 'app' / 'api' / 'buses' / 'route.ts'
    if legacy_buses.exists() and "status: 'retired'" not in legacy_buses.read_text(encoding='utf-8'):
        fail('Legacy Route-1 /api/buses endpoint is not retired.')
    for page in ('routes/page.tsx', 'surrey-live/page.tsx', 'surrey-map/page.tsx'):
        text = (ROOT / 'app' / page).read_text(encoding='utf-8') if (ROOT / 'app' / page).exists() else ''
        if "redirect('/')" not in text:
            fail(f'Legacy passenger preview /{page.removesuffix("/page.tsx")} is still independently exposed.')
    for header in ('Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy'):
        if header not in next_text:
            fail(f'Missing security header configuration: {header}.')
    dev_routes = [
        ROOT / 'app' / 'api' / 'dev' / 'live-stagecoach-lines' / 'route.ts',
        ROOT / 'app' / 'api' / 'fares' / 'inspect' / 'route.ts',
        ROOT / 'app' / 'api' / 'fares' / 'route1' / 'route.ts',
        ROOT / 'app' / 'api' / 'route1' / 'timetable-inspect' / 'route.ts',
    ]
    for path in dev_routes:
        if path.exists() and 'blockDevelopmentOnlyRouteInProduction' not in path.read_text(encoding='utf-8'):
            fail(f'Development-only endpoint lacks production 404 guard: {path.relative_to(ROOT)}')

    if not [f for f in failures if any(token in f for token in ('Fare engine', 'Journey engine', 'Chat', 'ETA endpoint', 'Home', 'Weather', 'Fare V3 builder', 'Retired', 'Legacy', 'security header', 'Development-only'))]:
        ok('Source trust rules: shared exact-pattern Journey/Fare/Chat, strict fresh high-confidence frozen Model C ETA with validated B1 and Scheduled fallbacks, ambiguity-safe stops, location-scoped weather, legacy retirement and security guards confirmed.')


def check_runtime_freshness() -> None:
    fare = read_json(RUNTIME / 'unibus-fare-catalog-v3.json')
    if not fare:
        return
    generated = parse_dt(fare.get('generatedAt'))
    if generated is None:
        fail('Fare V3 generatedAt is invalid.')
        return
    age_hours = (datetime.now(timezone.utc) - generated).total_seconds() / 3600
    if age_hours > 24 * 14:
        fail(f'Fare V3 catalogue is {age_hours / 24:.1f} days old; freshness must be reviewed before passenger use.')
    else:
        ok(f'Fare V3 runtime freshness: generated {age_hours:.1f} hours ago.')


def normalise_text(value: str) -> str:
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9]+', ' ', value.lower().replace('&', ' and '))).strip()


def haversine_m(lat1: Any, lon1: Any, lat2: Any, lon2: Any) -> float | None:
    try:
        a_lat, a_lon, b_lat, b_lon = map(float, (lat1, lon1, lat2, lon2))
    except (TypeError, ValueError):
        return None
    radius = 6_371_000.0
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = math.radians(b_lat - a_lat), math.radians(b_lon - a_lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(h)))

def parse_dt(value: Any) -> datetime | None:
    text = str(value or '').strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def main() -> None:
    check_stop_places()
    check_fares()
    check_timetable()
    check_source_rules()
    check_runtime_freshness()
    report = {
        'status': 'PASS' if not failures else 'FAIL',
        'checkedAt': datetime.now(timezone.utc).isoformat(),
        'checks': checks,
        'failures': failures,
    }
    out = ROOT / 'data' / 'runtime' / 'unibus-trust-gate-report.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2))
    if failures:
        sys.exit(1)


if __name__ == '__main__':
    main()
