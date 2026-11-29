"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import type { VehiclesApiResponse } from "@/lib/bods/apiResponse";

interface UseLiveVehiclesOptions {
  operatorRef?: string;
  includeUnavailable?: boolean;
  pollIntervalMs?: number;
  enabled?: boolean;
}

interface UseLiveVehiclesResult {
  data: VehiclesApiResponse | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

const DEFAULT_POLL_INTERVAL_MS = 20_000;

export function useLiveVehicles(
  options: UseLiveVehiclesOptions = {},
): UseLiveVehiclesResult {
  const {
    operatorRef,
    includeUnavailable = false,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    enabled = true,
  } = options;

  const [data, setData] =
    useState<VehiclesApiResponse | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [refreshing, setRefreshing] =
    useState(false);

  const [error, setError] =
    useState<string | null>(null);

  const controllerRef =
    useRef<AbortController | null>(null);

  const hasLoadedRef =
    useRef(false);

  const loadVehicles =
    useCallback(async () => {
      controllerRef.current?.abort();

      const controller =
        new AbortController();

      controllerRef.current =
        controller;

      if (hasLoadedRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const parameters =
        new URLSearchParams();

      if (operatorRef) {
        parameters.set(
          "operatorRef",
          operatorRef,
        );
      }

      if (includeUnavailable) {
        parameters.set(
          "includeUnavailable",
          "1",
        );
      }

      const query =
        parameters.toString();

      const endpoint = query
        ? `/api/vehicles?${query}`
        : "/api/vehicles";

      try {
        const response = await fetch(
          endpoint,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );

        const responseBody =
          (await response.json()) as
            | VehiclesApiResponse
            | { error?: string };

        if (!response.ok) {
          throw new Error(
            "error" in responseBody &&
              responseBody.error
              ? responseBody.error
              : `Vehicle API returned ${response.status}`,
          );
        }

        setData(
          responseBody as VehiclesApiResponse,
        );

        setError(null);
        hasLoadedRef.current = true;
      } catch (caughtError) {
        if (
          caughtError instanceof DOMException &&
          caughtError.name ===
            "AbortError"
        ) {
          return;
        }

        setError(
          caughtError instanceof Error
            ? caughtError.message
            : "Unable to load live vehicles",
        );
      } finally {
        if (
          controllerRef.current ===
          controller
        ) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }, [
      includeUnavailable,
      operatorRef,
    ]);

  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.abort();
      return;
    }

    const initialTimer = window.setTimeout(() => {
      void loadVehicles();
    }, 0);

    const pollTimer = window.setInterval(
      () => {
        void loadVehicles();
      },
      pollIntervalMs,
    );

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(pollTimer);
      controllerRef.current?.abort();
    };
  }, [
    enabled,
    loadVehicles,
    pollIntervalMs,
  ]);

  return {
    data,
    loading: enabled ? loading : false,
    refreshing: enabled ? refreshing : false,
    error,
    refresh: loadVehicles,
  };
}