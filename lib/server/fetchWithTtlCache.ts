import { fetchWithTimeout } from '@/lib/server/fetchWithTimeout';
import { readBoundedText } from '@/lib/server/readBoundedText';

const MAX_UPSTREAM_CACHE_ENTRIES = 128;

const SENSITIVE_QUERY_PARAMS =
  new Set([
    'api_key',
    'apikey',
    'appid',
    'key',
    'token',
    'access_token',
  ]);

type FetchInit =
  NonNullable<
    Parameters<typeof fetch>[1]
  >;

type CachedResponseSnapshot = {
  body: string;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  fetchedAtMs: number;
  expiresAtMs: number;
};

const responseCache =
  new Map<
    string,
    CachedResponseSnapshot
  >();

const inFlightRequests =
  new Map<
    string,
    Promise<CachedResponseSnapshot>
  >();

function validateTtl(
  ttlMs: number,
) {
  if (
    !Number.isFinite(ttlMs) ||
    ttlMs <= 0
  ) {
    throw new RangeError(
      'fetchWithTtlCache ttlMs must be a positive finite number',
    );
  }
}

function getCanonicalKey(
  input: string | URL,
  ttlMs: number,
  init: FetchInit,
): string {
  const method =
    String(
      init.method ?? 'GET',
    ).toUpperCase();

  if (method !== 'GET') {
    throw new Error(
      'fetchWithTtlCache only supports GET requests',
    );
  }

  if (init.body != null) {
    throw new Error(
      'fetchWithTtlCache does not support request bodies',
    );
  }

  const url =
    new URL(
      input.toString(),
    );

  for (
    const parameterName
    of Array.from(
      url.searchParams.keys(),
    )
  ) {
    if (
      SENSITIVE_QUERY_PARAMS.has(
        parameterName.toLowerCase(),
      )
    ) {
      url.searchParams.delete(
        parameterName,
      );
    }
  }

  url.searchParams.sort();

  const headers =
    new Headers(init.headers);

  const accept =
    headers.get('accept') ?? '';

  return [
    String(ttlMs),
    method,
    accept,
    url.origin,
    url.pathname,
    url.searchParams.toString(),
  ].join('|');
}

function toResponse(
  snapshot: CachedResponseSnapshot,
): Response {
  const noBody =
    snapshot.status === 101 ||
    snapshot.status === 204 ||
    snapshot.status === 205 ||
    snapshot.status === 304;

  return new Response(
    noBody
      ? null
      : snapshot.body,
    {
      status:
        snapshot.status,

      statusText:
        snapshot.statusText,

      headers:
        snapshot.headers,
    },
  );
}

function pruneExpired(
  nowMs: number,
) {
  for (
    const [key, snapshot]
    of responseCache
  ) {
    if (
      snapshot.expiresAtMs <=
      nowMs
    ) {
      responseCache.delete(
        key,
      );
    }
  }
}

function evictOldestIfNeeded() {
  if (
    responseCache.size <
    MAX_UPSTREAM_CACHE_ENTRIES
  ) {
    return;
  }

  let oldestKey:
    string | undefined;

  let oldestFetchedAt =
    Number.POSITIVE_INFINITY;

  for (
    const [key, snapshot]
    of responseCache
  ) {
    if (
      snapshot.fetchedAtMs <
      oldestFetchedAt
    ) {
      oldestFetchedAt =
        snapshot.fetchedAtMs;

      oldestKey =
        key;
    }
  }

  if (oldestKey) {
    responseCache.delete(
      oldestKey,
    );
  }
}

async function fetchSnapshot(
  input: string | URL,
  init: FetchInit,
  ttlMs: number,
): Promise<CachedResponseSnapshot> {
  const response =
    await fetchWithTimeout(
      input,
      {
        ...init,
        cache: 'no-store',
      },
    );

  const body =
    await readBoundedText(response, 1024 * 1024);

  const headers:
    Array<[string, string]> = [];

  response.headers.forEach(
    (value, key) => {
      headers.push([
        key,
        value,
      ]);
    },
  );

  const fetchedAtMs =
    Date.now();

  return {
    body,
    status:
      response.status,

    statusText:
      response.statusText,

    headers,

    fetchedAtMs,

    expiresAtMs:
      fetchedAtMs +
      ttlMs,
  };
}

export async function fetchWithTtlCache(
  input: string | URL,
  ttlMs: number,
  init: FetchInit = {},
): Promise<Response> {
  validateTtl(
    ttlMs,
  );

  const cacheKey =
    getCanonicalKey(
      input,
      ttlMs,
      init,
    );

  const nowMs =
    Date.now();

  pruneExpired(
    nowMs,
  );

  const cached =
    responseCache.get(
      cacheKey,
    );

  if (
    cached &&
    cached.expiresAtMs > nowMs
  ) {
    return toResponse(
      cached,
    );
  }

  const existingRequest =
    inFlightRequests.get(
      cacheKey,
    );

  if (existingRequest) {
    return toResponse(
      await existingRequest,
    );
  }

  if (inFlightRequests.size >= 16) throw new Error('Upstream provider is busy');
  const request =
    fetchSnapshot(
      input,
      init,
      ttlMs,
    );

  inFlightRequests.set(
    cacheKey,
    request,
  );

  try {
    const snapshot =
      await request;

    /*
     * Upstream failures must not become healthy
     * cached data. Only successful HTTP responses
     * are retained for the configured TTL.
     */
    if (
      snapshot.status >= 200 &&
      snapshot.status < 300
    ) {
      evictOldestIfNeeded();

      responseCache.set(
        cacheKey,
        snapshot,
      );
    }

    return toResponse(
      snapshot,
    );
  } finally {
    if (
      inFlightRequests.get(
        cacheKey,
      ) === request
    ) {
      inFlightRequests.delete(
        cacheKey,
      );
    }
  }
}
