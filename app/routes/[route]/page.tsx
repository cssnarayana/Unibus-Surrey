"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { CSSProperties } from "react";

type Stop = {
  sequence: number;
  atcoCode: string;
  naptanCode?: string | null;
  name: string;
  lat: number;
  lon: number;
};

type Direction = {
  id: string;
  name: string;
  stopCount: number;
  stops: Stop[];
};

type RouteData = {
  route: string;
  operator: string;
  area: string;
  dataStatus: string;
  sources: {
    timetable: string;
    liveVehicles: string;
    stops: string;
    mapLine: string;
  };
  gtfs?: {
    routeId: string;
    selectedTripCount: number;
    extractedDirectionCount: number;
  };
  directions: Direction[];
};

type Summary = {
  route: string;
  routeId: string;
  uniqueStopCount: number;
};

export default function GeneratedRoutePage() {
  const params = useParams<{ route: string }>();
  const routeSlug = String(params?.route ?? "34").toLowerCase();
  const routeLabel = routeSlug.toUpperCase();

  const [routeData, setRouteData] = useState<RouteData | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;

    async function load() {
      try {
        setError("");

        const [routeRes, summaryRes] = await Promise.all([
          fetch(`/data/routes/generated/route-${routeSlug}.json`, {
            cache: "no-store",
          }),
          fetch(`/data/routes/generated/route-${routeSlug}-stop-summary.json`, {
            cache: "no-store",
          }),
        ]);

        if (!routeRes.ok) {
          throw new Error(`Route ${routeLabel} has not been extracted yet.`);
        }

        if (!summaryRes.ok) {
          throw new Error(`Route ${routeLabel} summary has not been generated yet.`);
        }

        const routeJson = (await routeRes.json()) as RouteData;
        const summaryJson = (await summaryRes.json()) as Summary;

        if (!alive) return;

        setRouteData(routeJson);
        setSummary(summaryJson);
        setSelectedId(routeJson.directions[0]?.id ?? "");
      } catch (err) {
        if (!alive) return;

        setRouteData(null);
        setSummary(null);
        setSelectedId("");
        setError(
          err instanceof Error ? err.message : `Could not load route ${routeLabel}.`,
        );
      }
    }

    load();

    return () => {
      alive = false;
    };
  }, [routeSlug, routeLabel]);

  const selectedDirection = useMemo(() => {
    if (!routeData) return null;

    return (
      routeData.directions.find((direction) => direction.id === selectedId) ??
      routeData.directions[0] ??
      null
    );
  }, [routeData, selectedId]);

  const mapData = useMemo(() => {
    const stops = selectedDirection?.stops ?? [];

    if (stops.length < 2) return null;

    const width = 900;
    const height = 360;
    const padding = 34;

    const lats = stops.map((stop) => stop.lat);
    const lons = stops.map((stop) => stop.lon);

    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);

    const latRange = maxLat - minLat || 1;
    const lonRange = maxLon - minLon || 1;

    const points = stops.map((stop, index) => {
      const x =
        padding + ((stop.lon - minLon) / lonRange) * (width - padding * 2);
      const y =
        padding +
        (1 - (stop.lat - minLat) / latRange) * (height - padding * 2);

      return { stop, index, x, y };
    });

    return {
      width,
      height,
      points,
      line: points.map((point) => `${point.x},${point.y}`).join(" "),
    };
  }, [selectedDirection]);

  if (error) {
    return (
      <main style={styles.page}>
        <section style={styles.hero}>
          <Link href="/routes" style={styles.backLink}>
            Back to Surrey routes
          </Link>
          <div style={styles.kicker}>UniBus UK Phase 2</div>
          <h1 style={styles.title}>Route {routeLabel}</h1>
          <p style={styles.subtitle}>{error}</p>
        </section>
      </main>
    );
  }

  if (!routeData || !summary) {
    return (
      <main style={styles.page}>
        <section style={styles.hero}>
          <div style={styles.kicker}>UniBus UK Phase 2</div>
          <h1 style={styles.title}>Loading Route {routeLabel}...</h1>
          <p style={styles.subtitle}>Reading extracted official route data.</p>
        </section>
      </main>
    );
  }

  return (
    <main style={styles.page}>
      <section style={styles.hero}>
        <Link href="/routes" style={styles.backLink}>
          Back to Surrey routes
        </Link>

        <div style={styles.kicker}>UniBus UK Phase 2</div>
        <h1 style={styles.title}>Route {routeData.route}</h1>

        <p style={styles.subtitle}>
          {routeData.area}. Official route data extracted for the Surrey
          multi-route pilot.
        </p>

        <div style={styles.badge}>Official data extracted</div>
      </section>

      <section style={styles.statsGrid}>
        <div style={styles.statCard}>
          <strong>{summary.uniqueStopCount}</strong>
          <span>Unique stops</span>
        </div>

        <div style={styles.statCard}>
          <strong>{routeData.directions.length}</strong>
          <span>Direction variants</span>
        </div>

        <div style={styles.statCard}>
          <strong>{routeData.gtfs?.selectedTripCount ?? "-"}</strong>
          <span>GTFS trips analysed</span>
        </div>

        <div style={styles.statCard}>
          <strong>{routeData.gtfs?.routeId ?? summary.routeId}</strong>
          <span>GTFS route ID</span>
        </div>
      </section>

      <section style={styles.card}>
        <div style={styles.kicker}>Scalability proof</div>
        <h2 style={styles.sectionTitle}>Why this matters</h2>
        <p style={styles.bodyText}>
          <strong>Route {routeData.route}</strong> proves UniBus is no longer
          only a hard-coded Route 1 app. The system can ingest official
          transport data, structure stops, directions and coordinates, then
          prepare the route for maps and journey planning.
        </p>
      </section>

      <section style={styles.card}>
        <div style={styles.kicker}>Direction variants</div>
        <h2 style={styles.sectionTitle}>
          Choose a Route {routeData.route} variant
        </h2>

        <div style={styles.directionGrid}>
          {routeData.directions.map((direction) => (
            <button
              key={direction.id}
              type="button"
              onClick={() => setSelectedId(direction.id)}
              style={{
                ...styles.directionButton,
                ...(selectedDirection?.id === direction.id
                  ? styles.directionButtonActive
                  : {}),
              }}
            >
              <strong>{direction.name}</strong>
              <span>{direction.stopCount} stops</span>
            </button>
          ))}
        </div>
      </section>

      {mapData && selectedDirection ? (
        <section style={styles.card}>
          <div style={styles.kicker}>Generated map preview</div>
          <h2 style={styles.sectionTitle}>Route shape from extracted stops</h2>
          <p style={styles.bodyText}>
            This preview is generated from the official stop coordinates in the
            extracted Route {routeData.route} dataset.
          </p>

          <div style={styles.mapShell}>
            <svg
              viewBox={`0 0 ${mapData.width} ${mapData.height}`}
              role="img"
              aria-label={`Route ${routeData.route} ${selectedDirection.name} map preview`}
              style={styles.mapSvg}
            >
              <rect
                x="0"
                y="0"
                width={mapData.width}
                height={mapData.height}
                rx="24"
                fill="#eff6ff"
              />

              <polyline
                points={mapData.line}
                fill="none"
                stroke="#2563eb"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {mapData.points.map((point) => {
                const isStart = point.index === 0;
                const isEnd = point.index === mapData.points.length - 1;

                return (
                  <circle
                    key={`${point.stop.atcoCode}-${point.index}`}
                    cx={point.x}
                    cy={point.y}
                    r={isStart || isEnd ? 8 : 3.5}
                    fill={isStart ? "#16a34a" : isEnd ? "#dc2626" : "#1d4ed8"}
                    stroke="white"
                    strokeWidth={isStart || isEnd ? 3 : 1.5}
                  />
                );
              })}
            </svg>
          </div>

          <div style={styles.mapLegend}>
            <span>Green = first stop</span>
            <span>Blue = intermediate stops</span>
            <span>Red = final stop</span>
          </div>
        </section>
      ) : null}

      {selectedDirection ? (
        <section style={styles.card}>
          <div style={styles.kicker}>Stop sequence</div>
          <h2 style={styles.sectionTitle}>{selectedDirection.name}</h2>

          <div style={styles.stopList}>
            {selectedDirection.stops.map((stop) => (
              <div
                key={`${selectedDirection.id}-${stop.atcoCode}`}
                style={styles.stopRow}
              >
                <div style={styles.stopNumber}>{stop.sequence + 1}</div>

                <div style={styles.stopMain}>
                  <strong>{stop.name}</strong>
                  <span>
                    ATCO {stop.atcoCode}
                    {stop.naptanCode ? ` · NaPTAN ${stop.naptanCode}` : ""}
                  </span>
                </div>

                <div style={styles.stopCoords}>
                  {stop.lat.toFixed(5)}, {stop.lon.toFixed(5)}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </main>
  );
}

const styles: Record<string, CSSProperties> = {
  page: {
    minHeight: "100vh",
    padding: "28px 18px 48px",
    background: "linear-gradient(180deg, #eff6ff 0%, #f8fafc 50%, #ffffff 100%)",
    color: "#0f172a",
  },
  hero: {
    maxWidth: 1080,
    margin: "0 auto 18px",
    borderRadius: 32,
    padding: 24,
    background:
      "linear-gradient(135deg, rgba(15,23,42,0.96), rgba(30,64,175,0.92))",
    color: "white",
    boxShadow: "0 28px 80px rgba(15,23,42,0.22)",
  },
  backLink: {
    display: "inline-flex",
    marginBottom: 18,
    color: "rgba(219,234,254,0.96)",
    fontSize: 13,
    fontWeight: 800,
    textDecoration: "none",
  },
  kicker: {
    fontSize: 12,
    fontWeight: 900,
    letterSpacing: "0.14em",
    textTransform: "uppercase",
    color: "#60a5fa",
    marginBottom: 8,
  },
  title: {
    margin: 0,
    fontSize: 42,
    lineHeight: 1.02,
    letterSpacing: "-0.05em",
  },
  subtitle: {
    margin: "12px 0 0",
    maxWidth: 760,
    fontSize: 15,
    lineHeight: 1.6,
    color: "rgba(226,232,240,0.92)",
  },
  badge: {
    display: "inline-flex",
    marginTop: 16,
    borderRadius: 999,
    padding: "10px 14px",
    fontSize: 12,
    fontWeight: 900,
    color: "#bbf7d0",
    background: "rgba(22,101,52,0.35)",
  },
  statsGrid: {
    maxWidth: 1080,
    margin: "0 auto 18px",
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: 12,
  },
  statCard: {
    borderRadius: 24,
    padding: 18,
    background: "rgba(255,255,255,0.96)",
    border: "1px solid rgba(148,163,184,0.22)",
    boxShadow: "0 16px 45px rgba(15,23,42,0.08)",
    display: "grid",
    gap: 4,
  },
  card: {
    maxWidth: 1080,
    margin: "18px auto 0",
    borderRadius: 28,
    padding: 22,
    border: "1px solid rgba(148,163,184,0.22)",
    background: "rgba(255,255,255,0.94)",
    boxShadow: "0 24px 70px rgba(15,23,42,0.1)",
  },
  sectionTitle: {
    margin: 0,
    fontSize: 24,
    color: "#0f172a",
  },
  bodyText: {
    margin: "10px 0 0",
    fontSize: 14,
    lineHeight: 1.6,
    color: "#475569",
  },
  directionGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
    gap: 12,
    marginTop: 16,
  },
  directionButton: {
    textAlign: "left",
    borderRadius: 20,
    border: "1px solid rgba(203,213,225,0.9)",
    background: "#ffffff",
    padding: 14,
    cursor: "pointer",
    display: "grid",
    gap: 6,
    color: "#0f172a",
  },
  directionButtonActive: {
    border: "1px solid rgba(37,99,235,0.55)",
    background: "linear-gradient(145deg, rgba(239,246,255,0.98), #ffffff)",
  },
  mapShell: {
    marginTop: 16,
    borderRadius: 24,
    padding: 12,
    background: "#f8fafc",
    border: "1px solid rgba(203,213,225,0.9)",
    overflow: "hidden",
  },
  mapSvg: {
    width: "100%",
    height: "auto",
    display: "block",
  },
  mapLegend: {
    marginTop: 12,
    display: "flex",
    gap: 12,
    flexWrap: "wrap",
    fontSize: 12,
    fontWeight: 800,
    color: "#64748b",
  },
  stopList: {
    marginTop: 16,
    display: "grid",
    gap: 10,
  },
  stopRow: {
    display: "grid",
    gridTemplateColumns: "44px minmax(0, 1fr) auto",
    gap: 12,
    alignItems: "center",
    borderRadius: 18,
    padding: 12,
    background: "#f8fafc",
    border: "1px solid rgba(226,232,240,0.95)",
  },
  stopNumber: {
    width: 34,
    height: 34,
    borderRadius: 999,
    display: "grid",
    placeItems: "center",
    background: "#dbeafe",
    color: "#1e40af",
    fontSize: 12,
    fontWeight: 950,
  },
  stopMain: {
    minWidth: 0,
    display: "grid",
    gap: 4,
    fontSize: 14,
    color: "#0f172a",
  },
  stopCoords: {
    fontSize: 12,
    fontWeight: 800,
    color: "#64748b",
    whiteSpace: "nowrap",
  },
};