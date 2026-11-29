import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const baseUrl =
  process.argv.find((value) => value.startsWith('--base-url='))?.slice('--base-url='.length) ??
  'http://127.0.0.1:3210';

const knownStops = [
  '40004412042B',
  '40004407470A',
  '40004407985C',
];

const stopPlaces = JSON.parse(
  await readFile(
    new URL('../data/runtime/unibus-stop-places-v1.json', import.meta.url),
    'utf8',
  ),
);

const timetable = JSON.parse(
  gunzipSync(
    await readFile(
      new URL('../data/runtime/unibus-timetable-v1.json.gz', import.meta.url),
    ),
  ).toString('utf8'),
);

let liveDeparture = null;

for (const stop of knownStops) {
  const query = new URLSearchParams({
    stop,
    limit: '8',
    departureAt: new Date().toISOString(),
  });
  const response = await fetch(`${baseUrl}/api/eta?${query}`);
  assert(response.ok, `ETA request failed for ${stop}: ${response.status}`);
  const payload = await response.json();
  liveDeparture = payload.departures?.find(
    (departure) =>
      departure.informationStatus === 'Estimated' &&
      departure.liveEvidence?.journeyId &&
      departure.liveEvidence?.vehicleKey,
  ) ?? null;
  if (liveDeparture) break;
}

assert(liveDeparture, 'No current Estimated departure was available to exercise the canonical journey contract.');

const placeId = stopPlaces.byAtco[liveDeparture.atco];
const place = stopPlaces.places.find((candidate) => candidate.placeId === placeId);
const member = place?.members.find((candidate) => candidate.atco === liveDeparture.atco);
assert(member, 'Could not resolve coordinates for the live departure stop.');

const catchResponse = await fetch(`${baseUrl}/api/catchability`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    journey: {
      vehicleKey: liveDeparture.liveEvidence.vehicleKey,
    },
    user: {
      lat: member.lat,
      lng: member.lon,
      currentStopAtco: liveDeparture.atco,
      accuracyM: 10,
      recordedAt: new Date().toISOString(),
    },
  }),
});
const catchPayload = await catchResponse.json();
assert(catchResponse.ok, `Catch-It rejected a verified ETA vehicle: ${catchResponse.status} ${JSON.stringify(catchPayload)}`);
assert(catchPayload.status === 'ready', 'Catch-It did not produce a verified-trip result.');
assert(
  catchPayload.journeyId === liveDeparture.liveEvidence.journeyId,
  'ETA and Catch-It did not resolve the same canonical journeyId.',
);
assert(catchPayload.routeEvidence?.confidence === 'high', 'Catch-It weakened canonical high-confidence evidence.');
assert(catchPayload.routeEvidence?.tripId === liveDeparture.tripId, 'Catch-It changed the exact trip identity.');
assert(catchPayload.routeEvidence?.serviceDate === liveDeparture.serviceDate, 'Catch-It changed the service date.');

const legacyResponse = await fetch(`${baseUrl}/api/catchability`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    vehicle: {
      vehicleKey: liveDeparture.liveEvidence.vehicleKey,
      latitude: member.lat,
      longitude: member.lon,
    },
    user: {
      lat: member.lat,
      lng: member.lon,
    },
  }),
});
assert(legacyResponse.status === 400, 'Catch-It still accepted the retired client-supplied vehicle snapshot contract.');

const pattern = timetable.patterns[liveDeparture.patternId];
const trip = pattern?.trips.find((candidate) => candidate.tripId === liveDeparture.tripId);
assert(pattern && trip && trip.stops.length >= 2, 'Could not resolve the exact timetable trip for Get-Off.');

const boardAtco = trip.stops[0].atco;
const alightAtco = trip.stops.at(-1).atco;
const alertQuery = new URLSearchParams({
  patternId: liveDeparture.patternId,
  tripId: liveDeparture.tripId,
  serviceDate: liveDeparture.serviceDate,
  boardAtco,
  alightAtco,
});
const alertResponse = await fetch(`${baseUrl}/api/get-off-alert?${alertQuery}`);
const alertPayload = await alertResponse.json();
assert(alertResponse.ok, `Get-Off rejected an exact published trip: ${alertResponse.status} ${JSON.stringify(alertPayload)}`);
assert(alertPayload.journey?.tripId === liveDeparture.tripId, 'Get-Off changed the exact trip identity.');
assert(alertPayload.journey?.serviceDate === liveDeparture.serviceDate, 'Get-Off changed the exact service date.');
assert(alertPayload.journey?.boardAtco === boardAtco, 'Get-Off changed the boarding stop.');
assert(alertPayload.journey?.alightAtco === alightAtco, 'Get-Off changed the alighting stop.');

const reverseQuery = new URLSearchParams({
  patternId: liveDeparture.patternId,
  tripId: liveDeparture.tripId,
  serviceDate: liveDeparture.serviceDate,
  boardAtco: alightAtco,
  alightAtco: boardAtco,
});
const reverseResponse = await fetch(`${baseUrl}/api/get-off-alert?${reverseQuery}`);
assert(reverseResponse.status === 404, 'Get-Off accepted a reverse or already-passed ride sequence.');

console.log(JSON.stringify({
  status: 'PASS',
  journeyId: catchPayload.journeyId,
  checks: [
    'ETA and Catch-It share one canonical journeyId',
    'Catch-It rejects client-supplied vehicle snapshots',
    'Get-Off requires exact trip, service date, boarding and alighting identity',
    'Get-Off rejects reverse travel',
  ],
}, null, 2));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
