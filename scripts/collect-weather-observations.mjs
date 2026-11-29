#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const HISTORY_ROOT = path.resolve(ROOT, process.env.HISTORY_ROOT ?? 'data/history');

const INTERVAL_SECONDS = positiveInt(process.env.WEATHER_INTERVAL_SECONDS, 900);
const REQUEST_TIMEOUT_MS = positiveInt(process.env.WEATHER_TIMEOUT_MS, 20_000);

const LOCATION_ID = process.env.WEATHER_LOCATION_ID ?? 'guildford';
const LOCATION_NAME = process.env.WEATHER_LOCATION_NAME ?? 'Guildford, UK';
const LATITUDE = finiteNumber(process.env.WEATHER_LATITUDE, 51.2362);
const LONGITUDE = finiteNumber(process.env.WEATHER_LONGITUDE, -0.5704);

const ONCE = process.argv.includes('--once');

await loadEnvFile(path.resolve(ROOT, '.env.local'));
await loadEnvFile(path.resolve(ROOT, '.env'));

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

let stopping = false;

process.on('SIGINT', () => {
  stopping = true;
  console.log('\nStopping after the current weather cycle...');
});

process.on('SIGTERM', () => {
  stopping = true;
  console.log('\nStopping after the current weather cycle...');
});

console.log('UniBus weather collector');
console.log(`Location: ${LOCATION_NAME} (${LATITUDE}, ${LONGITUDE})`);
console.log(`Interval: ${INTERVAL_SECONDS}s`);
console.log(`Timeout: ${REQUEST_TIMEOUT_MS}ms`);
console.log(`One cycle: ${ONCE}`);

do {
  const cycleStartedAt = new Date();
  const result = await collectOnce(cycleStartedAt);

  console.log(
    `[${new Date().toISOString()}] ` +
    `success=${result.success} new=${result.newObservation} ` +
    `latencyMs=${result.latencyMs}` +
    (result.error ? ` error=${result.error}` : ''),
  );

  if (ONCE || stopping) {
    break;
  }

  await sleepUntil(cycleStartedAt.getTime() + INTERVAL_SECONDS * 1000);
} while (!stopping);

async function collectOnce(cycleStartedAt) {
  const startedAt = cycleStartedAt.toISOString();
  const url = new URL('https://api.openweathermap.org/data/2.5/weather');
  url.searchParams.set('lat', String(LATITUDE));
  url.searchParams.set('lon', String(LONGITUDE));
  url.searchParams.set('appid', API_KEY);
  url.searchParams.set('units', 'metric');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let httpStatus = null;
  let responsePayload = null;
  let error = null;

  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'UniBus-Dissertation-Weather-Collector/1.0',
      },
    });

    httpStatus = response.status;

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `OpenWeather HTTP ${response.status}: ${body.slice(0, 300)}`,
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
  const latencyMs = completedAt.getTime() - cycleStartedAt.getTime();
  const dateKey = utcDateKey(completedAt);

  const feedCheck = {
    provider: 'openweathermap',
    locationId: LOCATION_ID,
    locationName: LOCATION_NAME,
    latitude: LATITUDE,
    longitude: LONGITUDE,
    startedAt,
    completedAt: completedAt.toISOString(),
    latencyMs,
    httpStatus,
    success: !error,
    error,
    collectorVersion: '1.0.0',
  };

  await appendNdjson(
    path.join(HISTORY_ROOT, 'weather-feed-checks', `${dateKey}.ndjson`),
    feedCheck,
  );

  if (error || !responsePayload) {
    return {
      success: false,
      newObservation: false,
      latencyMs,
      error,
    };
  }

  const observation = normaliseWeather(
    responsePayload,
    completedAt.toISOString(),
  );

  const seenFile = path.join(HISTORY_ROOT, 'weather-seen', `${dateKey}.txt`);
  const alreadySeen = await lineExists(seenFile, observation.observationId);

  if (!alreadySeen) {
    await appendNdjson(
      path.join(HISTORY_ROOT, 'weather-observations', `${dateKey}.ndjson`),
      observation,
    );
    await appendLine(seenFile, observation.observationId);
  }

  await writeJsonAtomic(
    path.join(HISTORY_ROOT, 'weather-latest', `${LOCATION_ID}.json`),
    observation,
  );

  return {
    success: true,
    newObservation: !alreadySeen,
    latencyMs,
    error: null,
  };
}

function normaliseWeather(data, retrievedAt) {
  const sourceObservedAt = unixSecondsToIso(data.dt);
  const rain1hMm = finiteOrNull(data.rain?.['1h']);
  const rain3hMm = finiteOrNull(data.rain?.['3h']);
  const snow1hMm = finiteOrNull(data.snow?.['1h']);
  const snow3hMm = finiteOrNull(data.snow?.['3h']);

  const weather = Array.isArray(data.weather) ? data.weather[0] ?? {} : {};

  const stableIdentity = JSON.stringify({
    provider: 'openweathermap',
    locationId: LOCATION_ID,
    sourceObservedAt,
    tempC: finiteOrNull(data.main?.temp),
    conditionId: finiteOrNull(weather.id),
    rain1hMm,
    snow1hMm,
  });

  return {
    observationId: sha256(stableIdentity),
    provider: 'openweathermap',
    locationId: LOCATION_ID,
    locationName: LOCATION_NAME,
    latitude: finiteOrNull(data.coord?.lat) ?? LATITUDE,
    longitude: finiteOrNull(data.coord?.lon) ?? LONGITUDE,
    retrievedAt,
    sourceObservedAt,
    sourceTimezoneOffsetSeconds: finiteOrNull(data.timezone),

    temperatureC: finiteOrNull(data.main?.temp),
    feelsLikeC: finiteOrNull(data.main?.feels_like),
    minimumTemperatureC: finiteOrNull(data.main?.temp_min),
    maximumTemperatureC: finiteOrNull(data.main?.temp_max),
    pressureHpa: finiteOrNull(data.main?.pressure),
    seaLevelPressureHpa: finiteOrNull(data.main?.sea_level),
    groundLevelPressureHpa: finiteOrNull(data.main?.grnd_level),
    humidityPercent: finiteOrNull(data.main?.humidity),
    visibilityMetres: finiteOrNull(data.visibility),

    windSpeedMetresPerSecond: finiteOrNull(data.wind?.speed),
    windDirectionDegrees: finiteOrNull(data.wind?.deg),
    windGustMetresPerSecond: finiteOrNull(data.wind?.gust),
    cloudCoverPercent: finiteOrNull(data.clouds?.all),

    rain1hMm,
    rain3hMm,
    snow1hMm,
    snow3hMm,

    weatherConditionId: finiteOrNull(weather.id),
    weatherCondition: stringOrNull(weather.main),
    weatherDescription: stringOrNull(weather.description),
    weatherIcon: stringOrNull(weather.icon),

    sunriseAt: unixSecondsToIso(data.sys?.sunrise),
    sunsetAt: unixSecondsToIso(data.sys?.sunset),

    collectorVersion: '1.0.0',
  };
}

async function loadEnvFile(filePath) {
  try {
    const content = await fs.readFile(filePath, 'utf8');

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
      let value = line.slice(separator + 1).trim();

      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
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
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.appendFile(filePath, `${JSON.stringify(value)}\n`, 'utf8');
}

async function appendLine(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.appendFile(filePath, `${value}\n`, 'utf8');
}

async function lineExists(filePath, value) {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    return content.split(/\r?\n/).includes(value);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

async function writeJsonAtomic(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(
    temporaryPath,
    `${JSON.stringify(value, null, 2)}\n`,
    'utf8',
  );
  await fs.rename(temporaryPath, filePath);
}

async function sleepUntil(targetTimeMs) {
  while (!stopping) {
    const remaining = targetTimeMs - Date.now();

    if (remaining <= 0) {
      return;
    }

    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(remaining, 1000)),
    );
  }
}

function utcDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function unixSecondsToIso(value) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return null;
  }

  return new Date(numeric * 1000).toISOString();
}

function finiteOrNull(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function finiteNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function positiveInt(value, fallback) {
  const numeric = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(numeric) && numeric > 0
    ? numeric
    : fallback;
}

function stringOrNull(value) {
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : null;
}
