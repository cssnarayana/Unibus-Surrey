"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useLiveVehicles } from "@/hooks/useLiveVehicles";
import type {
  EnrichedLiveVehicle,
} from "@/lib/bods/apiResponse";
import {
  getOperatorLabel,
  getOperatorName,
} from "@/lib/transit/operatorNames";
import {
  getServicePattern,
  getVehicleDestination,
  getVehicleRoute,
  type ServicePattern,
} from "@/lib/transit/servicePattern";

type LeafletModule = typeof import("leaflet");
type LeafletMap = import("leaflet").Map;
type LeafletLayerGroup =
  import("leaflet").LayerGroup;

type LeafletContainer =
  HTMLDivElement & {
    _leaflet_id?: number;
  };

interface ServicePatternOption {
  pattern: ServicePattern;
  vehicleCount: number;
}

type RouteGeometrySource =
  | "gtfs_shape"
  | "stop_sequence";

type RouteGeometryQuality =
  | "detailed"
  | "approximate"
  | "mixed"
  | "none";

interface RouteGeometryShape {
  shapeId: string;
  source: RouteGeometrySource;
  pointCount: number;
  points: [number, number][];
}

interface RouteGeometryResponse {
  generatedAt: string;

  status:
    | "matched"
    | "unmatched"
    | "unavailable";

  reason:
    | "exact_destination_geometry"
    | "destination_not_found"
    | "index_not_available"
    | "shape_geometry_missing";

  operatorRef: string;
  routeShortName: string;
  destinationName: string;

  matchedDestinationLabel?: string;

  routeIds: string[];
  shapeCount: number;
  totalPointCount: number;

  geometrySources: RouteGeometrySource[];
  geometryQuality: RouteGeometryQuality;

  sourceGeneratedAt?: string;
  shapes: RouteGeometryShape[];
}

interface RouteGeometryState {
  key: string | null;
  loading: boolean;
  data?: RouteGeometryResponse;
  error?: string;
}

const SURREY_CENTRE:
  [number, number] = [
    51.2362,
    -0.5704,
  ];

const DEFAULT_ZOOM = 9;

export default function SurreyLiveMap() {
  const mapContainerRef =
    useRef<HTMLDivElement | null>(null);

  const mapRef =
    useRef<LeafletMap | null>(null);

  const leafletRef =
    useRef<LeafletModule | null>(null);

  const markerLayerRef =
    useRef<LeafletLayerGroup | null>(null);

  const routeLayerRef =
    useRef<LeafletLayerGroup | null>(null);

  const [mapReady, setMapReady] =
    useState(false);

  const [routeGeometryState, setRouteGeometryState] =
    useState<RouteGeometryState>({
      key: null,
      loading: false,
    });

  const [
    selectedOperator,
    setSelectedOperator,
  ] = useState("all");

  const [
    selectedServicePattern,
    setSelectedServicePattern,
  ] = useState("all");

  const {
    data,
    loading,
    refreshing,
    error,
    refresh,
  } = useLiveVehicles({
    pollIntervalMs: 20_000,
  });

  const operatorVehicles =
    useMemo(() => {
      if (!data) {
        return [];
      }

      if (
        selectedOperator === "all"
      ) {
        return data.vehicles;
      }

      return data.vehicles.filter(
        (vehicle) =>
          vehicle.operatorRef ===
          selectedOperator,
      );
    }, [
      data,
      selectedOperator,
    ]);

  const servicePatternOptions =
    useMemo<
      ServicePatternOption[]
    >(() => {
      const optionsByKey =
        new Map<
          string,
          ServicePatternOption
        >();

      for (
        const vehicle
        of operatorVehicles
      ) {
        const pattern =
          getServicePattern(vehicle);

        const existing =
          optionsByKey.get(
            pattern.key,
          );

        if (existing) {
          existing.vehicleCount += 1;
          continue;
        }

        optionsByKey.set(
          pattern.key,
          {
            pattern,
            vehicleCount: 1,
          },
        );
      }

      return Array.from(
        optionsByKey.values(),
      ).sort(
        (first, second) => {
          const routeComparison =
            first.pattern.route
              .localeCompare(
                second.pattern.route,
                undefined,
                {
                  numeric: true,
                },
              );

          if (
            routeComparison !== 0
          ) {
            return routeComparison;
          }

          return first.pattern
            .destination
            .localeCompare(
              second.pattern
                .destination,
            );
        },
      );
    }, [operatorVehicles]);

  const effectiveSelectedServicePattern =
    useMemo(() => {
      if (selectedServicePattern === "all") {
        return "all";
      }

      return servicePatternOptions.some(
        ({ pattern }) =>
          pattern.key === selectedServicePattern,
      )
        ? selectedServicePattern
        : "all";
    }, [
      selectedServicePattern,
      servicePatternOptions,
    ]);

  const selectedPattern =
    useMemo(() => {
      if (effectiveSelectedServicePattern === "all") {
        return undefined;
      }

      return servicePatternOptions.find(
        ({ pattern }) =>
          pattern.key === effectiveSelectedServicePattern,
      )?.pattern;
    }, [
      effectiveSelectedServicePattern,
      servicePatternOptions,
    ]);

  const selectedPatternKey =
    selectedPattern?.key ?? null;

  const selectedPatternOperatorRef =
    selectedPattern?.operatorRef ?? null;

  const selectedPatternRoute =
    selectedPattern?.route ?? null;

  const selectedPatternDestination =
    selectedPattern?.destination ?? null;

  const routeGeometry =
    routeGeometryState.key === selectedPatternKey
      ? routeGeometryState.data
      : undefined;

  const routeGeometryLoading =
    selectedPatternKey !== null &&
    (routeGeometryState.key !== selectedPatternKey ||
      routeGeometryState.loading);

  const routeGeometryError =
    routeGeometryState.key === selectedPatternKey
      ? routeGeometryState.error
      : undefined;

  const filteredVehicles =
    useMemo(() => {
      if (effectiveSelectedServicePattern === "all") {
        return operatorVehicles;
      }

      return operatorVehicles.filter(
        (vehicle) =>
          getServicePattern(vehicle).key ===
          effectiveSelectedServicePattern,
      );
    }, [
      operatorVehicles,
      effectiveSelectedServicePattern,
    ]);

  const visibleFreshnessCounts =
    useMemo(() => {
      return {
        live:
          filteredVehicles.filter(
            (vehicle) =>
              vehicle.freshness ===
              "live",
          ).length,

        delayed:
          filteredVehicles.filter(
            (vehicle) =>
              vehicle.freshness ===
              "delayed",
          ).length,

        stale:
          filteredVehicles.filter(
            (vehicle) =>
              vehicle.freshness ===
              "stale",
          ).length,
      };
    }, [filteredVehicles]);



  useEffect(() => {
    const routeLayer = routeLayerRef.current;
    routeLayer?.clearLayers();

    if (
      !selectedPatternKey ||
      !selectedPatternOperatorRef ||
      !selectedPatternRoute ||
      !selectedPatternDestination
    ) {
      return;
    }

    const requestKey = selectedPatternKey;
    const requestOperatorRef = selectedPatternOperatorRef;
    const requestRoute = selectedPatternRoute;
    const requestDestination = selectedPatternDestination;

    const controller = new AbortController();

    async function loadRouteGeometry() {
      setRouteGeometryState({
        key: requestKey,
        loading: true,
      });

      const params = new URLSearchParams({
        operatorRef: requestOperatorRef,
        routeShortName: requestRoute,
        destinationName: requestDestination,
      });

      try {
        const response = await fetch(
          `/api/route-geometry?${params.toString()}`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error(
            `Route geometry returned ${response.status}`,
          );
        }

        const result =
          (await response.json()) as RouteGeometryResponse;

        if (!controller.signal.aborted) {
          setRouteGeometryState({
            key: requestKey,
            loading: false,
            data: result,
          });
        }
      } catch (loadError) {
        if (controller.signal.aborted) {
          return;
        }

        setRouteGeometryState({
          key: requestKey,
          loading: false,
          error:
            loadError instanceof Error
              ? loadError.message
              : "Unable to load route geometry",
        });
      }
    }

    void loadRouteGeometry();

    return () => {
      controller.abort();
    };
  }, [
    selectedPatternKey,
    selectedPatternOperatorRef,
    selectedPatternRoute,
    selectedPatternDestination,
  ]);

  useEffect(() => {
    let cancelled = false;

    const container =
      mapContainerRef.current as
        | LeafletContainer
        | null;

    async function initialiseMap() {
      if (
        !container ||
        mapRef.current
      ) {
        return;
      }

      const L =
        await import("leaflet");

      if (
        cancelled ||
        !container
      ) {
        return;
      }

      leafletRef.current = L;

      if (container._leaflet_id) {
        delete container._leaflet_id;
      }

      const map = L.map(
        container,
        {
          center:
            SURREY_CENTRE,
          zoom:
            DEFAULT_ZOOM,
          zoomControl: true,
          preferCanvas: true,
        },
      );

      L.tileLayer(
        process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          attribution:
            process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          maxZoom: 19,
        },
      ).addTo(map);

      const routeLayer =
        L.layerGroup()
          .addTo(map);

      const markerLayer =
        L.layerGroup()
          .addTo(map);

      mapRef.current = map;

      routeLayerRef.current =
        routeLayer;

      markerLayerRef.current =
        markerLayer;

      setMapReady(true);
    }

    void initialiseMap();

    return () => {
      cancelled = true;

      markerLayerRef.current
        ?.clearLayers();

      routeLayerRef.current
        ?.clearLayers();

      markerLayerRef.current =
        null;

      routeLayerRef.current =
        null;

      mapRef.current?.remove();
      mapRef.current = null;

      leafletRef.current = null;
      setMapReady(false);

      if (
        container?._leaflet_id
      ) {
        delete container._leaflet_id;
      }
    };
  }, []);

  useEffect(() => {
    if (!mapReady) {
      return;
    }

    const timer =
      window.setTimeout(
        () => {
          mapRef.current
            ?.invalidateSize();
        },
        250,
      );

    const handleResize = () => {
      mapRef.current
        ?.invalidateSize();
    };

    window.addEventListener(
      "resize",
      handleResize,
    );

    return () => {
      window.clearTimeout(timer);

      window.removeEventListener(
        "resize",
        handleResize,
      );
    };
  }, [mapReady]);

  useEffect(() => {
    const L =
      leafletRef.current;

    const routeLayer =
      routeLayerRef.current;

    if (
      !L ||
      !routeLayer ||
      !mapReady
    ) {
      return;
    }

    routeLayer.clearLayers();

    if (
      routeGeometry?.status !==
      "matched"
    ) {
      return;
    }

    routeGeometry.shapes.forEach(
      (shape, index) => {
        if (
          shape.points.length < 2
        ) {
          return;
        }

        const isApproximate =
          shape.source ===
          "stop_sequence";

        const routeLine =
          L.polyline(
            shape.points,
            {
              color:
                isApproximate
                  ? "#E98B3A"
                  : "#F4B942",

              weight:
                index === 0
                  ? 6
                  : 4,

              opacity:
                index === 0
                  ? 0.86
                  : 0.58,

              dashArray:
                isApproximate
                  ? "10 8"
                  : undefined,

              lineCap: "round",
              lineJoin: "round",
            },
          );

        const geometryLabel =
          isApproximate
            ? "Approximate route line"
            : "Detailed route line";

        routeLine.bindTooltip(
          `${selectedPattern?.route ?? "Route"} to ${selectedPattern?.destination ?? "destination"} · ${geometryLabel}`,
          {
            sticky: true,
          },
        );

        routeLine.addTo(
          routeLayer,
        );
      },
    );
  }, [
    mapReady,
    routeGeometry,
    selectedPattern?.route,
    selectedPattern?.destination,
  ]);

  useEffect(() => {
    const L =
      leafletRef.current;

    const markerLayer =
      markerLayerRef.current;

    if (
      !L ||
      !markerLayer ||
      !mapReady
    ) {
      return;
    }

    markerLayer.clearLayers();

    for (
      const vehicle
      of filteredVehicles
    ) {
      const marker = L.marker(
        [
          vehicle.latitude,
          vehicle.longitude,
        ],
        {
          icon:
            createVehicleIcon(
              L,
              vehicle,
            ),

          title:
            createMarkerTitle(
              vehicle,
            ),

          keyboard: true,
        },
      );

      marker.bindPopup(
        createVehiclePopup(vehicle),
        {
          maxWidth: 340,
        },
      );

      marker.addTo(
        markerLayer,
      );
    }
  }, [
    filteredVehicles,
    mapReady,
    routeGeometry,
  ]);

  function fitVisibleService() {
    const L =
      leafletRef.current;

    const map =
      mapRef.current;

    if (
      !L ||
      !map
    ) {
      return;
    }

    const coordinates:
      [number, number][] = [];

    for (
      const vehicle
      of filteredVehicles
    ) {
      coordinates.push([
        vehicle.latitude,
        vehicle.longitude,
      ]);
    }

    if (
      routeGeometry?.status ===
      "matched"
    ) {
      for (
        const shape
        of routeGeometry.shapes
      ) {
        coordinates.push(
          ...shape.points,
        );
      }
    }

    if (
      coordinates.length === 0
    ) {
      return;
    }

    const bounds =
      L.latLngBounds(
        coordinates,
      );

    map.fitBounds(
      bounds,
      {
        padding: [28, 28],
        maxZoom: 14,
      },
    );
  }

  function clearFilters() {
    setSelectedOperator("all");

    setSelectedServicePattern(
      "all",
    );
  }

  return (
    <main style={styles.page}>
      <section style={styles.shell}>
        <header style={styles.header}>
          <div>
            <p style={styles.eyebrow}>
              UniBus Surrey
            </p>

            <h1 style={styles.title}>
              Live buses across Surrey
            </h1>

            <p style={styles.subtitle}>
              See buses moving across operators and routes.
            </p>

            {data && (
              <p
                style={
                  styles.updatedText
                }
              >
                Updated:{" "}
                {new Date(
                  data.generatedAt,
                ).toLocaleTimeString('en-GB', { timeZone: 'Europe/London' })}
              </p>
            )}
          </div>

          <div
            style={
              styles.headerActions
            }
          >
            <button
              type="button"
              onClick={
                clearFilters
              }
              style={
                styles.secondaryButton
              }
            >
              Reset
            </button>

            <button
              type="button"
              onClick={
                fitVisibleService
              }
              disabled={
                filteredVehicles.length ===
                  0 &&
                routeGeometry?.status !==
                  "matched"
              }
              style={{
                ...styles.secondaryButton,

                opacity:
                  filteredVehicles.length ===
                    0 &&
                  routeGeometry?.status !==
                    "matched"
                    ? 0.55
                    : 1,

                cursor:
                  filteredVehicles.length ===
                    0 &&
                  routeGeometry?.status !==
                    "matched"
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {routeGeometry?.status ===
              "matched"
                ? "Show route"
                : "Show buses"}
            </button>

            <button
              type="button"
              onClick={() => {
                void refresh();
              }}
              disabled={refreshing}
              style={{
                ...styles.primaryButton,

                opacity:
                  refreshing
                    ? 0.65
                    : 1,

                cursor:
                  refreshing
                    ? "wait"
                    : "pointer",
              }}
            >
              {refreshing
                ? "Refreshing…"
                : "Refresh"}
            </button>
          </div>
        </header>

        {error && (
          <div
            role="alert"
            style={styles.errorBox}
          >
            <strong>
              Could not refresh live buses.
            </strong>

            <span>{error}</span>
          </div>
        )}

        <section
          style={styles.toolbar}
        >
          <div
            style={
              styles.filterGrid
            }
          >
            <FilterField
              label="Operator"
              id="map-operator-filter"
            >
              <select
                id="map-operator-filter"
                value={
                  selectedOperator
                }
                onChange={(
                  event,
                ) => {
                  setSelectedOperator(
                    event.target
                      .value,
                  );

                  setSelectedServicePattern(
                    "all",
                  );
                }}
                style={styles.select}
              >
                <option value="all">
                  All operators
                </option>

                {data?.operators.map(
                  (
                    operatorRef,
                  ) => {
                    const count =
                      data
                        .vehiclesByOperator[
                        operatorRef
                      ] ?? 0;

                    return (
                      <option
                        key={
                          operatorRef
                        }
                        value={
                          operatorRef
                        }
                      >
                        {getOperatorLabel(
                          operatorRef,
                        )}{" "}
                        · {count}{" "}
                        {count === 1
                          ? "vehicle"
                          : "vehicles"}
                      </option>
                    );
                  },
                )}
              </select>
            </FilterField>

            <FilterField
              label="Service"
              id="map-service-filter"
            >
              <select
                id="map-service-filter"
                value={
                  effectiveSelectedServicePattern
                }
                onChange={(
                  event,
                ) => {
                  setSelectedServicePattern(
                    event.target
                      .value,
                  );
                }}
                style={styles.select}
              >
                <option value="all">
                  All services
                </option>

                {servicePatternOptions.map(
                  ({
                    pattern,
                    vehicleCount,
                  }) => (
                    <option
                      key={
                        pattern.key
                      }
                      value={
                        pattern.key
                      }
                    >
                      {
                        pattern.label
                      }{" "}
                      · {vehicleCount}{" "}
                      {vehicleCount === 1
                        ? "vehicle"
                        : "vehicles"}
                    </option>
                  ),
                )}
              </select>
            </FilterField>
          </div>

          <div
            style={
              styles.statusGroup
            }
          >
            <StatusPill
              label="Buses"
              value={
                filteredVehicles.length
              }
            />

            <StatusPill
              label="Live"
              value={
                visibleFreshnessCounts
                  .live
              }
            />

            <StatusPill
              label="Recent"
              value={
                visibleFreshnessCounts
                  .delayed
              }
            />

            <StatusPill
              label="Older"
              value={
                visibleFreshnessCounts
                  .stale
              }
            />

            {selectedPattern && (
              <TextStatusPill
                label="Route line"
                value={
                  routeGeometryLoading
                    ? "Loading…"
                    : routeGeometry?.status ===
                        "matched"
                      ? formatGeometryQuality(
                          routeGeometry.geometryQuality,
                        )
                      : routeGeometryError
                        ? "Error"
                        : "Unavailable"
                }
                tone={
                  routeGeometry?.status ===
                    "matched" &&
                  routeGeometry.geometryQuality ===
                    "detailed"
                    ? "good"
                    : routeGeometryLoading ||
                        routeGeometry?.status ===
                          "matched"
                      ? "warning"
                      : "neutral"
                }
              />
            )}
          </div>
        </section>

        {routeGeometryError && (
          <div
            role="status"
            style={
              styles.routeNotice
            }
          >
            Route line unavailable:{" "}
            {routeGeometryError}
          </div>
        )}

        {routeGeometry?.status ===
          "matched" &&
          (
            routeGeometry.geometryQuality ===
              "approximate" ||
            routeGeometry.geometryQuality ===
              "mixed"
          ) && (
          <div
            role="note"
            style={
              styles.routeNotice
            }
          >
            <strong>Approximate route.</strong>{" "}Some sections may differ from the road.
          </div>
        )}

        <section
          style={styles.mapCard}
        >
          {(loading ||
            !mapReady) && (
            <div
              style={
                styles.loadingOverlay
              }
            >
              Loading live buses…
            </div>
          )}

          <div
            ref={mapContainerRef}
            style={styles.map}
            aria-label="Live Surrey bus map"
          />
        </section>

        <section
          style={styles.legend}
        >
          <LegendItem
            label="Live"
            colour="#22C77A"
          />

          <LegendItem
            label="Recent"
            colour="#E98B3A"
          />

          <LegendItem
            label="Older"
            colour="#E98B3A"
          />

          {routeGeometry?.status ===
            "matched" &&
            routeGeometry.geometrySources.includes(
              "gtfs_shape",
            ) && (
            <LineLegendItem
              label="Detailed route line"
              colour="#F4B942"
            />
          )}

          {routeGeometry?.status ===
            "matched" &&
            routeGeometry.geometrySources.includes(
              "stop_sequence",
            ) && (
            <LineLegendItem
              label="Approximate route line"
              colour="#E98B3A"
              dashed
            />
          )}
        </section>

     </section>
    </main>
  );
}

function FilterField({
  label,
  id,
  children,
}: {
  label: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        style={styles.label}
      >
        {label}
      </label>

      {children}
    </div>
  );
}

function createVehicleIcon(
  L: LeafletModule,
  vehicle: EnrichedLiveVehicle,
) {
  const routeLabel =
    escapeHtml(
      getVehicleRoute(
        vehicle,
      ),
    );

  const colour =
    getFreshnessColour(
      vehicle.freshness,
    );

  return L.divIcon({
    className: "",

    html: `
      <div
        style="
          display:flex;
          align-items:center;
          justify-content:center;
          min-width:34px;
          height:28px;
          padding:0 7px;
          border:2px solid #FAFAF5;
          border-radius:999px;
          background:${colour};
          color:#FAFAF5;
          font:700 12px/1 Arial,sans-serif;
          box-shadow:0 3px 10px rgba(0,0,0,.34);
          white-space:nowrap;
        "
      >
        ${routeLabel}
      </div>
    `,

    iconSize: [42, 30],
    iconAnchor: [21, 15],
    popupAnchor: [0, -17],
  });
}

function createMarkerTitle(
  vehicle: EnrichedLiveVehicle,
): string {
  return `${getOperatorName(
    vehicle.operatorRef,
  )} ${getVehicleRoute(
    vehicle,
  )} to ${getVehicleDestination(
    vehicle,
  )}`;
}

function createVehiclePopup(
  vehicle: EnrichedLiveVehicle,
): string {
  const pattern = getServicePattern(vehicle);
  const route = escapeHtml(pattern.route);
  const destination = escapeHtml(pattern.destination);
  const operatorName = escapeHtml(getOperatorName(vehicle.operatorRef));
  const vehicleRef = escapeHtml(vehicle.vehicleRef);
  const age = formatAge(vehicle.ageSeconds);
  const freshnessLabel =
    vehicle.freshness === "live"
      ? "Live"
      : vehicle.freshness === "delayed"
        ? "Recent"
        : "Older";

  return `
    <div style="min-width:220px;font-family:system-ui,sans-serif;color:#1D251F">
      <div style="font-size:17px;font-weight:800;margin-bottom:8px">
        Route ${route}
      </div>
      <div style="font-size:14px;margin-bottom:6px">
        ${destination !== "Unknown destination" ? `To ${destination}` : "Destination unavailable"}
      </div>
      <div style="font-size:13px;color:#78827B;margin-bottom:4px">${operatorName}</div>
      <div style="font-size:13px;color:#78827B;margin-bottom:8px">Bus ${vehicleRef}</div>
      <div style="display:inline-block;border-radius:999px;padding:5px 8px;background:#eef7f5;color:#147C4C;font-size:12px;font-weight:800">
        ${freshnessLabel} · ${age}
      </div>
    </div>
  `;
}

function getFreshnessColour(
  freshness: string,
): string {
  switch (freshness) {
    case "live":
      return "#22C77A";

    case "delayed":
      return "#D87324";

    case "stale":
      return "#D96F2F";

    default:
      return "#8F9992";
  }
}

function formatGeometryQuality(
  quality: RouteGeometryQuality,
): string {
  switch (quality) {
    case "detailed":
      return "Detailed";

    case "approximate":
      return "Approximate";

    case "mixed":
      return "Mixed";

    case "none":
      return "Unavailable";
  }
}

function formatAge(
  ageSeconds:
    number | undefined,
): string {
  if (
    ageSeconds === undefined
  ) {
    return "unknown age";
  }

  if (ageSeconds < 60) {
    return `${ageSeconds}s old`;
  }

  return `${Math.floor(
    ageSeconds / 60,
  )}m old`;
}

function escapeHtml(
  value: string,
): string {
  return value
    .replaceAll(
      "&",
      "&amp;",
    )
    .replaceAll(
      "<",
      "&lt;",
    )
    .replaceAll(
      ">",
      "&gt;",
    )
    .replaceAll(
      '"',
      "&quot;",
    )
    .replaceAll(
      "'",
      "&#C89024;",
    );
}

function StatusPill({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  return (
    <div
      style={
        styles.statusPill
      }
    >
      <span
        style={
          styles.statusLabel
        }
      >
        {label}
      </span>

      <strong>{value}</strong>
    </div>
  );
}

function TextStatusPill({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone:
    | "good"
    | "warning"
    | "neutral";
}) {
  const valueColour =
    tone === "good"
      ? "#A7E8C5"
      : tone === "warning"
        ? "#F0AB65"
        : "#B7C0BA";

  return (
    <div
      style={
        styles.statusPill
      }
    >
      <span
        style={
          styles.statusLabel
        }
      >
        {label}
      </span>

      <strong
        style={{
          color: valueColour,
        }}
      >
        {value}
      </strong>
    </div>
  );
}

function LineLegendItem({
  label,
  colour,
  dashed = false,
}: {
  label: string;
  colour: string;
  dashed?: boolean;
}) {
  return (
    <div
      style={styles.legendItem}
    >
      <span
        style={{
          ...styles.legendLine,
          borderTopColor:
            colour,
          borderTopStyle:
            dashed
              ? "dashed"
              : "solid",
        }}
      />

      <span>{label}</span>
    </div>
  );
}

function LegendItem({
  label,
  colour,
}: {
  label: string;
  colour: string;
}) {
  return (
    <div
      style={styles.legendItem}
    >
      <span
        style={{
          ...styles.legendDot,
          background: colour,
        }}
      />

      <span>{label}</span>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    padding:
      "28px 20px 48px",

    background:
      "linear-gradient(180deg, #090D0B 0%, #101512 100%)",

    color: "#FAFAF5",

    fontFamily:
      "Arial, Helvetica, sans-serif",
  },

  shell: {
    width: "100%",
    maxWidth: 1280,
    margin: "0 auto",
  },

  header: {
    display: "flex",
    flexWrap:
      "wrap" as const,

    justifyContent:
      "space-between",

    alignItems:
      "flex-start",

    gap: 20,
    marginBottom: 22,
  },

  headerActions: {
    display: "flex",
    flexWrap:
      "wrap" as const,
    gap: 10,
  },

  eyebrow: {
    margin: "0 0 7px",
    color: "#F7C85F",
    fontSize: 13,
    fontWeight: 700,
    letterSpacing:
      "0.12em",

    textTransform:
      "uppercase" as const,
  },

  title: {
    margin: 0,
    fontSize: 34,
    lineHeight: 1.15,
  },

  subtitle: {
    margin: "8px 0 0",
    color: "#B7C0BA",
  },

  updatedText: {
    margin: "8px 0 0",
    color: "#8F9992",
    fontSize: 14,
  },

  primaryButton: {
    padding: "11px 17px",
    border:
      "1px solid #F4B942",
    borderRadius: 8,
    background: "#F4B942",
    color: "#151A18",
    fontWeight: 700,
  },

  secondaryButton: {
    padding: "11px 17px",
    border:
      "1px solid #56615A",
    borderRadius: 8,
    background: "#181F1B",
    color: "#E7EBE7",
    fontWeight: 700,
    cursor: "pointer",
  },

  routeNotice: {
    marginBottom: 14,
    padding: "10px 12px",
    border:
      "1px solid rgba(233, 139, 58, 0.5)",
    borderRadius: 8,
    background:
      "rgba(120, 53, 15, 0.22)",
    color: "#F4C895",
    fontSize: 13,
  },

  errorBox: {
    display: "grid",
    gap: 5,
    marginBottom: 18,
    padding: 14,

    border:
      "1px solid rgba(248, 113, 113, 0.55)",

    borderRadius: 8,

    background:
      "rgba(127, 29, 29, 0.24)",

    color: "#F4C0C4",
  },

  toolbar: {
    display: "flex",
    flexWrap:
      "wrap" as const,

    justifyContent:
      "space-between",

    alignItems:
      "flex-end",

    gap: 18,
    marginBottom: 14,
  },

  filterGrid: {
    display: "grid",

    gridTemplateColumns:
      "repeat(auto-fit, minmax(280px, 1fr))",

    gap: 12,
    flex: "1 1 620px",
  },

  label: {
    display: "block",
    marginBottom: 7,
    color: "#E7EBE7",
    fontSize: 14,
    fontWeight: 700,
  },

  select: {
    width: "100%",
    minWidth: 240,
    padding: "10px 12px",
    border:
      "1px solid #56615A",
    borderRadius: 8,
    background: "#FAFAF5",
    color: "#171C19",
    fontSize: 15,
  },

  statusGroup: {
    display: "flex",
    flexWrap:
      "wrap" as const,
    gap: 8,
  },

  statusPill: {
    display: "flex",
    gap: 7,
    alignItems: "center",
    padding: "8px 11px",
    border:
      "1px solid #343D38",
    borderRadius: 999,

    background:
      "rgba(21, 26, 24, 0.9)",

    color: "#FAFAF5",
    fontSize: 13,
  },

  statusLabel: {
    color: "#8F9992",
  },

  mapCard: {
    position:
      "relative" as const,

    overflow: "hidden",
    minHeight: 620,
    border:
      "1px solid #2A332F",
    borderRadius: 14,
    background: "#181F1B",

    boxShadow:
      "0 18px 50px rgba(0, 0, 0, 0.24)",
  },

  map: {
    width: "100%",
    height: 620,
  },

  loadingOverlay: {
    position:
      "absolute" as const,

    zIndex: 1000,
    inset: 0,
    display: "grid",
    placeItems: "center",

    background:
      "rgba(13, 17, 16, 0.74)",

    color: "#E7EBE7",
    fontWeight: 700,

    pointerEvents:
      "none" as const,
  },

  legend: {
    display: "flex",
    flexWrap:
      "wrap" as const,

    gap: 16,
    marginTop: 13,
    color: "#B7C0BA",
    fontSize: 13,
  },

  legendItem: {
    display: "flex",
    alignItems: "center",
    gap: 7,
  },

  legendLine: {
    width: 28,
    height: 0,
    borderTopWidth: 4,
    borderTopStyle:
      "solid" as const,
    borderTopColor:
      "#F4B942",
    borderRadius: 999,
  },

  legendDot: {
    width: 11,
    height: 11,
    borderRadius: 999,

    border:
      "1px solid rgba(255,255,255,.75)",
  },

  matchSummary: {
    display: "flex",
    flexWrap:
      "wrap" as const,
    gap: 8,
    marginTop: 12,
    color: "#8F9992",
    fontSize: 13,
  },
} as const;