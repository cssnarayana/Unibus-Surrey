'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { LiveVehicle } from '@/lib/bods/types';
import type { GtfsRouteMatch } from '@/lib/transit/gtfsDestinationMatcher';
import { browsingLocation, locationFeedback, type PassengerLocation, type PassengerLocationState } from '@/lib/geo/passengerLocation';
import { fetchWithDeadline } from '@/lib/clientFetch';
import { distanceMeters as sharedDistanceMeters } from '@/lib/geo/geometry';

type LeafletModule = typeof import('leaflet');
type LeafletMap = import('leaflet').Map;
type LeafletMarker = import('leaflet').Marker;

type LeafletContainer = HTMLDivElement & {
  _leaflet_id?: number;
};

type LatLng = [number, number];

export interface SelectedLiveVehicle {
  vehicleKey: string;
  vehicleRef: string;

  operatorRef: string;
  operatorName: string;

  lineRef: string;
  destinationName: string;
  directionRef?: string;

  latitude: number;
  longitude: number;

  recordedAt?: string;
  freshness: LiveVehicle['freshness'];

  gtfsRouteId?: string;
}

interface EnrichedLiveVehicle extends LiveVehicle {
  gtfsMatch: GtfsRouteMatch;
}

interface VehiclesResponse {
  generatedAt: string;
  totalVehicles: number;
  totalOperators: number;
  operators: string[];
  vehicles: EnrichedLiveVehicle[];
  error?: string;
}

interface SurreyStopResult {
  stopId: string;
  atcoCode: string;
  name: string;
  label?: string;
  lat: number;
  lon: number;
  distanceM?: number;
}

interface SurreyStopsResponse {
  stops?: SurreyStopResult[];
  error?: string;
}

interface BusMapProps {
  locationState: PassengerLocationState;
  onRetryLocation: () => void;
  onServiceFilterChange: (filter: { operatorRef: string; lineRef: string }) => void;
  selectedVehicleKey?: string | null;
  homeMode?: boolean;

  onNearestStop?: (
    distanceM: number,
    atcoCode: string,
    name: string,
    location: PassengerLocation,
  ) => void;

  onVehicleSelect?: (
    vehicle: SelectedLiveVehicle | null,
  ) => void;
}

interface VehicleGroup {
  key: string;
  operatorRef: string;
  operatorName: string;
  route: string;
  destination: string;
  directionRef: string;
  vehicles: EnrichedLiveVehicle[];
}

interface MarkerState {
  marker: LeafletMarker;
  lastPoint: LatLng;
  animationFrame: number | null;
  animationToken: number;
}

interface VehicleCluster {
  key: string;
  latitude: number;
  longitude: number;
  count: number;
}

const MAP_POLL_MS = 15_000;
const MAX_ANIMATION_DISTANCE_M = 1_000;
const ANIMATION_DURATION_MS = 8_000;

const DEFAULT_MAP_CENTRE: LatLng = [
  51.2362,
  -0.5704,
];

const SURREY_MAP_BOUNDS: [LatLng, LatLng] = [
  [51.05, -0.95],
  [51.52, 0.05],
];

export default function BusMap({
  locationState,
  onRetryLocation,
  onServiceFilterChange,
  selectedVehicleKey,
  homeMode = false,
  onNearestStop,
  onVehicleSelect,
}: BusMapProps) {
  const mapContainerRef =
    useRef<HTMLDivElement>(null);

  const leafletRef =
    useRef<LeafletModule | null>(null);

  const mapInstanceRef =
    useRef<LeafletMap | null>(null);

  const userMarkerRef =
    useRef<LeafletMarker | null>(null);
  const accuracyCircleRef = useRef<import('leaflet').Circle | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const displayLocation = browsingLocation(locationState);

  const vehicleMarkersRef =
    useRef<Map<string, MarkerState>>(
      new Map(),
    );

  const clusterMarkersRef =
    useRef<Map<string, LeafletMarker>>(new Map());

  const hasCenteredOnUserRef =
    useRef(false);

  const nearestLookupRef = useRef<{
    lat: number;
    lng: number;
    at: number;
    stops: SurreyStopResult[];
  } | null>(null);

  const nearbyPendingRef = useRef<{ lat: number; lng: number; promise: Promise<SurreyStopResult[]> } | null>(null);
  const onNearestStopRef =
    useRef(onNearestStop);

  const onVehicleSelectRef =
    useRef(onVehicleSelect);
  const onServiceFilterChangeRef = useRef(onServiceFilterChange);

  const publishedSelectionRef =
    useRef('');

  const [vehicles, setVehicles] =
    useState<EnrichedLiveVehicle[]>([]);

  const [status, setStatus] =
    useState('Loading vehicle updates…');

  const [operatorFilter, setOperatorFilter] =
    useState('');

  const [routeFilter, setRouteFilter] =
    useState('');


  const [showAllVehicleGroups, setShowAllVehicleGroups] =
    useState(false);

  const [showHomeServices, setShowHomeServices] =
    useState(false);

  const [
    internalSelectedVehicleKey,
    setInternalSelectedVehicleKey,
  ] = useState<string | null>(null);

  const [clock, setClock] =
    useState(() => Date.now());

  const [mapZoom, setMapZoom] = useState(10);

  const activeSelectedVehicleKey =
    selectedVehicleKey ??
    internalSelectedVehicleKey;

  useEffect(() => {
    onNearestStopRef.current =
      onNearestStop;
  }, [onNearestStop]);

  useEffect(() => {
    onVehicleSelectRef.current =
      onVehicleSelect;
  }, [onVehicleSelect]);
  useEffect(() => { onServiceFilterChangeRef.current = onServiceFilterChange; }, [onServiceFilterChange]);

  useEffect(() => {
    const timer =
      window.setInterval(() => {
        setClock(Date.now());
      }, 1_000);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  /*
   * Initialise Leaflet and user location.
   */
  useEffect(() => {
    let cancelled = false;

    const container =
      mapContainerRef.current as
        | LeafletContainer
        | null;

    const vehicleMarkers =
      vehicleMarkersRef.current;

    async function initialiseMap() {
      if (
        !container ||
        mapInstanceRef.current ||
        cancelled
      ) {
        return;
      }

      const L =
        await import('leaflet');

      if (
        cancelled ||
        mapInstanceRef.current
      ) {
        return;
      }

      leafletRef.current = L;


      if (container._leaflet_id) {
        delete container._leaflet_id;
      }

      const map = L.map(container, {
        center: DEFAULT_MAP_CENTRE,
        zoom: 10,
        zoomControl: true,
      });

      mapInstanceRef.current = map;
      setMapReady(true);
      setMapZoom(map.getZoom());
      map.on('zoomend', () => setMapZoom(map.getZoom()));

      L.tileLayer(
        process.env.NEXT_PUBLIC_MAP_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          attribution:
            process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION || '&copy; OpenStreetMap contributors',
        },
      ).addTo(map);

      map.fitBounds(SURREY_MAP_BOUNDS, {
        padding: [18, 18],
        maxZoom: 10,
        animate: false,
      });

    }

    initialiseMap();

    return () => {
      cancelled = true;


      for (
        const state
        of vehicleMarkers.values()
      ) {
        if (
          state.animationFrame !== null
        ) {
          cancelAnimationFrame(
            state.animationFrame,
          );
        }

        state.marker.remove();
      }

      vehicleMarkers.clear();

      userMarkerRef.current = null;
      accuracyCircleRef.current = null;

      if (mapInstanceRef.current) {
        mapInstanceRef.current.off();
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }

      if (container?._leaflet_id) {
        delete container._leaflet_id;
      }
    };
  }, []);

  // Render the shared, time-bounded fix; the map owns no separate GPS watcher.
  useEffect(() => {
    const map = mapInstanceRef.current, L = leafletRef.current;
    if (!mapReady || !map || !L) return;
    const location = browsingLocation(locationState);
    if (!location) {
      userMarkerRef.current?.remove(); userMarkerRef.current = null;
      accuracyCircleRef.current?.remove(); accuracyCircleRef.current = null;
      nearestLookupRef.current = null;
      return;
    }
    const currentLocation: PassengerLocation = location;
    const { lat, lng, accuracyM } = currentLocation;
    const description = !locationState.location ? 'Last known location' : locationState.status === 'approximate' ? 'Approximate location' : 'Reported device location';
    if (userMarkerRef.current) userMarkerRef.current.setLatLng([lat, lng]);
    else userMarkerRef.current = L.marker([lat, lng], { icon: createUserIcon(L) }).addTo(map);
    userMarkerRef.current.bindPopup(description + ' · uncertainty ±' + Math.ceil(accuracyM) + ' m');
    userMarkerRef.current.setOpacity(locationState.location ? 1 : 0.55);
    const element = userMarkerRef.current.getElement();
    element?.setAttribute('data-testid', 'passenger-location-marker');
    element?.setAttribute('aria-label', description);
    if (accuracyCircleRef.current) accuracyCircleRef.current.setLatLng([lat, lng]).setRadius(accuracyM);
    else accuracyCircleRef.current = L.circle([lat, lng], {
      radius: accuracyM, color: '#A7E8C5', weight: 1, fillOpacity: 0.12, interactive: false,
      className: 'passenger-location-accuracy',
    }).addTo(map);
    if (!hasCenteredOnUserRef.current) {
      map.setView([lat, lng], Math.max(map.getZoom(), 13), { animate: true });
      hasCenteredOnUserRef.current = true;
    }
    if (!locationState.catchEligible) return;
    let cancelled = false;
    async function loadNearby() {
      try {
        const previous = nearestLookupRef.current;
        const cached = previous && Date.now() - previous.at < 20_000
          && distanceMeters(previous.lat, previous.lng, lat, lng) < 60 ? previous : null;
        const pending = nearbyPendingRef.current;
        let request = pending && distanceMeters(pending.lat, pending.lng, lat, lng) < 60 ? pending.promise : null;
        if (!cached && !request) {
          request = findNearbySurreyStops(lat, lng);
          const entry = { lat, lng, promise: request };
          nearbyPendingRef.current = entry;
          void request.finally(() => { if (nearbyPendingRef.current === entry) nearbyPendingRef.current = null; }).catch(() => {});
        }
        const stops = cached ? cached.stops : await request!;
        if (cancelled) return;
        if (!cached) nearestLookupRef.current = { lat, lng, at: Date.now(), stops };
        const nearest = stops[0];
        // General-only fixes must not establish an automatic boarding/nearest stop.
        if (locationState.catchEligible && nearest) {
          onNearestStopRef.current?.(
            distanceMeters(lat, lng, nearest.lat, nearest.lon),
            nearest.atcoCode || nearest.stopId, nearest.name, currentLocation,
          );
        }
      } catch {
        // Catalogue failure does not invalidate an otherwise usable map position.
      }
    }
    void loadNearby();
    return () => { cancelled = true; };
  }, [locationState, mapReady]);

  /*
   * Retrieve current/recent Surrey vehicle observations with explicit freshness.
   */
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const controller = new AbortController();
    let intervalId:
      | ReturnType<typeof setInterval>
      | null = null;

    async function fetchVehicles() {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const response =
          await fetchWithDeadline(
            '/api/vehicles',
            {
              cache: 'no-store',
              signal: controller.signal,
            },
          );

        const data =
          await response.json() as
            VehiclesResponse;

        if (!response.ok) {
          throw new Error(
            data.error ??
              'Could not load vehicle updates',
          );
        }

        if (cancelled) return;

        setVehicles(
          Array.isArray(data.vehicles)
            ? data.vehicles
            : [],
        );

        setStatus(
          formatVehicleSummary(data.vehicles ?? [], data.totalOperators),
        );
      } catch (error) {
        if (cancelled) return;

        setStatus(
          error instanceof Error
            ? error.message
            : 'Could not load vehicle updates',
        );
      } finally { inFlight = false; }
    }

    fetchVehicles();

    intervalId =
      setInterval(
        fetchVehicles,
        MAP_POLL_MS,
      );

    return () => {
      cancelled = true;
      controller.abort();

      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeSelectedVehicleKey) {
      publishedSelectionRef.current = '';
      return;
    }

    const selectedVehicle =
      vehicles.find(
        (vehicle) =>
          vehicle.vehicleKey ===
          activeSelectedVehicleKey,
      );

    if (!selectedVehicle) {
      if (publishedSelectionRef.current) {
        publishedSelectionRef.current = '';
        setInternalSelectedVehicleKey(null);
        onVehicleSelectRef.current?.(null);
      }
      return;
    }

    const observationSignature =
      [
        selectedVehicle.vehicleKey,
        selectedVehicle.recordedAt ?? '',
        selectedVehicle.latitude,
        selectedVehicle.longitude,
        selectedVehicle.freshness,
      ].join('|');

    if (
      publishedSelectionRef.current ===
      observationSignature
    ) return;

    publishedSelectionRef.current =
      observationSignature;

    onVehicleSelectRef.current?.(
      asSelectedLiveVehicle(
        selectedVehicle,
      ),
    );
  }, [
    activeSelectedVehicleKey,
    vehicles,
  ]);

  const operators = useMemo(() => {
    const operatorMap =
      new Map<string, string>();

    for (const vehicle of vehicles) {
      operatorMap.set(
        vehicle.operatorRef,
        getOperatorName(vehicle),
      );
    }

    return Array.from(
      operatorMap.entries(),
    ).sort((a, b) =>
      a[1].localeCompare(b[1]),
    );
  }, [vehicles]);

  const availableRoutes =
    useMemo(() => {
      if (!operatorFilter) {
        return [];
      }

      return Array.from(
        new Set(
          vehicles
            .filter(
              (vehicle) =>
                vehicle.operatorRef ===
                operatorFilter,
            )
            .map(getRouteLabel)
            .filter(
              (route) =>
                route !==
                'Unknown route',
            ),
        ),
      ).sort((a, b) =>
        a.localeCompare(
          b,
          undefined,
          {
            numeric: true,
          },
        ),
      );
    }, [
      vehicles,
      operatorFilter,
    ]);

  const filteredVehicles =
    useMemo(() => {
      return vehicles.filter(
        (vehicle) => {
          if (
            operatorFilter &&
            vehicle.operatorRef !==
              operatorFilter
          ) {
            return false;
          }

          if (
            routeFilter &&
            getRouteLabel(vehicle) !==
              routeFilter
          ) {
            return false;
          }

          return true;
        },
      );
    }, [
      vehicles,
      operatorFilter,
      routeFilter,
    ]);


  /*
   * Draw visible vehicles. Wide Surrey views use lightweight
   * geographic clusters so the map stays readable. Route or operator
   * filters always show individual vehicles.
   */
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapInstanceRef.current;

    if (!L || !map) return;

    const selectedVehicle = activeSelectedVehicleKey
      ? filteredVehicles.find((vehicle) => vehicle.vehicleKey === activeSelectedVehicleKey) ?? null
      : null;

    const clusterMode =
      mapZoom <= 11 &&
      !operatorFilter &&
      !routeFilter &&
      filteredVehicles.length >= 24;

    const individualVehicles = clusterMode
      ? selectedVehicle ? [selectedVehicle] : []
      : filteredVehicles;

    const visibleVehicleKeys = new Set(individualVehicles.map((vehicle) => vehicle.vehicleKey));

    for (const [vehicleKey, state] of vehicleMarkersRef.current) {
      if (!visibleVehicleKeys.has(vehicleKey)) {
        if (state.animationFrame !== null) {
          cancelAnimationFrame(state.animationFrame);
        }
        map.removeLayer(state.marker);
        vehicleMarkersRef.current.delete(vehicleKey);
      }
    }

    for (const marker of clusterMarkersRef.current.values()) {
      map.removeLayer(marker);
    }
    clusterMarkersRef.current.clear();

    if (clusterMode) {
      const clusterVehicles = selectedVehicle
        ? filteredVehicles.filter((vehicle) => vehicle.vehicleKey !== selectedVehicle.vehicleKey)
        : filteredVehicles;

      for (const cluster of buildVehicleClusters(clusterVehicles, mapZoom)) {
        const marker = L.marker([cluster.latitude, cluster.longitude], {
          icon: createClusterIcon(L, cluster.count),
          interactive: true,
          keyboard: true,
          title: `${cluster.count} buses`,
        }).addTo(map);

        marker.on('click', () => {
          map.setView(
            [cluster.latitude, cluster.longitude],
            Math.min(13, mapZoom + 2),
            { animate: true },
          );
        });

        clusterMarkersRef.current.set(cluster.key, marker);
      }
    }

    for (const vehicle of individualVehicles) {
      const point: LatLng = [vehicle.latitude, vehicle.longitude];
      const isSelected = vehicle.vehicleKey === activeSelectedVehicleKey;
      const existing = vehicleMarkersRef.current.get(vehicle.vehicleKey);
      const popupHtml = createVehiclePopup(vehicle);

      if (!existing) {
        const marker = L.marker(point, {
          icon: createBusIcon(L, isSelected, getRouteLabel(vehicle), vehicle.freshness),
        })
          .addTo(map)
          .bindPopup(popupHtml);

        marker.on('click', () => selectVehicle(vehicle));

        vehicleMarkersRef.current.set(vehicle.vehicleKey, {
          marker,
          lastPoint: point,
          animationFrame: null,
          animationToken: 0,
        });
        continue;
      }

      existing.marker.setIcon(createBusIcon(L, isSelected, getRouteLabel(vehicle), vehicle.freshness));
      existing.marker.setPopupContent(popupHtml);

      const movementDistanceM = distanceMeters(
        existing.lastPoint[0],
        existing.lastPoint[1],
        point[0],
        point[1],
      );

      if (movementDistanceM < 3) {
        existing.lastPoint = point;
        continue;
      }

      if (movementDistanceM > MAX_ANIMATION_DISTANCE_M) {
        if (existing.animationFrame !== null) {
          cancelAnimationFrame(existing.animationFrame);
        }
        existing.marker.setLatLng(point);
        existing.lastPoint = point;
        continue;
      }

      const current = existing.marker.getLatLng();
      animateMarker(existing, [current.lat, current.lng], point);
      existing.lastPoint = point;
    }

    // Operator and route filters change marker visibility only.
    // Never fit the viewport to an operator's whole network here;
    // preserve the passenger's local/manual map position.
  }, [
    filteredVehicles,
    activeSelectedVehicleKey,
    mapZoom,
    operatorFilter,
    routeFilter,
  ]);

  function animateMarker(
    state: MarkerState,
    from: LatLng,
    to: LatLng,
  ) {
    if (
      state.animationFrame !== null
    ) {
      cancelAnimationFrame(
        state.animationFrame,
      );
    }

    state.animationToken += 1;

    const token =
      state.animationToken;

    const startedAt =
      performance.now();

    function frame(now: number) {
      if (
        state.animationToken !== token
      ) {
        return;
      }

      const progress =
        clamp(
          (
            now -
            startedAt
          ) /
            ANIMATION_DURATION_MS,
          0,
          1,
        );

      const latitude =
        from[0] +
        (
          to[0] -
          from[0]
        ) *
          progress;

      const longitude =
        from[1] +
        (
          to[1] -
          from[1]
        ) *
          progress;

      state.marker.setLatLng([
        latitude,
        longitude,
      ]);

      if (progress < 1) {
        state.animationFrame =
          requestAnimationFrame(
            frame,
          );
      } else {
        state.marker.setLatLng(to);
        state.animationFrame = null;
      }
    }

    state.animationFrame =
      requestAnimationFrame(frame);
  }

  function selectVehicle(
    vehicle: EnrichedLiveVehicle,
  ) {
    setInternalSelectedVehicleKey(
      vehicle.vehicleKey,
    );

    const map =
      mapInstanceRef.current;

    if (map) {
      map.setView(
        [
          vehicle.latitude,
          vehicle.longitude,
        ],
        Math.max(
          map.getZoom(),
          14,
        ),
        {
          animate: true,
        },
      );
    }

    const selected =
      asSelectedLiveVehicle(vehicle);
    setOperatorFilter(selected.operatorRef);
    setRouteFilter(selected.lineRef);
    onServiceFilterChangeRef.current({ operatorRef: selected.operatorRef, lineRef: selected.lineRef });

    publishedSelectionRef.current =
      [
        vehicle.vehicleKey,
        vehicle.recordedAt ?? '',
        vehicle.latitude,
        vehicle.longitude,
        vehicle.freshness,
      ].join('|');

    onVehicleSelectRef.current?.(
      selected,
    );
  }

  function handleOperatorChange(
    value: string,
  ) {
    setOperatorFilter(value);
    setRouteFilter('');
    setInternalSelectedVehicleKey(null);
    onVehicleSelectRef.current?.(null);
    onServiceFilterChangeRef.current({ operatorRef: value, lineRef: '' });
    setShowAllVehicleGroups(false);
  }

  function handleRouteChange(
    value: string,
  ) {
    setRouteFilter(value);
    setInternalSelectedVehicleKey(null);
    onVehicleSelectRef.current?.(null);
    onServiceFilterChangeRef.current({ operatorRef: operatorFilter, lineRef: value });
    setShowAllVehicleGroups(false);
  }

  const vehicleGroups = useMemo(() => {
    const groups = new Map<
      string,
      VehicleGroup
    >();

    for (const vehicle of filteredVehicles) {
      const operatorName =
        getOperatorName(vehicle);

      const route =
        getRouteLabel(vehicle);

      const destination =
        getDestinationLabel(vehicle);

      const directionRef =
        vehicle.directionRef?.trim() ||
        'unknown';

      const key = [
        normaliseGroupPart(
          vehicle.operatorRef,
        ),
        normaliseGroupPart(route),
        normaliseGroupPart(
          directionRef,
        ),
        normaliseGroupPart(
          destination,
        ),
      ].join(':');

      const existing =
        groups.get(key);

      if (existing) {
        existing.vehicles.push(
          vehicle,
        );
      } else {
        groups.set(key, {
          key,
          operatorRef:
            vehicle.operatorRef,
          operatorName,
          route,
          destination,
          directionRef,
          vehicles: [vehicle],
        });
      }
    }

    return Array.from(
      groups.values(),
    )
      .map((group) => ({
        ...group,
        vehicles:
          group.vehicles
            .slice()
            .sort((a, b) => {
              const aSelected =
                a.vehicleKey ===
                activeSelectedVehicleKey;

              const bSelected =
                b.vehicleKey ===
                activeSelectedVehicleKey;

              if (
                aSelected !== bSelected
              ) {
                return aSelected
                  ? -1
                  : 1;
              }

              return (
                getVehicleSortTime(b) -
                getVehicleSortTime(a)
              );
            }),
      }))
      .sort((a, b) => {
        const aSelected =
          a.vehicles.some(
            (vehicle) =>
              vehicle.vehicleKey ===
              activeSelectedVehicleKey,
          );

        const bSelected =
          b.vehicles.some(
            (vehicle) =>
              vehicle.vehicleKey ===
              activeSelectedVehicleKey,
          );

        if (aSelected !== bSelected) {
          return aSelected ? -1 : 1;
        }

        return (
          a.operatorName.localeCompare(
            b.operatorName,
          ) ||
          a.route.localeCompare(
            b.route,
            undefined,
            { numeric: true },
          ) ||
          a.destination.localeCompare(
            b.destination,
          )
        );
      });
  }, [
    filteredVehicles,
    activeSelectedVehicleKey,
  ]);

  const displayedVehicleGroups =
    showAllVehicleGroups
      ? vehicleGroups
      : vehicleGroups.slice(0, 3);


  return (
    <div>
      <div style={styles.filters}>
        <label style={styles.filterField}>
          <span style={styles.filterLabel}>
            Operator
          </span>

          <select
            value={operatorFilter}
            onChange={(event) =>
              handleOperatorChange(
                event.target.value,
              )
            }
            style={styles.select}
          >
            <option value="">
              All operators
            </option>

            {operators.map(
              ([
                operatorRef,
                operatorName,
              ]) => (
                <option
                  key={operatorRef}
                  value={operatorRef}
                >
                  {operatorName}
                </option>
              ),
            )}
          </select>
        </label>

        <label style={styles.filterField}>
          <span style={styles.filterLabel}>
            Route
          </span>

          <select
            value={routeFilter}
            disabled={!operatorFilter}
            onChange={(event) =>
              handleRouteChange(
                event.target.value,
              )
            }
            style={{
              ...styles.select,

              opacity:
                operatorFilter
                  ? 1
                  : 0.55,
            }}
          >
            <option value="">
              {operatorFilter
                ? 'All routes'
                : 'Select operator first'}
            </option>

            {availableRoutes.map(
              (route) => (
                <option
                  key={route}
                  value={route}
                >
                  Route {route}
                </option>
              ),
            )}
          </select>
        </label>
      </div>

      <div
        className="bus-map-container"
        ref={mapContainerRef}
      />

      <div style={styles.statusRow}>
        <span>{status}</span>

        <span>
          {operatorFilter || routeFilter
            ? `Showing ${filteredVehicles.length}`
            : 'Showing all'}
        </span>
      </div>

      <div role="status" aria-label="Device location" style={{ padding: '10px 0', fontSize: 12, lineHeight: 1.5 }}>
        <strong>{locationFeedback(locationState).title}</strong>
        {displayLocation && <span> · ±{Math.ceil(displayLocation.accuracyM)} m · {Math.max(0, Math.floor((clock - Date.parse(displayLocation.recordedAt)) / 1000))}s ago</span>}
        <details><summary>Location details</summary>{locationFeedback(locationState).detail}</details>
        <button type="button" onClick={onRetryLocation} style={styles.browseServicesButton}>Retry location</button>
      </div>

      <div style={styles.legend}>
        <span style={styles.legendChip}><span style={{ ...styles.legendDot, background: '#22C97A' }} />Live</span>
        <span style={styles.legendChip}><span style={{ ...styles.legendDot, background: '#F5B942' }} />Delayed feed</span>
        <span style={styles.legendChip}><span style={{ ...styles.legendDot, background: '#F28C28' }} />Last seen</span>
        <span style={styles.legendChip}><span style={{ ...styles.legendDot, background: '#A7E8C5' }} />You</span>
      </div>

      {homeMode && !showHomeServices ? (
        <button
          type="button"
          onClick={() => setShowHomeServices(true)}
          style={styles.browseServicesButton}
        >
          <span>Live network activity</span>
          <span style={styles.browseServicesMeta}>{vehicleGroups.length} services · {filteredVehicles.length} buses</span>
        </button>
      ) : (
      <section style={styles.vehiclePanel}>
        <div style={styles.sheetHandle} />
        {homeMode && (
          <button type="button" onClick={() => setShowHomeServices(false)} style={styles.closeServicesButton}>Close</button>
        )}
        <div style={styles.panelHeader}>
          <div>
            <strong>
              Live network activity
            </strong>

            <div style={styles.panelSubline}>
              Buses currently observed near you
            </div>
          </div>

          <span style={styles.panelCount}>
            {vehicleGroups.length}{' '}
            service{vehicleGroups.length === 1 ? '' : 's'}
            {' · '}
            {filteredVehicles.length}{' '}
            bus{filteredVehicles.length === 1 ? '' : 'es'}
          </span>
        </div>

        {displayedVehicleGroups.length ? (
          <div style={styles.vehicleList}>
            {displayedVehicleGroups.map(
              (group) => {
                const selectedVehicle =
                  group.vehicles.find(
                    (vehicle) =>
                      vehicle.vehicleKey ===
                      activeSelectedVehicleKey,
                  ) ?? null;

                const primaryVehicle =
                  selectedVehicle ??
                  group.vehicles[0];

                const ageSeconds =
                  getVehicleAgeSeconds(
                    primaryVehicle,
                    clock,
                  );

                const liveStatus =
                  getLiveStatus(
                    primaryVehicle.freshness,
                    ageSeconds,
                  );

                const isSelected =
                  selectedVehicle !== null;

                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() =>
                      selectVehicle(
                        primaryVehicle,
                      )
                    }
                    style={{
                      ...styles.vehicleButton,
                      borderColor:
                        isSelected
                          ? '#F4B942'
                          : 'rgba(183,192,186,.18)',
                      background:
                        isSelected
                          ? 'rgba(244,185,66,.18)'
                          : 'rgba(13,17,16,.72)',
                    }}
                  >
                    <div style={styles.vehicleTopRow}>
                      <div>
                        <div style={styles.vehicleTitle}>
                          {group.operatorName}{' '}
                          {group.route}
                          {group.destination !==
                            'Unknown destination'
                            ? ` → ${group.destination}`
                            : ''}
                        </div>

                        <div style={styles.vehicleMeta}>
                          {group.vehicles.length}{' '}
                          tracked bus{group.vehicles.length === 1 ? '' : 'es'}
                          {group.directionRef !== 'unknown'
                            ? ` · ${formatDirection(group.directionRef)}`
                            : ''}
                        </div>
                      </div>

                      <span style={styles.groupStatus}>
                        <span
                          style={{
                            ...styles.groupStatusDot,
                            background:
                              liveStatus.color,
                          }}
                        />
                        {liveStatus.label}
                      </span>
                    </div>

                    <div style={styles.groupFooter}>
                      <span>
                        {isSelected
                          ? `Viewing ${selectedVehicle?.vehicleRef}`
                          : group.vehicles.length > 1
                            ? 'View buses'
                            : `Bus ${primaryVehicle.vehicleRef}`}
                      </span>

                      <strong style={styles.groupAction}>
                        {isSelected
                          ? 'Viewing'
                          : 'View'}
                      </strong>
                    </div>
                  </button>
                );
              },
            )}
          </div>
        ) : (
          <div style={styles.emptyState}>
            No vehicle updates match these filters.
          </div>
        )}

        {vehicleGroups.length > 3 && (
          <button
            type="button"
            onClick={() =>
              setShowAllVehicleGroups(
                (value) => !value,
              )
            }
            style={styles.showAllButton}
          >
            {showAllVehicleGroups
              ? 'Show less'
              : `Show all ${vehicleGroups.length}`}
          </button>
        )}
      </section>
      )}
    </div>
  );
}

async function findNearbySurreyStops(
  lat: number,
  lng: number,
): Promise<SurreyStopResult[]> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    limit: '3',
  });

  const response = await fetchWithDeadline(`/api/stops?${params.toString()}`, {
    cache: 'no-store',
  });

  const data = (await response.json()) as SurreyStopsResponse;

  if (!response.ok) {
    throw new Error(data.error ?? 'Could not find nearby stops');
  }

  return data.stops ?? [];
}

function normaliseGroupPart(
  value: string,
): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function getVehicleSortTime(
  vehicle: EnrichedLiveVehicle,
): number {
  const raw =
    vehicle.recordedAt ??
    vehicle.receivedAt;

  const parsed =
    Date.parse(raw);

  return Number.isFinite(parsed)
    ? parsed
    : 0;
}

function formatDirection(
  directionRef: string,
): string {
  const normalised =
    directionRef.trim().toLowerCase();

  if (normalised === 'inbound') {
    return 'Inbound';
  }

  if (normalised === 'outbound') {
    return 'Outbound';
  }

  return directionRef;
}

function getOperatorName(
  vehicle: EnrichedLiveVehicle,
): string {
  return (
    vehicle.operatorName?.trim() ||
    vehicle.operatorRef
  );
}

function getRouteLabel(
  vehicle: EnrichedLiveVehicle,
): string {
  return (
    vehicle.gtfsMatch
      ?.routeShortName?.trim() ||
    vehicle.publishedLineName?.trim() ||
    vehicle.lineRef?.trim() ||
    'Unknown route'
  );
}

function getDestinationLabel(
  vehicle: EnrichedLiveVehicle,
): string {
  return (
    vehicle.gtfsMatch
      ?.destinationName?.trim() ||
    vehicle.destinationName?.trim() ||
    'Unknown destination'
  );
}

function asSelectedLiveVehicle(
  vehicle: EnrichedLiveVehicle,
): SelectedLiveVehicle {
  return {
    vehicleKey:
      vehicle.vehicleKey,
    vehicleRef:
      vehicle.vehicleRef,
    operatorRef:
      vehicle.operatorRef,
    operatorName:
      getOperatorName(vehicle),
    lineRef:
      getRouteLabel(vehicle),
    destinationName:
      getDestinationLabel(vehicle),
    directionRef:
      vehicle.directionRef,
    latitude:
      vehicle.latitude,
    longitude:
      vehicle.longitude,
    recordedAt:
      vehicle.recordedAt,
    freshness:
      vehicle.freshness,
    gtfsRouteId:
      vehicle.gtfsMatch.routeId,
  };
}

function formatVehicleSummary(vehicles: EnrichedLiveVehicle[], operatorCount: number): string {
  const counts = { live: 0, delayed: 0, stale: 0 };
  for (const vehicle of vehicles) {
    if (vehicle.freshness === 'live') counts.live += 1;
    else if (vehicle.freshness === 'delayed') counts.delayed += 1;
    else if (vehicle.freshness === 'stale') counts.stale += 1;
  }
  const parts = [`${counts.live} live`];
  if (counts.delayed) parts.push(`${counts.delayed} delayed`);
  if (counts.stale) parts.push(`${counts.stale} last seen`);
  parts.push(`${operatorCount} operators`);
  return parts.join(' · ');
}

function createVehiclePopup(
  vehicle: EnrichedLiveVehicle,
): string {
  const operator =
    escapeHtml(
      getOperatorName(vehicle),
    );

  const route =
    escapeHtml(
      getRouteLabel(vehicle),
    );

  const destination =
    escapeHtml(
      getDestinationLabel(vehicle),
    );

  const liveLabel =
    vehicle.freshness === 'live'
      ? 'Live now'
      : vehicle.freshness === 'delayed'
        ? 'Recent update'
        : 'Older update';

  return `
    <div style="min-width:180px">
      <b>${operator} · Route ${route}</b>
      <br/>
      ${destination !== 'Unknown destination'
        ? `To ${destination}<br/>`
        : ''}
      <small>
        Bus ${escapeHtml(vehicle.vehicleRef)}
        <br/>
        ${escapeHtml(liveLabel)}
        <br/>
        Tap to view
      </small>
    </div>
  `;
}

function buildVehicleClusters(
  vehicles: EnrichedLiveVehicle[],
  zoom: number,
): VehicleCluster[] {
  const cellSize = zoom <= 9 ? 0.12 : zoom === 10 ? 0.065 : 0.035;
  const cells = new Map<string, { lat: number; lon: number; count: number }>();

  for (const vehicle of vehicles) {
    const x = Math.floor(vehicle.latitude / cellSize);
    const y = Math.floor(vehicle.longitude / cellSize);
    const key = `${x}:${y}`;
    const current = cells.get(key) ?? { lat: 0, lon: 0, count: 0 };
    current.lat += vehicle.latitude;
    current.lon += vehicle.longitude;
    current.count += 1;
    cells.set(key, current);
  }

  return Array.from(cells.entries()).map(([key, cell]) => ({
    key,
    latitude: cell.lat / cell.count,
    longitude: cell.lon / cell.count,
    count: cell.count,
  }));
}

function createClusterIcon(
  L: LeafletModule,
  count: number,
) {
  const size =
    count >= 30
      ? 50
      : count >= 12
        ? 45
        : 40;

  const fontSize =
    count >= 100
      ? 11
      : count >= 30
        ? 13
        : 12;

  return L.divIcon({
    html: `
      <div style="
        width:${size}px;
        height:${size}px;
        border-radius:50%;
        display:grid;
        place-items:center;
        color:#FFE4A3;
        background:
          radial-gradient(circle at 35% 28%, #1A221E 0%, #111815 56%, #0B110E 100%);
        border:2px solid #FFC247;
        box-shadow:
          0 10px 24px rgba(0,0,0,.34),
          0 0 0 4px rgba(255,194,71,.10),
          inset 0 1px 0 rgba(255,255,255,.05);
        font:900 ${fontSize}px/1 system-ui,sans-serif;
        letter-spacing:-.02em;
      ">${count}</div>
    `,
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createBusIcon(
  L: LeafletModule,
  selected: boolean,
  routeLabel: string,
  freshness: LiveVehicle['freshness'],
) {
  const route = escapeHtml(routeLabel.slice(0, 6));
  const size = selected ? 42 : 34;
  const accent = getBusMarkerAccent(freshness);
  const background = selected ? '#FFC247' : '#FFF7E3';
  const border = selected
    ? '3px solid #FFFFFF'
    : `2px solid ${accent}`;
  const shadow = selected
    ? '0 8px 20px rgba(0,0,0,.34),0 0 0 5px rgba(255,194,71,.25)'
    : '0 5px 14px rgba(0,0,0,.28)';

  return L.divIcon({
    html: `
      <div style="
        min-width:${size}px;
        height:${size}px;
        padding:0 ${selected ? 9 : 7}px;
        border-radius:${selected ? 15 : 13}px;
        display:flex;
        align-items:center;
        justify-content:center;
        gap:6px;
        font:900 ${selected ? 13 : 12}px/1 system-ui,sans-serif;
        color:#08100D;
        background:${background};
        border:${border};
        box-shadow:${shadow};
        white-space:nowrap;
      ">
        <span style="
          width:${selected ? 8 : 7}px;
          height:${selected ? 8 : 7}px;
          flex:0 0 auto;
          border-radius:999px;
          background:${accent};
          box-shadow:0 0 0 2px rgba(255,255,255,.65);
        "></span>
        <span>${route}</span>
      </div>
    `,
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function getBusMarkerAccent(
  freshness: LiveVehicle['freshness'],
): string {
  if (freshness === 'live') return '#22C97A';
  if (freshness === 'delayed') return '#F5B942';
  if (freshness === 'stale') return '#F28C28';
  return '#80968C';
}

function createUserIcon(
  L: LeafletModule,
) {
  return L.divIcon({
    html: `
      <div style="
        width:22px;
        height:22px;
        border-radius:50%;
        background:#22C77A;
        border:3px solid white;
        box-shadow:
          0 0 0 6px rgba(34,199,122,.22),
          0 3px 10px rgba(0,0,0,.35);
      "></div>
    `,
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function getVehicleAgeSeconds(
  vehicle: EnrichedLiveVehicle,
  clock: number,
): number {
  if (
    typeof vehicle.ageSeconds ===
      'number' &&
    Number.isFinite(
      vehicle.ageSeconds,
    )
  ) {
    const generatedAt =
      Date.parse(
        vehicle.receivedAt,
      );

    if (
      Number.isFinite(generatedAt)
    ) {
      return Math.max(
        0,
        Math.round(
          vehicle.ageSeconds +
            (
              clock -
              generatedAt
            ) /
              1_000,
        ),
      );
    }

    return Math.max(
      0,
      Math.round(
        vehicle.ageSeconds,
      ),
    );
  }

  const rawTime =
    vehicle.recordedAt ??
    vehicle.receivedAt;

  const parsed =
    Date.parse(rawTime);

  if (!Number.isFinite(parsed)) {
    return 0;
  }

  return Math.max(
    0,
    Math.round(
      (
        clock -
        parsed
      ) /
        1_000,
    ),
  );
}

function getLiveStatus(
  freshness:
    LiveVehicle['freshness'],
  ageSeconds: number,
): {
  label: string;
  color: string;
} {
  if (
    freshness === 'live'
  ) {
    return {
      label:
        ageSeconds < 60
          ? 'Live'
          : `${Math.floor(
              ageSeconds / 60,
            )}m ago`,
      color: '#22C77A',
    };
  }

  if (
    freshness === 'delayed'
  ) {
    return {
      label: 'Delayed feed',
      color: '#E98B3A',
    };
  }

  if (
    freshness === 'stale'
  ) {
    return {
      label: 'Last seen',
      color: '#E98B3A',
    };
  }

  return {
    label: 'Unavailable',
    color: '#8F9992',
  };
}

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return sharedDistanceMeters({lat:lat1,lon:lng1},{lat:lat2,lon:lng2});
}

function clamp(
  value: number,
  minimum: number,
  maximum: number,
): number {
  return Math.max(
    minimum,
    Math.min(
      maximum,
      value,
    ),
  );
}

function escapeHtml(
  value: string,
): string {
  return value.replace(
    /[&<>"]/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
      })[character] ??
      character,
  );
}

const styles:
  Record<string, CSSProperties> = {
  filters: {
    display: 'grid',
    gridTemplateColumns:
      '1fr 1fr',
    gap: 10,
    marginBottom: 14,
  },

  filterField: {
    display: 'grid',
    gap: 5,
  },

  filterLabel: {
    color: '#8F9992',
    fontSize: 11,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },

  select: {
    width: '100%',
    minWidth: 0,
    background: '#151A18',
    color: 'white',
    border:
      '1px solid #2A332F',
    borderRadius: 14,
    padding: '11px 10px',
    outline: 'none',
    fontSize: 13,
  },

  statusRow: {
    display: 'flex',
    justifyContent:
      'space-between',
    gap: 12,
    color: '#8F9992',
    fontSize: 12,
    marginTop: 12,
    marginBottom: 10,
    alignItems: 'center',
  },

  legend: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
    color: '#8F9992',
    fontSize: 11,
    marginTop: 6,
    marginBottom: 24,
  },

  legendChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '5px 8px',
    borderRadius: 999,
    background: 'rgba(15,22,18,.82)',
    border: '1px solid rgba(220,235,226,.12)',
  },

  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
    display: 'inline-block',
  },

  browseServicesButton: {
    width: '100%',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    border: '1px solid rgba(183,192,186,.16)',
    background: 'rgba(21,26,24,.88)',
    color: '#FAFAF5',
    borderRadius: 16,
    padding: '12px 14px',
    fontWeight: 900,
    cursor: 'pointer',
    marginTop: 2,
  },

  browseServicesMeta: {
    color: '#8F9992',
    fontSize: 11,
    fontWeight: 700,
  },

  closeServicesButton: {
    position: 'absolute',
    right: 14,
    top: 12,
    border: 0,
    background: 'transparent',
    color: '#F7CF76',
    fontSize: 11,
    fontWeight: 900,
    cursor: 'pointer',
  },

  vehiclePanel: {
    marginTop: 0,
    position: 'relative',
    zIndex: 20,
    padding: '16px 14px 14px',
    background:
      'linear-gradient(180deg, rgba(21,26,24,.96), rgba(13,17,16,.96))',
    border:
      '1px solid rgba(183,192,186,.22)',
    borderRadius: '26px 26px 18px 18px',
    boxShadow: '0 -12px 32px rgba(0,0,0,.16)',
  },

  sheetHandle: {
    width: 44,
    height: 4,
    borderRadius: 999,
    background: 'rgba(183,192,186,.32)',
    margin: '-5px auto 12px',
  },

  panelHeader: {
    display: 'flex',
    justifyContent:
      'space-between',
    alignItems: 'flex-start',
    color: 'white',
    marginBottom: 10,
  },

  panelCount: {
    color: '#8F9992',
    fontSize: 12,
  },


  panelSubline: {
    color: '#8F9992',
    fontSize: 11,
    marginTop: 3,
  },

  vehicleList: {
    display: 'grid',
    gap: 8,
  },

  vehicleButton: {
    width: '100%',
    display: 'grid',
    gap: 6,
    padding: 10,
    border: '1px solid',
    borderRadius: 16,
    color: 'white',
    textAlign: 'left',
    cursor: 'pointer',
  },

  vehicleTopRow: {
    display: 'flex',
    justifyContent:
      'space-between',
    gap: 12,
    alignItems:
      'flex-start',
  },

  vehicleTitle: {
    color: 'white',
    fontSize: 13,
    fontWeight: 900,
    lineHeight: 1.35,
  },

  vehicleMeta: {
    color: '#8F9992',
    fontSize: 11,
    marginTop: 3,
  },

  selectedLabel: {
    color: '#F4E3B7',
    fontSize: 11,
    fontWeight: 800,
  },


  groupStatus: {
    color: '#8F9992',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 11,
    fontWeight: 800,
    whiteSpace: 'nowrap',
  },

  groupStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    display: 'inline-block',
  },

  groupFooter: {
    color: '#8F9992',
    fontSize: 11,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingTop: 6,
    borderTop:
      '1px solid rgba(183,192,186,.12)',
  },

  groupAction: {
    color: '#F8D98E',
    fontSize: 11,
  },

  showAllButton: {
    width: '100%',
    marginTop: 10,
    padding: '10px 12px',
    borderRadius: 12,
    border:
      '1px solid rgba(244,185,66,.28)',
    background:
      'rgba(244,185,66,.10)',
    color: '#F4E3B7',
    fontWeight: 850,
    cursor: 'pointer',
  },

  emptyState: {
    color: '#8F9992',
    fontSize: 13,
    padding: '8px 0',
  },

  moreLabel: {
    color: '#8F9992',
    fontSize: 11,
    lineHeight: 1.4,
    marginTop: 10,
  },
};
