#!/usr/bin/env python3
"""Regression test for the passenger-contamination defect in Fare V3."""
from __future__ import annotations

import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).with_name('build-unibus-fare-v3.py')
spec = importlib.util.spec_from_file_location('unibus_fare_v3_builder', SCRIPT)
if spec is None or spec.loader is None:
    raise SystemExit('Could not load Fare V3 builder.')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def sample(profile_id: str, profile_name: str, product_id: str, product_name: str, valid_from: str) -> bytes:
    return f'''<PublicationDelivery xmlns="http://www.netex.org.uk/netex"><dataObjects><CompositeFrame><frames>
<ServiceFrame><lines><Line id="L1"><PublicCode>813</PublicCode></Line></lines></ServiceFrame>
<FareFrame><Tariff id="T1"><LineRef ref="L1"/><validityConditions><ValidBetween><FromDate>{valid_from}</FromDate></ValidBetween></validityConditions></Tariff>
<UserProfile id="{profile_id}"><Name>{profile_name}</Name></UserProfile>
<PreassignedFareProduct id="{product_id}"><Name>{product_name}</Name><ProductType>singleTrip</ProductType></PreassignedFareProduct>
<FareZone id="Z1"><members><ScheduledStopPointRef ref="400044AAA"/></members></FareZone>
<FareZone id="Z2"><members><ScheduledStopPointRef ref="400044BBB"/></members></FareZone>
<DistanceMatrixElement id="M1"><StartFareZoneRef ref="Z1"/><EndFareZoneRef ref="Z2"/></DistanceMatrixElement>
<FareTable id="FT1"><TariffRef ref="T1"/><pricesFor><UserProfileRef ref="{profile_id}"/></pricesFor><PreassignedFareProductRef ref="{product_id}"/><DistanceMatrixElementPrice id="DP1"><DistanceMatrixElementRef ref="M1"/><Amount>3.20</Amount></DistanceMatrixElementPrice></FareTable>
</FareFrame></frames></CompositeFrame></dataObjects></PublicationDelivery>'''.encode()


def run_case(filename: str, profile_id: str, profile_name: str, product_id: str, product_name: str, expected: str, valid_from: str) -> None:
    entries, _ = module.parse_xml(
        {'datasetId': 1, 'operatorRefs': ['TEST'], 'operatorNames': ['Test Operator'], 'datasetOperatorName': 'Test Operator', 'updatedAt': None},
        filename,
        sample(profile_id, profile_name, product_id, product_name, valid_from),
        {'400044AAA', '400044BBB'},
    )
    assert len(entries) == 1, (filename, entries)
    assert entries[0]['passengerTypes'] == [expected], (filename, entries[0]['passengerTypes'])
    assert entries[0]['productKind'] == 'single'
    assert entries[0]['validFrom'] == valid_from


# Deliberately misleading filenames prove classification does not scan global filename text.
run_case('contains_CHILD_words.xml', 'UP-ADULT', 'Adult', 'P-A', 'Adult Single', 'adult', '2025-04-30')
run_case('contains_ADULT_words.xml', 'UP-CHILD', 'Child', 'P-C', 'Child Single', 'child', '2025-04-30')
run_case('adult_everywhere.xml', 'UP-U16', 'Under 16', 'P-U', 'U16 Single', 'u16', '2026-08-05')
run_case('child_everywhere.xml', 'UP-YOUNG', '16-20 Young Person', 'P-Y', 'Young Person Single', 'youngPerson', '2026-08-05')
run_case('child_adult.xml', 'UP-STUDENT', 'Student', 'P-S', 'Student Single', 'student', '2026-08-05')
print('Fare V3 parser regression: PASS')

# A Line merely existing elsewhere in the file must not scope a FareTable.
xml_without_line_scope = sample('UP-A2', 'Adult', 'P-A2', 'Adult Single', '2026-08-05').replace(b'<LineRef ref="L1"/>', b'')
entries, counts = module.parse_xml(
    {'datasetId': 2, 'operatorRefs': ['TEST'], 'operatorNames': ['Test Operator'], 'datasetOperatorName': 'Test Operator', 'updatedAt': None},
    'one_line_but_unscoped.xml', xml_without_line_scope, {'400044AAA', '400044BBB'},
)
assert entries == [], entries
assert counts['fareTablesWithoutExplicitLineScope'] == 1

# A matrix price elsewhere in the same XML must not be borrowed by a FareTable.
xml_unlinked_price = sample('UP-A3', 'Adult', 'P-A3', 'Adult Single', '2026-08-05')
xml_unlinked_price = xml_unlinked_price.replace(
    b'<FareTable id="FT1"><TariffRef ref="T1"/><pricesFor>',
    b'<DistanceMatrixElementPrice id="DP1"><DistanceMatrixElementRef ref="M1"/><Amount>3.20</Amount></DistanceMatrixElementPrice><FareTable id="FT1"><TariffRef ref="T1"/><pricesFor>',
).replace(
    b'<PreassignedFareProductRef ref="P-A3"/><DistanceMatrixElementPrice id="DP1"><DistanceMatrixElementRef ref="M1"/><Amount>3.20</Amount></DistanceMatrixElementPrice></FareTable>',
    b'<PreassignedFareProductRef ref="P-A3"/></FareTable>',
)
entries, counts = module.parse_xml(
    {'datasetId': 3, 'operatorRefs': ['TEST'], 'operatorNames': ['Test Operator'], 'datasetOperatorName': 'Test Operator', 'updatedAt': None},
    'unlinked_price.xml', xml_unlinked_price, {'400044AAA', '400044BBB'},
)
assert entries == [], entries
assert counts['fareTablesWithoutLinkedPrices'] == 1
print('Fare V3 strict scope regression: PASS')
