#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();

await loadEnvFile(path.resolve(ROOT, '.env.local'));
await loadEnvFile(path.resolve(ROOT, '.env'));

const HISTORY_ROOT = path.resolve(
  ROOT,
  process.env.HISTORY_ROOT ?? 'data/history',
);

const INTERVAL_SECONDS = positiveInt(
  process.env.WEATHER_INTERVAL_SECONDS,
  900,
);

const REQUEST_TIMEOUT_MS = positiveInt(
  process.env.WEATHER_TIMEOUT_MS,
  20_000,
);

const CONCURRENCY = positiveInt(
  process.env.WEATHER_CONCURRENCY,
  3,
);

const ONCE = process.argv.includes('--once');

const API_KEY =
  process.env.WEATHER_API_KEY ??
  process.env.OPENWEATHER_API_KEY ??
  '';

if (!API_KEY) {
  console.error(
    'Missing WEATHER_API_KEY or OPENWEATHER_API_KEY. ' +
      'Add it to .env.local or the process environment.',
  );
  process.exit(1);
}

const DEFAULT_LOCATIONS = [
  {
    locationId: 'guildford',
    locationName: 'Guildford',
    latitude: 51.2362,
    longitude: -0.5704,
  },
  {
    locationId: 'woking',
    locationName: 'Woking',
    latitude: 51.3168,
    longitude: -0.5600,
  },
  {
    locationId: 'camberley',
    locationName: 'Camberley',
    latitude: 51.3350,
    longitude: -0.7420,
  },
  {
    locationId: 'epsom',
    locationName: 'Epsom',
    latitude: 51.3309,
    longitude: -0.2701,
  },
  {
    locationId: 'redhill',
    locationName: 'Redhill',
    latitude: 51.2405,
    longitude: -0.1707,
  },
  {
    locationId: 'gatwick',
    locationName: 'Gatwick',
    latitude: 51.1537,
    longitude: -0.1821,
  },
];

const LOCATIONS = loadLocations();

let stopping = false;

process.on('SIGINT', () => {
  stopping = true;
  console.log('\nStopping after the current weather cycle...');
});

process.on('SIGTERM', () => {
  stopping = true;
  console.log('\nStopping after the current weather cycle...');
});

console.log('UniBus multi-location weather collector v2');
console.log(`Locations: ${LOCATIONS.length}`);
console.table(
  LOCATIONS.map((location) => ({
    locationId: location.locationId,
    locationName: location.locationName,
    latitude: location.latitude,
    longitude: location.longitude,
  })),
);
console.log(`Interval: ${INTERVAL_SECONDS}s`);
console.log(`Timeout: ${REQUEST_TIMEOUT_MS}ms`);
console.log(`Concurrency: ${CONCURRENCY}`);
console.log(`One cycle: ${ONCE}`);

do {
  const cycleStartedAt = new Date();

  const results = await mapWithConcurrency(
    LOCATIONS,
    CONCURRENCY,
    (location) => collectLocation(location, cycleStartedAt),
  );

  const successful = results.filter((result) => result.success).length;
  const failed = results.length - successful;
  const newObservations = results.filter(
    (result) => result.newObservation,
  ).length;

  console.log(
    `[${new Date().toISOString()}] ` +
      `cycle complete locations=${results.length} ` +
      `successful=${successful} failed=${failed} ` +
      `new=${newObservations}`,
  );

  for (const result of results) {
    console.log(
      `  ${result.locationId}: ` +
        `success=${result.success} ` +
        `new=${result.newObservation} ` +
        `latencyMs=${result.latencyMs}` +
        (result.error ? ` error=${result.error}` : ''),
    );
  }

  if (ONCE || stopping) {
    break;
  }

  await sleepUntil(
    cycleStartedAt.getTime() + INTERVAL_SECONDS * 1000,
  );
} while (!stopping);

async function collectLocation(location, cycleStartedAt) {
  const startedAt = cycleStartedAt.toISOString();

  const url = new URL(
    'https://api.openweathermap.org/data/2.5/weather',
  );

  url.searchParams.set('lat', String(location.latitude));
  url.searchParams.set('lon', String(location.longitude));
  url.searchParams.set('appid', API_KEY);
  url.searchParams.set('units', 'metric');

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  let httpStatus = null;
  let responsePayload = null;
  let error = null;

  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'UniBus-Dissertation-Weather-Collector/2.0',
      },
    });

    httpStatus = response.status;

    if (!response.ok) {
      const body = await response.text();

      throw new Error(
        `OpenWeather HTTP ${response.status}: ` +
          body.slice(0, 300),
      );
    }

    responsePayload = await response.json();
  } catch (caught) {
    error =
      caught instanceof Error
        ? caught.name === 'AbortError'
          ? `Request timed out after ${REQUEST_TIMEOUT_MS}ms`
          : caught.message
        : 'Unknown weather request failure';
  } finally {
    clearTimeout(timeout);
  }

  const completedAt = new Date();
  const latencyMs =
    completedAt.getTime() - cycleStartedAt.getTime();

  const dateKey = utcDateKey(completedAt);

  const feedCheck = {
    provider: 'openweathermap',
    locationId: location.locationId,
    locationName: location.locationName,
    latitude: location.latitude,
    longitude: location.longitude,
    startedAt,
    completedAt: completedAt.toISOString(),
    latencyMs,
    httpStatus,
    success: !error,
    error,
    collectorVersion: '2.0.0',
  };

  await appendNdjson(
    path.join(
      HISTORY_ROOT,
      'weather-feed-checks',
      `${dateKey}.ndjson`,
    ),
    feedCheck,
  );

  if (error || !responsePayload) {
    return {
      locationId: location.locationId,
      success: false,
      newObservation: false,
      latencyMs,
      error,
    };
  }

  const observation = normaliseWeather(
    responsePayload,
    location,
    completedAt.toISOString(),
  );

  const seenFile = path.join(
    HISTORY_ROOT,
    'weather-seen',
    `${dateKey}.txt`,
  );

  const alreadySeen = await lineExists(
    seenFile,
    observation.observationId,
  );

  if (!alreadySeen) {
    await appendNdjson(
      path.join(
        HISTORY_ROOT,
        'weather-observations',
        `${dateKey}.ndjson`,
      ),
      observation,
    );

    await appendLine(
      seenFile,
      observation.observationId,
    );
  }

  await writeJsonAtomic(
    path.join(
      HISTORY_ROOT,
      'weather-latest',
      `${location.locationId}.json`,
    ),
    observation,
  );

  return {
    locationId: location.locationId,
    success: true,
    newObservation: !alreadySeen,
    latencyMs,
    error: null,
  };
}

function normaliseWeather(data, location, retrievedAt) {
  const sourceObservedAt = unixSecondsToIso(data.dt);

  const rain1hMm = finiteOrNull(data.rain?.['1h']);
  const rain3hMm = finiteOrNull(data.rain?.['3h']);
  const snow1hMm = finiteOrNull(data.snow?.['1h']);
  const snow3hMm = finiteOrNull(data.snow?.['3h']);

  const weather = Array.isArray(data.weather)
    ? data.weather[0] ?? {}
    : {};

  const stableIdentity = JSON.stringify({
    provider: 'openweathermap',
    locationId: location.locationId,
    sourceObservedAt,
    tempC: finiteOrNull(data.main?.temp),
    conditionId: finiteOrNull(weather.id),
    rain1hMm,
    snow1hMm,
  });

  return {
    observationId: sha256(stableIdentity),
    provider: 'openweathermap',

    locationId: location.locationId,
    locationName: location.locationName,

    latitude: location.latitude,
    longitude: location.longitude,

    sourceLatitude:
      finiteOrNull(data.coord?.lat) ?? location.latitude,

    sourceLongitude:
      finiteOrNull(data.coord?.lon) ?? location.longitude,

    retrievedAt,
    sourceObservedAt,
    sourceTimezoneOffsetSeconds:
      finiteOrNull(data.timezone),

    temperatureC: finiteOrNull(data.main?.temp),
    feelsLikeC: finiteOrNull(data.main?.feels_like),
    minimumTemperatureC:
      finiteOrNull(data.main?.temp_min),
    maximumTemperatureC:
      finiteOrNull(data.main?.temp_max),

    pressureHpa:
      finiteOrNull(data.main?.pressure),

    seaLevelPressureHpa:
      finiteOrNull(data.main?.sea_level),

    groundLevelPressureHpa:
      finiteOrNull(data.main?.grnd_level),

    humidityPercent:
      finiteOrNull(data.main?.humidity),

    visibilityMetres:
      finiteOrNull(data.visibility),

    windSpeedMetresPerSecond:
      finiteOrNull(data.wind?.speed),

    windDirectionDegrees:
      finiteOrNull(data.wind?.deg),

    windGustMetresPerSecond:
      finiteOrNull(data.wind?.gust),

    cloudCoverPercent:
      finiteOrNull(data.clouds?.all),

    rain1hMm,
    rain3hMm,
    snow1hMm,
    snow3hMm,

    weatherConditionId:
      finiteOrNull(weather.id),

    weatherCondition:
      stringOrNull(weather.main),

    weatherDescription:
      stringOrNull(weather.description),

    weatherIcon:
      stringOrNull(weather.icon),

    sunriseAt:
      unixSecondsToIso(data.sys?.sunrise),

    sunsetAt:
      unixSecondsToIso(data.sys?.sunset),

    collectorVersion: '2.0.0',
  };
}

function loadLocations() {
  const raw = process.env.WEATHER_LOCATIONS_JSON;

  if (!raw) {
    return DEFAULT_LOCATIONS;
  }

  let parsed;

  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `WEATHER_LOCATIONS_JSON is not valid JSON: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(
      'WEATHER_LOCATIONS_JSON must be a non-empty array.',
    );
  }

  const seen = new Set();

  return parsed.map((item, index) => {
    const locationId = String(
      item.locationId ?? '',
    ).trim();

    const locationName = String(
      item.locationName ?? '',
    ).trim();

    const latitude = Number(item.latitude);
    const longitude = Number(item.longitude);

    if (
      !locationId ||
      !locationName ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      throw new Error(
        `Invalid weather location at index ${index}.`,
      );
    }

    if (seen.has(locationId)) {
      throw new Error(
        `Duplicate weather locationId: ${locationId}`,
      );
    }

    seen.add(locationId);

    return {
      locationId,
      locationName,
      latitude,
      longitude,
    };
  });
}

async function loadEnvFile(filePath) {
  try {
    const content = await fs.readFile(
      filePath,
      'utf8',
    );

    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();

      if (!line || line.startsWith('#')) {
        continue;
      }

      const separator = line.indexOf('=');

      if (separator < 1) {
        continue;
      }

      const key = line.slice(0, separator).trim();

      let value = line
        .slice(separator + 1)
        .trim();

      if (
        (value.startsWith('"') &&
          value.endsWith('"')) ||
        (value.startsWith("'") &&
          value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (!(key in process.env)) {
        process.env[key] = value;
      }
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      throw error;
    }
  }
}

async function appendNdjson(filePath, value) {
  await ensureParent(filePath);

  await fs.appendFile(
    filePath,
    `${JSON.stringify(value)}\n`,
    'utf8',
  );
}

async function appendLine(filePath, value) {
  await ensureParent(filePath);

  await fs.appendFile(
    filePath,
    `${value}\n`,
    'utf8',
  );
}

async function lineExists(filePath, target) {
  try {
    const content = await fs.readFile(
      filePath,
      'utf8',
    );

    return content
      .split(/\r?\n/)
      .includes(target);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

async function writeJsonAtomic(filePath, value) {
  await ensureParent(filePath);

  const temporary = `${filePath}.${process.pid}.tmp`;

  await fs.writeFile(
    temporary,
    `${JSON.stringify(value, null, 2)}\n`,
    'utf8',
  );

  await fs.rename(temporary, filePath);
}

async function ensureParent(filePath) {
  await fs.mkdir(
    path.dirname(filePath),
    { recursive: true },
  );
}

async function mapWithConcurrency(
  values,
  concurrency,
  worker,
) {
  const results = new Array(values.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;

      try {
        results[index] = await worker(values[index]);
      } catch (error) {
        results[index] = {
          locationId:
            values[index]?.locationId ?? `index-${index}`,
          success: false,
          newObservation: false,
          latencyMs: 0,
          error:
            error instanceof Error
              ? error.message
              : String(error),
        };
      }
    }
  }

  await Promise.all(
    Array.from(
      {
        length: Math.min(
          concurrency,
          values.length,
        ),
      },
      () => runWorker(),
    ),
  );

  return results;
}

function positiveInt(value, fallback) {
  const number = Number.parseInt(
    String(value ?? ''),
    10,
  );

  return Number.isInteger(number) && number > 0
    ? number
    : fallback;
}

function finiteOrNull(value) {
  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function stringOrNull(value) {
  if (
    typeof value !== 'string' ||
    value.trim() === ''
  ) {
    return null;
  }

  return value.trim();
}

function unixSecondsToIso(value) {
  const seconds = Number(value);

  if (!Number.isFinite(seconds)) {
    return null;
  }

  return new Date(seconds * 1000).toISOString();
}

function utcDateKey(value) {
  return value.toISOString().slice(0, 10);
}

function sha256(value) {
  return crypto
    .createHash('sha256')
    .update(value)
    .digest('hex');
}

async function sleepUntil(targetTime) {
  const delay = Math.max(
    0,
    targetTime - Date.now(),
  );

  await new Promise((resolve) =>
    setTimeout(resolve, delay),
  );
}
