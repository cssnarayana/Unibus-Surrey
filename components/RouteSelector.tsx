"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { CSSProperties } from "react";
import type { UniBusRoute, UniBusRoutesIndex } from "@/types/unibusRoutes";

type RouteSelectorProps = {
  selectedRoute?: string;
  onRouteSelect?: (route: UniBusRoute) => void;
};

export default function RouteSelector({
  selectedRoute = "1",
  onRouteSelect,
}: RouteSelectorProps) {
  const router = useRouter();

  const [data, setData] = useState<UniBusRoutesIndex | null>(null);
  const [error, setError] = useState<string>("");
  const [extractedRoutes, setExtractedRoutes] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;

    async function loadRoutes() {
      try {
        const response = await fetch("/data/routes/surrey-routes-index.json", {
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error(`Route index failed: ${response.status}`);
        }

        const json = (await response.json()) as UniBusRoutesIndex;
        const extractedResponse = await fetch(
        "/data/routes/generated/extracted-routes.json",
       { cache: "no-store" },
        );

const extractedJson = extractedResponse.ok
  ? ((await extractedResponse.json()) as { routes?: string[] })
  : { routes: [] };

        if (alive) {
        setData(json);
        setExtractedRoutes(extractedJson.routes ?? []);
        setError("");
        }
      } catch (err) {
        if (alive) {
          setError(
            err instanceof Error ? err.message : "Unable to load route index",
          );
        }
      }
    }

    loadRoutes();

    return () => {
      alive = false;
    };
  }, []);

  const sortedRoutes = useMemo(() => {
    return [...(data?.routes ?? [])].sort((a, b) => a.priority - b.priority);
  }, [data]);

  if (error) {
    return (
      <section style={styles.card}>
        <div style={styles.kicker}>Surrey routes</div>
        <h2 style={styles.title}>Routes unavailable</h2>
        <p style={styles.muted}>{error}</p>
      </section>
    );
  }

  if (!data) {
    return (
      <section style={styles.card}>
        <div style={styles.kicker}>Surrey routes</div>
        <h2 style={styles.title}>Loading routes…</h2>
        <p style={styles.muted}>Getting Surrey routes ready.</p>
      </section>
    );
  }

  return (
    <section style={styles.card}>
      <div style={styles.topRow}>
        <div>
          <div style={styles.kicker}>Surrey routes</div>
          <h2 style={styles.title}>Choose a route</h2>
          <p style={styles.muted}>
  Browse bus routes across Surrey.
</p>
        </div>

        <div style={styles.badge}>{sortedRoutes.length} routes</div>
        </div>

      <div style={styles.grid}>
        {sortedRoutes.map((route) => {
          const active = route.route === selectedRoute;
          const isLive = route.status === "active-mvp";
          const isExtracted = !isLive && extractedRoutes.includes(route.route);
          const isPlanned = !isLive && !isExtracted && route.status === "planned";

          return (
            <button
              key={route.route}
              type="button"
              onClick={() => {
              if (extractedRoutes.includes(route.route)) {
              router.push(`/routes/${route.route}`);
              return;
              }

                onRouteSelect?.(route);
              }}
              style={{
                ...styles.routeButton,
                ...(active ? styles.routeButtonActive : {}),
              }}
            >
              <div style={styles.routeHeader}>
                <span style={styles.routeNumber}>
                  {route.route}
                  {route.nightRoute ? ` / ${route.nightRoute}` : ""}
                </span>

                <span
                  style={{
                    ...styles.statusPill,
                    ...(isLive
                      ? styles.statusLive
                      : isExtracted
                        ? styles.statusExtracted
                        : isPlanned
                          ? styles.statusPlanned
                          : styles.statusFuture),
                  }}
                >
                  {isLive
                    ? "Live"
                    : isExtracted
                      ? "Available"
                      : isPlanned
                        ? "Coming soon"
                        : "Coming soon"}
                </span>
              </div>

              <div style={styles.area}>{route.area}</div>
              <div style={styles.operator}>{route.operator}</div>

              {extractedRoutes.includes(route.route) ? (
             <div style={styles.routeLink}>View route →</div>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  card: {
    width: "100%",
    borderRadius: 28,
    padding: 20,
    border: "1px solid rgba(183, 192, 186, 0.22)",
    background:
      "linear-gradient(145deg, rgba(28,35,32,.98), rgba(18,23,20,.98))",
    boxShadow: "0 24px 70px rgba(21, 26, 24, 0.12)",
  },
  topRow: {
    display: "flex",
    justifyContent: "space-between",
    gap: 16,
    alignItems: "flex-start",
    marginBottom: 16,
  },
  kicker: {
    fontSize: 12,
    fontWeight: 800,
    letterSpacing: "0.14em",
    textTransform: "uppercase",
    color: "#F4B942",
    marginBottom: 6,
  },
  title: {
    margin: 0,
    fontSize: 22,
    lineHeight: 1.15,
    color: "#FAFAF5",
  },
  muted: {
    margin: "8px 0 0",
    fontSize: 14,
    lineHeight: 1.45,
    color: "#8F9992",
  },
  badge: {
    flexShrink: 0,
    borderRadius: 999,
    padding: "8px 12px",
    fontSize: 12,
    fontWeight: 800,
    color: "#F7DFA3",
    background: "rgba(244,185,66,.14)",
    border: "1px solid rgba(244,185,66,.28)",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: 12,
  },
  routeButton: {
    textAlign: "left",
    border: "1px solid rgba(183, 192, 186, 0.18)",
    borderRadius: 22,
    padding: 14,
    background: "rgba(21,26,24,.92)",
    cursor: "pointer",
    boxShadow: "0 12px 30px rgba(21, 26, 24, 0.06)",
  },
  routeButtonActive: {
    border: "1px solid rgba(244, 185, 66, 0.55)",
    background: "linear-gradient(145deg, rgba(244,185,66,.12), rgba(28,35,32,.98))",
    boxShadow: "0 18px 40px rgba(244, 185, 66, 0.14)",
  },
  routeLink: {
    marginTop: 12,
    display: "inline-flex",
    width: "fit-content",
    borderRadius: 999,
    padding: "8px 11px",
    background: "#F4B942",
    color: "#151A18",
    fontSize: 12,
    fontWeight: 900,
    boxShadow: "0 10px 24px rgba(244, 185, 66, 0.22)",
  },
  routeHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
    marginBottom: 8,
  },
  routeNumber: {
    fontSize: 22,
    fontWeight: 900,
    color: "#FAFAF5",
  },
  statusPill: {
    borderRadius: 999,
    padding: "5px 8px",
    fontSize: 10,
    fontWeight: 900,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  },
  statusLive: {
    color: "#17683F",
    background: "rgba(34,199,122,.14)",
  },
  statusExtracted: {
    color: "#C89024",
    background: "rgba(244,185,66,.14)",
  },
  statusPlanned: {
    color: "#8C4A1F",
    background: "rgba(233,139,58,.14)",
  },
  statusFuture: {
    color: "#56615A",
    background: "rgba(183,192,186,.10)",
  },
  area: {
    fontSize: 14,
    fontWeight: 800,
    color: "#E7EBE7",
    marginBottom: 4,
  },
  operator: {
    fontSize: 12,
    fontWeight: 700,
    color: "#F4B942",
    marginBottom: 8,
  },
  notes: {
    margin: 0,
    fontSize: 12,
    lineHeight: 1.4,
    color: "#8F9992",
  },
};