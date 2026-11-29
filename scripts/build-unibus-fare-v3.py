#!/usr/bin/env python3
"""Build UniBus Fare Engine V3 from current BODS NeTEx fare datasets.

Trust rules implemented here:
- passenger eligibility comes only from FareTable/pricesFor/UserProfileRef;
- FareTable -> PreassignedFareProduct relationships are explicit;
- Tariff/FareTable validity is retained and later enforced by the API;
- forward matrix direction only;
- no route-name fuzzing or cheapest-candidate selection is performed here;
- stale cached datasets are rejected when metadata says the publication changed.

Inputs expected in the existing UniBus project:
- .env.local (optional if the local cache is provably current)
- data/derived/surrey-fare-datasets.json
- data/derived/surrey-route-index.json
- data/downloads/bods-fares/<dataset id>.zip|xml

Output:
- data/runtime/unibus-fare-catalog-v3.json
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import urllib.parse
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable
from xml.etree import ElementTree as ET

ENV_FILE = Path('.env.local')
DATASET_INDEX = Path('data/derived/surrey-fare-datasets.json')
ROUTE_INDEX = Path('data/derived/surrey-route-index.json')
CACHE = Path('data/downloads/bods-fares')
OUTPUT = Path('data/runtime/unibus-fare-catalog-v3.json')
BODS_DATASET_URL = 'https://data.bus-data.dft.gov.uk/api/v1/fares/dataset/{dataset_id}/'
TIMEOUT = 120


def args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description='Build strict UniBus Fare V3 catalogue.')
    p.add_argument('--output', type=Path, default=OUTPUT)
    p.add_argument('--refresh-stale', action='store_true', help='Refresh a stale cache when a BODS API key is available.')
    p.add_argument('--max-datasets', type=int, default=0, help='Testing only; zero means all matched current datasets.')
    return p.parse_args()


def clean(value: Any) -> str:
    return str(value or '').strip()


def local_name(tag: str) -> str:
    return tag.rsplit('}', 1)[-1]


def elements(root: ET.Element, names: set[str]) -> Iterable[ET.Element]:
    for element in root.iter():
        if local_name(element.tag) in names:
            yield element


def child_text(element: ET.Element, names: set[str]) -> str | None:
    for child in element.iter():
        if local_name(child.tag) in names:
            value = clean(child.text)
            if value:
                return value
    return None


def child_refs(element: ET.Element, names: set[str]) -> list[str]:
    result: list[str] = []
    for child in element.iter():
        if local_name(child.tag) in names:
            value = clean(child.attrib.get('ref'))
            if value and value not in result:
                result.append(value)
    return result


def aliases(value: str) -> set[str]:
    value = clean(value)
    out = {value}
    if '#' in value:
        out.add(value.rsplit('#', 1)[-1])
    if ':' in value:
        out.add(value.rsplit(':', 1)[-1])
    return {x for x in out if x}


def ref_keys(value: str) -> set[str]:
    value = clean(value)
    out = set(aliases(value))
    for first, second in re.findall(r'@(\d+)@(\d+)', value):
        out.add(f'{first}@{second}')
        out.add(first)
    match = re.search(r'Distance@([^+@"\'<>\s]+(?:@\d+)?)', value, re.I)
    if match:
        out.add(match.group(1))
    return {x for x in out if x}


def normalise_atco(value: str) -> str:
    value = re.sub(r'^atco:', '', clean(value), flags=re.I)
    return value.split('#')[-1].strip()


def normalise_code(value: str) -> str:
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9]+', ' ', clean(value).lower())).strip()


def classify_passenger(text: str) -> str | None:
    text = normalise_code(text)
    if not text:
        return None
    if re.search(r'\b(under 16|u16|under sixteen)\b', text):
        return 'u16'
    if re.search(r'\b(16 20|young person|young adult)\b', text):
        return 'youngPerson'
    if re.search(r'\b(student|scholar)\b', text):
        return 'student'
    if re.search(r'\b(child|children|junior)\b', text):
        return 'child'
    if re.search(r'\b(senior|concession|elderly|older person)\b', text):
        return 'senior'
    if re.search(r'\b(group|family)\b', text):
        return 'group'
    if re.search(r'\b(adult|standard)\b', text):
        return 'adult'
    return None


def classify_product(text: str) -> str:
    text = normalise_code(text)
    if re.search(r'\b(open return|openreturn)\b', text):
        return 'openReturn'
    if re.search(r'\b(return|day return|rtn)\b', text):
        return 'return'
    if re.search(r'\b(day|daily|24 hour|day ticket)\b', text):
        return 'day'
    if re.search(r'\b(week|weekly|7 day)\b', text):
        return 'weekly'
    if re.search(r'\b(month|monthly|28 day|30 day)\b', text):
        return 'monthly'
    if re.search(r'\b(group|family)\b', text):
        return 'group'
    if re.search(r'\b(period|season)\b', text):
        return 'period'
    if re.search(r'\b(single|one way|oneway|single trip)\b', text):
        return 'single'
    return 'unknown'


def parse_datetime(value: Any) -> datetime | None:
    text = clean(value)
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except ValueError:
        # BODS metadata sometimes provides plain YYYY-MM-DD.
        try:
            return datetime.strptime(text[:10], '%Y-%m-%d').replace(tzinfo=timezone.utc)
        except ValueError:
            return None


def iso_date(value: str | None) -> str | None:
    if not value:
        return None
    return value[:10]


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise SystemExit(f'Missing required file: {path}')
    return json.loads(path.read_text(encoding='utf-8-sig'))


def api_key() -> str | None:
    if not ENV_FILE.exists():
        return None
    result = None
    for raw in ENV_FILE.read_text(encoding='utf-8').splitlines():
        if '=' not in raw or raw.lstrip().startswith('#'):
            continue
        name, value = raw.split('=', 1)
        if name.strip() in {'BODS_API_KEY', 'BODS_KEY'}:
            value = value.strip().strip('"').strip("'")
            if value and value not in {'your_bods_api_key_here', 'PASTE_REAL_KEY_HERE', 'PASTE_YOUR_REAL_KEY_HERE'}:
                result = value
    return result


def current_dataset_records() -> list[dict[str, Any]]:
    payload = load_json(DATASET_INDEX)
    grouped: dict[int, dict[str, Any]] = {}
    for match in payload.get('matches', []):
        if match.get('isCurrent') is False:
            continue
        dataset_id = int(match.get('datasetId'))
        rec = grouped.setdefault(dataset_id, {
            'datasetId': dataset_id,
            'datasetOperatorName': clean(match.get('datasetOperatorName')),
            'operatorRefs': set(),
            'operatorNames': set(),
            'downloadUrl': clean(match.get('downloadUrl') or match.get('url')),
            'updatedAt': clean(match.get('modified') or match.get('updatedAt') or match.get('lastUpdated') or match.get('publishedAt')) or None,
        })
        if clean(match.get('surreyOperatorRef')):
            rec['operatorRefs'].add(clean(match.get('surreyOperatorRef')).upper())
        if clean(match.get('surreyOperatorName')):
            rec['operatorNames'].add(clean(match.get('surreyOperatorName')))
        for field in ('modified', 'updatedAt', 'lastUpdated', 'publishedAt'):
            candidate = clean(match.get(field))
            if candidate and (not rec['updatedAt'] or (parse_datetime(candidate) or datetime.min.replace(tzinfo=timezone.utc)) > (parse_datetime(rec['updatedAt']) or datetime.min.replace(tzinfo=timezone.utc))):
                rec['updatedAt'] = candidate
        if not rec['downloadUrl']:
            rec['downloadUrl'] = clean(match.get('downloadUrl') or match.get('url'))
    result = []
    for rec in grouped.values():
        rec['operatorRefs'] = sorted(rec['operatorRefs'])
        rec['operatorNames'] = sorted(rec['operatorNames'])
        result.append(rec)
    return sorted(result, key=lambda x: x['datasetId'])


def cache_file(dataset_id: int) -> Path | None:
    for suffix in ('.zip', '.xml'):
        path = CACHE / f'{dataset_id}{suffix}'
        if path.exists():
            return path
    return None


def cache_is_stale(path: Path, dataset: dict[str, Any]) -> bool:
    remote = parse_datetime(dataset.get('updatedAt'))
    if remote is None:
        return False
    local = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
    # Give filesystem/metadata precision a small tolerance.
    return local.timestamp() + 2 < remote.timestamp()


def fetch_dataset(dataset: dict[str, Any], key: str) -> Path:
    dataset_id = int(dataset['datasetId'])
    url = clean(dataset.get('downloadUrl'))
    if not url:
        meta_url = BODS_DATASET_URL.format(dataset_id=dataset_id)
        query = urllib.parse.urlencode({'api_key': key})
        request = urllib.request.Request(f'{meta_url}?{query}', headers={'Accept': 'application/json', 'User-Agent': 'unibus-fare-v3/1.0'})
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            metadata = json.load(response)
        url = clean(metadata.get('url') or metadata.get('downloadUrl'))
    if not url:
        raise RuntimeError(f'Dataset {dataset_id} has no download URL.')
    separator = '&' if '?' in url else '?'
    download_url = f'{url}{separator}{urllib.parse.urlencode({"api_key": key})}' if 'api_key=' not in url else url
    request = urllib.request.Request(download_url, headers={'Accept': '*/*', 'User-Agent': 'unibus-fare-v3/1.0'})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        data = response.read()
    CACHE.mkdir(parents=True, exist_ok=True)
    suffix = '.zip' if data.startswith(b'PK\x03\x04') else '.xml'
    destination = CACHE / f'{dataset_id}{suffix}'
    for old_suffix in ('.zip', '.xml'):
        old = CACHE / f'{dataset_id}{old_suffix}'
        if old != destination and old.exists():
            old.unlink()
    destination.write_bytes(data)
    return destination


def iter_xml(path: Path):
    data = path.read_bytes()
    if data.startswith(b'PK\x03\x04'):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.infolist():
                if not member.is_dir() and member.filename.lower().endswith('.xml'):
                    yield member.filename, archive.read(member)
    else:
        yield path.name, data


def element_index(root: ET.Element, names: set[str]) -> dict[str, ET.Element]:
    out: dict[str, ET.Element] = {}
    for element in elements(root, names):
        element_id = clean(element.attrib.get('id'))
        for key in aliases(element_id):
            out.setdefault(key, element)
    return out


def resolve_index(index: dict[str, Any], ref: str) -> Any | None:
    for key in aliases(ref):
        if key in index:
            return index[key]
    return None


def validity(element: ET.Element | None) -> tuple[str | None, str | None]:
    if element is None:
        return None, None
    start = child_text(element, {'FromDate', 'FromDateTime', 'StartDate'})
    end = child_text(element, {'ToDate', 'ToDateTime', 'EndDate'})
    return iso_date(start), iso_date(end)


def combine_validities(values: list[tuple[str | None, str | None]]) -> tuple[str | None, str | None]:
    starts = [x[0] for x in values if x[0]]
    ends = [x[1] for x in values if x[1]]
    return (max(starts) if starts else None, min(ends) if ends else None)


def parse_matrix_ref(value: str) -> tuple[str, str] | None:
    marker = re.search(r'Distance@(.+)', value, re.I)
    if not marker:
        return None
    pieces = marker.group(1).split('+', 1)
    if len(pieces) != 2:
        return None
    start = re.split(r'@trip|@pass|["\'<>\s]', pieces[0], maxsplit=1, flags=re.I)[0]
    end = re.split(r'@trip|@pass|["\'<>\s]', pieces[1], maxsplit=1, flags=re.I)[0]
    if not start or not end:
        return None
    sm = re.match(r'^(\d+@\d+)', start)
    em = re.match(r'^(\d+@\d+)', end)
    return (sm.group(1) if sm else start, em.group(1) if em else end)


def extract_prices(root: ET.Element, zone_key_to_stops: dict[str, set[str]]) -> tuple[dict[str, dict[str, Any]], dict[str, list[str]]]:
    matrix_elements: dict[str, tuple[str, str]] = {}
    for matrix in elements(root, {'DistanceMatrixElement'}):
        matrix_id = clean(matrix.attrib.get('id'))
        starts = child_refs(matrix, {'StartTariffZoneRef', 'StartFareZoneRef', 'StartGeographicalIntervalRef'})
        ends = child_refs(matrix, {'EndTariffZoneRef', 'EndFareZoneRef', 'EndGeographicalIntervalRef'})
        if matrix_id and starts and ends:
            for key in aliases(matrix_id):
                matrix_elements[key] = (starts[0], ends[0])

    amounts: dict[str, tuple[float, str]] = {}
    for price in elements(root, {'GeographicalIntervalPrice', 'FareStructureElementPrice', 'PriceGroup'}):
        amount_text = child_text(price, {'Amount'})
        try:
            amount = round(float(amount_text or ''), 2)
        except ValueError:
            continue
        if amount <= 0:
            continue
        for key in aliases(clean(price.attrib.get('id'))):
            amounts[key] = (amount, local_name(price.tag))

    prices_by_id: dict[str, dict[str, Any]] = {}
    table_refs_by_price: dict[str, list[str]] = defaultdict(list)
    for price in elements(root, {'DistanceMatrixElementPrice'}):
        amount: float | None = None
        amount_source = 'DistanceMatrixElementPrice'
        direct = child_text(price, {'Amount'})
        if direct:
            try:
                parsed = round(float(direct), 2)
                amount = parsed if parsed > 0 else None
            except ValueError:
                pass
        if amount is None:
            for ref in child_refs(price, {'GeographicalIntervalPriceRef', 'FareStructureElementPriceRef', 'PriceGroupRef', 'PriceableObjectRef'}):
                resolved = resolve_index(amounts, ref)
                if resolved:
                    amount, amount_source = resolved
                    break
        if amount is None:
            continue
        matrix_ref = (child_refs(price, {'DistanceMatrixElementRef'}) or [None])[0]
        pair = resolve_index(matrix_elements, matrix_ref or '') if matrix_ref else None
        if pair is None and matrix_ref:
            pair = parse_matrix_ref(matrix_ref)
        if pair is None:
            pair = parse_matrix_ref(clean(price.attrib.get('id')))
        if pair is None:
            continue
        raw_start, raw_end = pair
        start = next((key for key in ref_keys(raw_start) if key in zone_key_to_stops), None)
        end = next((key for key in ref_keys(raw_end) if key in zone_key_to_stops), None)
        if not start or not end:
            continue
        price_id = clean(price.attrib.get('id'))
        record = {'startZone': start, 'endZone': end, 'amount': amount, 'amountSource': amount_source}
        for key in aliases(price_id):
            prices_by_id[key] = record
        # Some publishers do not give stable ids. Preserve a synthetic key so a table containing the node can still use it.
        if not price_id:
            synthetic = hashlib.sha1(ET.tostring(price, encoding='utf-8')).hexdigest()[:16]
            prices_by_id[synthetic] = record
    return prices_by_id, table_refs_by_price


def table_profile_refs(table: ET.Element) -> list[str]:
    refs: list[str] = []
    for node in table.iter():
        if local_name(node.tag).lower() != 'pricesfor':
            continue
        for child in node.iter():
            if local_name(child.tag) == 'UserProfileRef':
                ref = clean(child.attrib.get('ref'))
                if ref and ref not in refs:
                    refs.append(ref)
    return refs


def table_price_records(table: ET.Element, all_prices: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    seen: set[tuple[str, str, float]] = set()

    for node in table.iter():
        if local_name(node.tag) == 'DistanceMatrixElementPrice':
            node_id = clean(node.attrib.get('id'))
            record = resolve_index(all_prices, node_id)
            if record:
                key = (record['startZone'], record['endZone'], record['amount'])
                if key not in seen:
                    seen.add(key)
                    records.append(record)

    for ref in child_refs(table, {'DistanceMatrixElementPriceRef'}):
        record = resolve_index(all_prices, ref)
        if record:
            key = (record['startZone'], record['endZone'], record['amount'])
            if key not in seen:
                seen.add(key)
                records.append(record)

    return records


def line_codes_from_scope(scope: ET.Element | None, lines: dict[str, ET.Element]) -> set[str]:
    """Return line codes only when the fare scope explicitly references a Line.

    A Line existing elsewhere in the same XML file is not enough evidence that a
    particular FareTable applies to it. This deliberately sacrifices coverage
    rather than attaching a published price to the wrong public service.
    """
    if scope is None:
        return set()
    refs: list[str] = []
    for node in scope.iter():
        if local_name(node.tag) == 'LineRef':
            ref = clean(node.attrib.get('ref'))
            if ref and ref not in refs:
                refs.append(ref)
    codes: set[str] = set()
    for ref in refs:
        line = resolve_index(lines, ref)
        if line is None:
            continue
        # Passenger fares are scoped only by the publisher's public line code.
        # PrivateCode and descriptive Name are intentionally not substitutes: they
        # may be internal identifiers or labels shared by unrelated services.
        value = child_text(line, {'PublicCode'})
        if value:
            codes.add(value)
    return codes


def parse_xml(dataset: dict[str, Any], filename: str, xml_bytes: bytes, surrey_atcos: set[str]) -> tuple[list[dict[str, Any]], Counter]:
    counters: Counter = Counter()
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        counters['xmlParseFailure'] += 1
        return [], counters

    lines = element_index(root, {'Line'})
    profiles = element_index(root, {'UserProfile'})
    products = element_index(root, {'PreassignedFareProduct'})
    tariffs = element_index(root, {'Tariff'})

    zone_key_to_stops: dict[str, set[str]] = defaultdict(set)
    for zone in elements(root, {'FareZone', 'TariffZone'}):
        zone_id = clean(zone.attrib.get('id'))
        if not zone_id:
            continue
        stops: set[str] = set()
        for ref in child_refs(zone, {'ScheduledStopPointRef', 'StopPlaceRef', 'QuayRef'}):
            atco = normalise_atco(ref)
            if atco in surrey_atcos:
                stops.add(atco)
        if stops:
            for key in ref_keys(zone_id):
                zone_key_to_stops[key].update(stops)
    if not zone_key_to_stops:
        counters['noSurreyZones'] += 1
        return [], counters

    all_prices, _ = extract_prices(root, zone_key_to_stops)
    if not all_prices:
        counters['noMatrixPrices'] += 1
        return [], counters

    stop_zones: dict[str, set[str]] = defaultdict(set)
    for zone_key, stops in zone_key_to_stops.items():
        for atco in stops:
            stop_zones[atco].add(zone_key)

    entries: list[dict[str, Any]] = []
    tables = list(elements(root, {'FareTable'}))
    counters['fareTablesSeen'] += len(tables)

    for table in tables:
        table_id = clean(table.attrib.get('id'))
        profile_refs = table_profile_refs(table)
        if not profile_refs:
            counters['fareTablesWithoutPricesForProfile'] += 1
            continue

        passengers: set[str] = set()
        unresolved_profiles = 0
        for ref in profile_refs:
            profile = resolve_index(profiles, ref)
            if profile is None:
                unresolved_profiles += 1
                continue
            label = ' '.join(filter(None, [
                clean(profile.attrib.get('id')),
                child_text(profile, {'Name'}),
                child_text(profile, {'Description'}),
                child_text(profile, {'UserType'}),
            ]))
            passenger = classify_passenger(label)
            if passenger:
                passengers.add(passenger)
        if unresolved_profiles:
            counters['unresolvedUserProfileRefs'] += unresolved_profiles
        if not passengers:
            counters['fareTablesWithoutClassifiableProfile'] += 1
            continue

        product_refs = child_refs(table, {'PreassignedFareProductRef'})
        if not product_refs:
            counters['fareTablesWithoutProductRef'] += 1
            continue

        prices = table_price_records(table, all_prices)
        if not prices:
            # No file-global or single-table price fallback: a fare is usable only
            # when the price is explicitly inside, or referenced by, this FareTable.
            counters['fareTablesWithoutLinkedPrices'] += 1
            continue

        tariff_refs = child_refs(table, {'TariffRef'})
        tariff_elements = [resolve_index(tariffs, ref) for ref in tariff_refs]
        route_codes = line_codes_from_scope(table, lines)
        for tariff in tariff_elements:
            route_codes.update(line_codes_from_scope(tariff, lines))
        if not route_codes:
            counters['fareTablesWithoutExplicitLineScope'] += 1
            continue

        base_validity_parts = [validity(table)]
        base_validity_parts.extend(validity(tariff) for tariff in tariff_elements)

        for product_ref in product_refs:
            product = resolve_index(products, product_ref)
            if product is None:
                counters['unresolvedProductRefs'] += 1
                continue
            product_id = clean(product.attrib.get('id')) or product_ref
            product_name = child_text(product, {'Name'}) or child_text(product, {'Description'}) or product_id
            product_kind = classify_product(' '.join(filter(None, [product_name, child_text(product, {'ProductType'}), child_text(product, {'Description'})])))
            if product_kind == 'unknown':
                counters['unknownProductKind'] += 1
            valid_from, valid_to = combine_validities([*base_validity_parts, validity(product)])
            if valid_from and valid_to and valid_from > valid_to:
                counters['invalidCombinedValidity'] += 1
                continue

            digest_source = '|'.join([str(dataset['datasetId']), filename, table_id, product_id, ','.join(sorted(passengers))])
            catalogue_id = f"{dataset['datasetId']}:{hashlib.sha1(digest_source.encode('utf-8')).hexdigest()[:14]}"
            entries.append({
                'catalogueId': catalogue_id,
                'datasetId': int(dataset['datasetId']),
                'datasetUpdatedAt': dataset.get('updatedAt'),
                'operatorRefs': dataset.get('operatorRefs') or [],
                'operatorNames': dataset.get('operatorNames') or [],
                'datasetOperatorName': dataset.get('datasetOperatorName') or '',
                'file': filename,
                'routeCodes': sorted(route_codes),
                'fareTableId': table_id,
                'tariffIds': tariff_refs,
                'passengerTypes': sorted(passengers),
                'productKind': product_kind,
                'productId': product_id,
                'productName': product_name,
                'validFrom': valid_from,
                'validTo': valid_to,
                'stopZones': {atco: sorted(zones) for atco, zones in sorted(stop_zones.items())},
                'prices': sorted(prices, key=lambda p: (p['startZone'], p['endZone'], p['amount'])),
            })
            counters['entriesBuilt'] += 1
    return entries, counters


def main() -> None:
    a = args()
    route_index = load_json(ROUTE_INDEX)
    surrey_atcos = set((route_index.get('stops') or {}).keys())
    if not surrey_atcos:
        raise SystemExit('Surrey route index has no stops.')

    datasets = current_dataset_records()
    if a.max_datasets > 0:
        datasets = datasets[:a.max_datasets]
    key = api_key()
    stale_rejected = False
    entries: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    counters: Counter = Counter()

    for dataset in datasets:
        dataset_id = int(dataset['datasetId'])
        path = cache_file(dataset_id)
        stale = path is not None and cache_is_stale(path, dataset)
        if path is None or stale:
            if key and (path is None or a.refresh_stale):
                try:
                    path = fetch_dataset(dataset, key)
                    stale = False
                except Exception as error:  # noqa: BLE001
                    failures.append({'datasetId': dataset_id, 'stage': 'download', 'error': str(error)})
                    counters['downloadFailures'] += 1
                    continue
            elif stale:
                stale_rejected = True
                raise SystemExit(
                    f'Refusing stale BODS fare cache for dataset {dataset_id}. '
                    'The dataset metadata is newer than the local cached copy and no refresh was permitted. '
                    'Provide BODS_API_KEY/BODS_KEY and rerun with --refresh-stale.'
                )
            else:
                failures.append({'datasetId': dataset_id, 'stage': 'cache', 'error': 'No local fare dataset and no usable BODS key.'})
                counters['missingCache'] += 1
                continue

        assert path is not None
        counters['datasetsProcessed'] += 1
        try:
            for filename, xml_bytes in iter_xml(path):
                counters['xmlFilesParsed'] += 1
                parsed, local_counts = parse_xml(dataset, filename, xml_bytes, surrey_atcos)
                counters.update(local_counts)
                entries.extend(parsed)
        except Exception as error:  # noqa: BLE001
            failures.append({'datasetId': dataset_id, 'stage': 'parse', 'error': str(error)})
            counters['datasetParseFailures'] += 1

    # Exact duplicates can arise when NeTEx aliases resolve to the same FareTable/product.
    unique: dict[str, dict[str, Any]] = {}
    for entry in entries:
        unique[entry['catalogueId']] = entry
    entries = sorted(unique.values(), key=lambda e: (e['operatorNames'][0].lower() if e['operatorNames'] else '', e['datasetId'], e['file'], e['fareTableId'], e['productId']))

    passenger_counts = Counter(p for entry in entries for p in entry['passengerTypes'])
    product_counts = Counter(entry['productKind'] for entry in entries)
    payload = {
        'version': 3,
        'generatedAt': datetime.now(timezone.utc).isoformat(),
        'sourceFreshness': {
            'checkedAt': datetime.now(timezone.utc).isoformat(),
            'datasetIndexGeneratedAt': load_json(DATASET_INDEX).get('generatedAt'),
            'staleCacheRejected': stale_rejected,
        },
        'rules': {
            'passengerEligibilitySource': 'FareTable/pricesFor/UserProfileRef only',
            'productRelationship': 'FareTable/PreassignedFareProductRef',
            'routeScope': 'FareTable/Tariff -> LineRef -> Line/PublicCode only',
            'reverseMatrixAssumption': False,
            'fuzzyRouteMatching': False,
            'cheapestCandidateSelection': False,
        },
        'summary': {
            **dict(counters),
            'entryCount': len(entries),
            'operatorCount': len({ref for entry in entries for ref in entry['operatorRefs']}),
            'passengerAdultEntries': passenger_counts['adult'],
            'passengerStudentEntries': passenger_counts['student'],
            'passengerChildEntries': passenger_counts['child'],
            'passengerU16Entries': passenger_counts['u16'],
            'passengerYoungPersonEntries': passenger_counts['youngPerson'],
            'singleEntries': product_counts['single'],
            'returnEntries': product_counts['return'] + product_counts['openReturn'],
            'dayEntries': product_counts['day'],
            'periodEntries': product_counts['weekly'] + product_counts['monthly'] + product_counts['period'],
            'groupEntries': product_counts['group'],
            'failureCount': len(failures),
        },
        'entries': entries,
        'failures': failures,
    }
    a.output.parent.mkdir(parents=True, exist_ok=True)
    a.output.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(json.dumps(payload['summary'], indent=2, sort_keys=True))
    print(f'Wrote {a.output}')


if __name__ == '__main__':
    main()
