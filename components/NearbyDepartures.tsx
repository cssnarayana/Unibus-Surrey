'use client';

import { useEffect, useState } from 'react';
import { browsingLocation, type PassengerLocationState } from '@/lib/geo/passengerLocation';
import { fetchWithDeadline } from '@/lib/clientFetch';
import SurreyStopPicker from '@/components/SurreyStopPicker';
import TrustedDepartures from '@/components/TrustedDepartures';
import CatchabilityCard from '@/components/CatchabilityCard';
import type { SelectedLiveVehicle } from '@/components/BusMap';

type NearbyStop = { stopId: string; name: string; label?: string; lat?: number; lon?: number; distanceM?: number; services?: Array<{ operatorRef: string; lineRef: string }> };
export default function NearbyDepartures({ locationState, operatorRef, lineRef, vehicle, currentStopAtco }: {
  locationState: PassengerLocationState; operatorRef: string; lineRef: string;
  vehicle: SelectedLiveVehicle | null; currentStopAtco: string | null;
}) {
  const location = browsingLocation(locationState);
  // A new timestamp at the same position must not cancel a timetable request.
  const lat = location ? Number(location.lat.toFixed(4)) : null;
  const lng = location ? Number(location.lng.toFixed(4)) : null;
  const areaKey = lat === null ? '' : `${lat}|${lng}`;
  // Keep an explicitly chosen timetable stop when GPS moves or goes quiet.
  const selectionKey = `${operatorRef}|${lineRef}`;
  const [nearby, setNearby] = useState<{ key: string; stops: NearbyStop[]; error: boolean } | null>(null);
  const [chosen, setChosen] = useState<{ key: string; stop: NearbyStop } | null>(null);
  useEffect(() => {
    if (lat === null || lng === null) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ lat: String(lat), lng: String(lng), limit: '40' });
    void fetchWithDeadline(`/api/stops?${params}`, { signal: controller.signal }, 5_000)
      .then(async response => { if (!response.ok) throw new Error('Nearby stops unavailable'); return response.json(); })
      .then(body => { if (!controller.signal.aborted) setNearby({ key: areaKey, stops: body.stops ?? [], error: false }); })
      .catch(() => { if (!controller.signal.aborted) setNearby({ key: areaKey, stops: [], error: true }); });
    return () => controller.abort();
  }, [areaKey, lat, lng]);
  const nearbyStops = nearby?.key === areaKey ? nearby.stops.filter(stop => (stop.distanceM ?? Infinity) <= 1_500 &&
    (!operatorRef && !lineRef || stop.services?.some(service => (!operatorRef || service.operatorRef === operatorRef) && (!lineRef || service.lineRef === lineRef)))) : [];
  const selected = chosen?.key === selectionKey ? chosen.stop : nearbyStops[0] ?? null;
  const freshLocation = locationState.location;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
    <CatchabilityCard locationState={locationState} vehicle={vehicle}
      userLat={freshLocation?.lat ?? null} userLng={freshLocation?.lng ?? null}
      accuracyM={freshLocation?.accuracyM ?? null} locationRecordedAt={freshLocation?.recordedAt ?? null}
      currentStopAtco={currentStopAtco} timetableStop={selected} />
    <section aria-label="Nearby timetables" style={{ display: 'grid', gap: 12 }}>
      <div style={{ padding: 16, borderRadius: 18, background: '#111A16', display: 'grid', gap: 10 }}>
        <strong style={{ fontSize: 18 }}>Nearby departures</strong>
        <span style={{ color: '#A7B1AA', fontSize: 12 }}>
          {location ? `${locationState.location ? 'Stops around your location' : 'Stops around your last known location'}. Choose where to view departures.` : 'Choose a stop to view its timetable.'}
        </span>
        {nearbyStops.length > 0 && <label style={{ display: 'grid', gap: 5, fontSize: 12 }}>
          Timetable stop
          <select aria-label="Timetable stop" value={selected?.stopId ?? ''} onChange={event => {
            const stop = nearbyStops.find(candidate => candidate.stopId === event.target.value);
            if (stop) setChosen({ key: selectionKey, stop });
          }} style={{ width: '100%', minWidth: 0, padding: 12, background: '#17211C', color: '#F8FAF8', borderRadius: 12, border: '1px solid #435348' }}>
            {chosen?.key === selectionKey && !nearbyStops.some(stop => stop.stopId === chosen.stop.stopId) && <option value={chosen.stop.stopId}>{chosen.stop.label ?? chosen.stop.name}</option>}
            {nearbyStops.map(stop => <option key={stop.stopId} value={stop.stopId}>{stop.label ?? stop.name}{stop.distanceM === undefined ? '' : ` (about ${stop.distanceM} m)`}</option>)}
          </select>
        </label>}
        {location && !selected && <span role="status">{nearby?.key !== areaKey ? 'Finding nearby stops…' : nearby.error ? 'Nearby stops could not load. Search for a stop below.' : 'No matching stop found in the nearby search. Try another route or search below.'}</span>}
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 12 }}>Choose another stop</summary>
          <SurreyStopPicker label="Timetable stop search" value={selected?.stopId ?? ''} fallbackName={selected?.label ?? selected?.name} onChange={(value, stop) => {
            if (stop) setChosen({ key: selectionKey, stop: { stopId: value, name: stop.name, label: stop.label, lat: stop.lat, lon: stop.lon } });
          }} />
        </details>
      </div>
      {selected && <TrustedDepartures locationState={locationState} stop={selected.stopId} stopName={selected.label ?? selected.name} walkingMins={null} operatorRef={operatorRef} lineRef={lineRef} />}
    </section>
    </div>
  );
}
