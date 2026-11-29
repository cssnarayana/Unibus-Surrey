"use client";

import {
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { useLiveVehicles } from "@/hooks/useLiveVehicles";

function formatAge(
  ageSeconds: number | undefined,
): string {
  if (ageSeconds === undefined) {
    return "Unknown";
  }

  if (ageSeconds < 60) {
    return `${ageSeconds}s`;
  }

  const minutes = Math.floor(ageSeconds / 60);

  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  return `${hours}h`;
}

function formatLabel(
  value: string | undefined,
): string {
  if (!value) {
    return "Unknown";
  }

  return value
    .replaceAll("_", " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getFreshnessStyle(
  freshness: string,
): {
  color: string;
  background: string;
  border: string;
} {
  switch (freshness) {
    case "live":
      return {
        color: "#BDEFCF",
        background: "rgba(34, 199, 122, 0.16)",
        border: "1px solid rgba(34, 199, 122, 0.35)",
      };

    case "delayed":
      return {
        color: "#F4C895",
        background: "rgba(233, 139, 58, 0.16)",
        border: "1px solid rgba(233, 139, 58, 0.35)",
      };

    case "stale":
      return {
        color: "#F4C6A0",
        background: "rgba(217,111,47, 0.16)",
        border: "1px solid rgba(233,139,58, 0.35)",
      };

    default:
      return {
        color: "#B7C0BA",
        background: "rgba(113, 124, 117, 0.16)",
        border: "1px solid rgba(154, 164, 157, 0.35)",
      };
  }
}

export default function SurreyLivePanel() {
  const {
    data,
    loading,
    refreshing,
    error,
    refresh,
  } = useLiveVehicles({
    pollIntervalMs: 20_000,
  });

  const [
    selectedOperator,
    setSelectedOperator,
  ] = useState("all");

  const filteredVehicles = useMemo(() => {
    if (!data) {
      return [];
    }

    if (selectedOperator === "all") {
      return data.vehicles;
    }

    return data.vehicles.filter(
      (vehicle) =>
        vehicle.operatorRef ===
        selectedOperator,
    );
  }, [data, selectedOperator]);

  if (loading && !data) {
    return (
      <main style={styles.page}>
        <section style={styles.shell}>
          <h1 style={styles.title}>
            Live buses across Surrey
          </h1>

          <p style={styles.mutedText}>
            Loading live buses…
          </p>
        </section>
      </main>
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
              See current buses by operator.
            </p>

            {data && (
              <p style={styles.updatedText}>
                Updated:{" "}
                {new Date(
                  data.generatedAt,
                ).toLocaleTimeString('en-GB', { timeZone: 'Europe/London' })}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              void refresh();
            }}
            disabled={refreshing}
            style={{
              ...styles.refreshButton,
              opacity: refreshing ? 0.65 : 1,
              cursor: refreshing
                ? "wait"
                : "pointer",
            }}
          >
            {refreshing
              ? "Refreshing…"
              : "Refresh"}
          </button>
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

        {data && (
          <>
            <section style={styles.summaryGrid}>
              <SummaryCard
                label="Buses"
                value={data.totalVehicles}
              />

              <SummaryCard
                label="Operators"
                value={data.totalOperators}
              />

              <SummaryCard
                label="Live"
                value={
                  data.vehiclesByFreshness.live
                }
              />

              <SummaryCard
                label="Recent"
                value={
                  data.vehiclesByFreshness.delayed
                }
              />

              <SummaryCard
                label="Older"
                value={
                  data.vehiclesByFreshness.stale
                }
              />

              <SummaryCard
                label="Not shown"
                value={data.excludedUnavailable}
              />
            </section>

            <section style={styles.controls}>
              <div>
                <label
                  htmlFor="operator-filter"
                  style={styles.label}
                >
                  Operator
                </label>

                <select
                  id="operator-filter"
                  value={selectedOperator}
                  onChange={(event) => {
                    setSelectedOperator(
                      event.target.value,
                    );
                  }}
                  style={styles.select}
                >
                  <option value="all">
                    All operators
                  </option>

                  {data.operators.map(
                    (operatorRef) => (
                      <option
                        key={operatorRef}
                        value={operatorRef}
                      >
                        {operatorRef} (
                        {data
                          .vehiclesByOperator[
                          operatorRef
                        ] ?? 0}
                        )
                      </option>
                    ),
                  )}
                </select>
              </div>

              <div style={styles.resultSummary}>
                Showing{" "}
                <strong>
                  {filteredVehicles.length}
                </strong>{" "}
                current bus
                {filteredVehicles.length === 1
                  ? ""
                  : "s"}
              </div>
            </section>

            <section style={styles.tableCard}>
              <div style={styles.tableScroller}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <TableHeading>
                        Operator
                      </TableHeading>

                      <TableHeading>
                        Route
                      </TableHeading>

                      <TableHeading>
                        Destination
                      </TableHeading>

                      <TableHeading>
                        Status
                      </TableHeading>

                      <TableHeading>
                        Age
                      </TableHeading>

                      <TableHeading>
                        Location
                      </TableHeading>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredVehicles.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          style={styles.emptyCell}
                        >
                          No current buss match
                          this operator.
                        </td>
                      </tr>
                    ) : (
                      filteredVehicles
                        .slice(0, 50)
                        .map((vehicle) => (
                          <tr
                            key={
                              vehicle.vehicleKey
                            }
                          >
                            <TableCell>
                              <strong>
                                {
                                  vehicle.operatorRef
                                }
                              </strong>
                            </TableCell>

                            <TableCell>
                              {formatLabel(
                                vehicle.publishedLineName ??
                                  vehicle.lineRef,
                              )}
                            </TableCell>

                            <TableCell>
                              {formatLabel(
                                vehicle.destinationName,
                              )}
                            </TableCell>

                            <TableCell>
                              <FreshnessBadge
                                freshness={
                                  vehicle.freshness
                                }
                              />
                            </TableCell>

                            <TableCell>
                              {formatAge(
                                vehicle.ageSeconds,
                              )}
                            </TableCell>

                            <TableCell>
                              <span
                                style={
                                  styles.coordinateText
                                }
                              >
                                {vehicle.latitude.toFixed(
                                  5,
                                )}
                                ,{" "}
                                {vehicle.longitude.toFixed(
                                  5,
                                )}
                              </span>
                            </TableCell>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>

              {filteredVehicles.length > 50 && (
                <p style={styles.tableNote}>
                  Showing the first 50 buses.
                </p>
              )}
            </section>
          </>
        )}
      </section>
    </main>
  );
}

function SummaryCard({
  label,
  value,
}: {
  label: string;
  value: number;
}) {
  return (
    <article style={styles.summaryCard}>
      <span style={styles.summaryLabel}>
        {label}
      </span>

      <strong style={styles.summaryValue}>
        {value}
      </strong>
    </article>
  );
}

function FreshnessBadge({
  freshness,
}: {
  freshness: string;
}) {
  const badgeStyle =
    getFreshnessStyle(freshness);

  return (
    <span
      style={{
        ...styles.badge,
        ...badgeStyle,
      }}
    >
      {freshness}
    </span>
  );
}

function TableHeading({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <th style={styles.tableHeading}>
      {children}
    </th>
  );
}

function TableCell({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <td style={styles.tableCell}>
      {children}
    </td>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background:
      "linear-gradient(180deg, #090D0B 0%, #101512 100%)",
    color: "#FAFAF5",
    padding: "32px 20px 56px",
    fontFamily:
      "Arial, Helvetica, sans-serif",
  },

  shell: {
    width: "100%",
    maxWidth: 1200,
    margin: "0 auto",
  },

  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 20,
    marginBottom: 28,
  },

  eyebrow: {
    margin: "0 0 8px",
    color: "#F7C85F",
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: "0.12em",
    textTransform:
      "uppercase" as const,
  },

  title: {
    margin: 0,
    color: "#FAFAF5",
    fontSize: 34,
    lineHeight: 1.15,
  },

  subtitle: {
    margin: "8px 0 0",
    color: "#B7C0BA",
    fontSize: 16,
  },

  updatedText: {
    margin: "8px 0 0",
    color: "#8F9992",
    fontSize: 14,
  },

  mutedText: {
    color: "#8F9992",
  },

  refreshButton: {
    border: "1px solid #F4B942",
    borderRadius: 8,
    background: "#F4B942",
    color: "#151A18",
    padding: "11px 18px",
    fontWeight: 700,
    boxShadow:
      "0 8px 24px rgba(244, 185, 66, 0.22)",
  },

  errorBox: {
    display: "grid",
    gap: 5,
    marginBottom: 22,
    padding: 14,
    border:
      "1px solid rgba(248, 113, 113, 0.55)",
    borderRadius: 8,
    background:
      "rgba(127, 29, 29, 0.24)",
    color: "#F4C0C4",
  },

  summaryGrid: {
    display: "grid",
    gridTemplateColumns:
      "repeat(auto-fit, minmax(150px, 1fr))",
    gap: 12,
    marginBottom: 24,
  },

  summaryCard: {
    display: "grid",
    gap: 8,
    minHeight: 92,
    padding: 16,
    border: "1px solid #2A332F",
    borderRadius: 10,
    background:
      "rgba(21, 26, 24, 0.88)",
    boxShadow:
      "0 10px 30px rgba(0, 0, 0, 0.16)",
  },

  summaryLabel: {
    color: "#8F9992",
    fontSize: 13,
  },

  summaryValue: {
    color: "#FAFAF5",
    fontSize: 28,
    lineHeight: 1,
  },

  controls: {
    display: "flex",
    flexWrap: "wrap" as const,
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: 16,
    marginBottom: 18,
  },

  label: {
    display: "block",
    marginBottom: 7,
    color: "#E7EBE7",
    fontSize: 14,
    fontWeight: 700,
  },

  select: {
    minWidth: 250,
    padding: "10px 12px",
    border: "1px solid #56615A",
    borderRadius: 8,
    background: "#FAFAF5",
    color: "#171C19",
    fontSize: 15,
  },

  resultSummary: {
    color: "#B7C0BA",
    fontSize: 15,
  },

  tableCard: {
    overflow: "hidden",
    border: "1px solid #222A26",
    borderRadius: 12,
    background:
      "rgba(21, 26, 24, 0.86)",
    boxShadow:
      "0 16px 40px rgba(0, 0, 0, 0.18)",
  },

  tableScroller: {
    overflowX: "auto" as const,
  },

  table: {
    width: "100%",
    minWidth: 820,
    borderCollapse:
      "collapse" as const,
  },

  tableHeading: {
    padding: "13px 14px",
    borderBottom: "1px solid #343D38",
    background: "#1A211E",
    color: "#B7C0BA",
    textAlign: "left" as const,
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: "0.02em",
  },

  tableCell: {
    padding: "13px 14px",
    borderBottom: "1px solid #222A26",
    color: "#E7EBE7",
    fontSize: 14,
    verticalAlign: "middle" as const,
  },

  emptyCell: {
    padding: 28,
    color: "#8F9992",
    textAlign: "center" as const,
  },

  badge: {
    display: "inline-flex",
    alignItems: "center",
    borderRadius: 999,
    padding: "4px 9px",
    fontSize: 12,
    fontWeight: 700,
    textTransform:
      "capitalize" as const,
  },

  coordinateText: {
    color: "#F7DFA3",
    fontFamily:
      "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: 13,
  },

  tableNote: {
    margin: 0,
    padding: "12px 14px",
    borderTop: "1px solid #222A26",
    color: "#8F9992",
    fontSize: 13,
  },
} as const;