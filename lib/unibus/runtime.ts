import { readFile } from 'node:fs/promises';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { getRuntimeDataPath } from '@/lib/server/runtimeData';
import type {
  FareV3Catalogue,
  RoutePattern,
  StopPlacesFile,
  TimetableFile,
} from '@/lib/unibus/types';

const gunzipAsync = promisify(gunzip);

let stopPlacesPromise: Promise<StopPlacesFile> | null = null;
let routePatternsPromise: Promise<{ patterns: RoutePattern[] }> | null = null;
let fareV3Promise: Promise<FareV3Catalogue> | null = null;
let timetablePromise: Promise<TimetableFile> | null = null;

export function loadStopPlaces(): Promise<StopPlacesFile> {
  if (!stopPlacesPromise) {
    stopPlacesPromise = readJson<StopPlacesFile>(
      getRuntimeDataPath('unibus-stop-places-v1.json'),
    ).catch((error) => {
      stopPlacesPromise = null;
      throw error;
    });
  }
  return stopPlacesPromise;
}

export function loadRoutePatterns(): Promise<{ patterns: RoutePattern[] }> {
  if (!routePatternsPromise) {
    routePatternsPromise = readJson<{ patterns: RoutePattern[] }>(
      getRuntimeDataPath('surrey-route-patterns.json'),
    ).catch((error) => {
      routePatternsPromise = null;
      throw error;
    });
  }
  return routePatternsPromise;
}

export function loadFareV3(): Promise<FareV3Catalogue> {
  if (!fareV3Promise) {
    fareV3Promise = readJson<FareV3Catalogue>(
      getRuntimeDataPath('unibus-fare-catalog-v3.json'),
    ).then((catalogue) => {
      if (catalogue.version !== 3) {
        throw new Error('UniBus Fare V3 catalogue has an unexpected version.');
      }
      return catalogue;
    }).catch((error) => {
      fareV3Promise = null;
      throw error;
    });
  }
  return fareV3Promise;
}

export function loadTimetable(): Promise<TimetableFile> {
  if (!timetablePromise) {
    timetablePromise = readFile(
      getRuntimeDataPath('unibus-timetable-v1.json.gz'),
    )
      .then((buffer) => gunzipAsync(buffer))
      .then((buffer) => JSON.parse(buffer.toString('utf8')) as TimetableFile)
      .catch((error) => {
        timetablePromise = null;
        throw error;
      });
  }
  return timetablePromise;
}

async function readJson<T>(filePath: string): Promise<T> {
  const text = await readFile(filePath, 'utf8');
  return JSON.parse(text) as T;
}
