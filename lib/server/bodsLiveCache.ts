import { fetchWithTimeout } from '@/lib/server/fetchWithTimeout';
import { readBoundedText } from '@/lib/server/readBoundedText';

export const BODS_LIVE_CACHE_TTL_MS = 10_000;
export const BODS_LIVE_TIMEOUT_MS = 30_000;

const MAX_BODS_CACHE_ENTRIES = 64;

const BODS_ORIGIN =
  'https://data.bus-data.dft.gov.uk';

const BODS_DATAFEED_PATH =
  '/api/v1/datafeed/';

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

type CachedBodsResponse = {
  body: string;
  status: number;
  statusText: string;
  contentType: string | null;
  fetchedAtMs: number;
  expiresAtMs: number;
};

const responseCache =
  new Map<string, CachedBodsResponse>();

const inFlightRequests =
  new Map<string, Promise<CachedBodsResponse>>();

function getBodsUrl(
  input: FetchInput,
): URL {
  const url =
    input instanceof URL
      ? new URL(input.toString())
      : new URL(String(input));

  if (
    url.origin !== BODS_ORIGIN ||
    url.pathname !== BODS_DATAFEED_PATH
  ) {
    throw new Error(
      'BODS live cache only accepts the BODS SIRI-VM datafeed endpoint',
    );
  }

  return url;
}

function getCacheKey(
  url: URL,
): string {
  const keyUrl =
    new URL(url.toString());

  /*
   * Credentials must never become part of an
   * in-memory cache key or diagnostic value.
   */
  keyUrl.searchParams.delete('api_key');

  /*
   * Equivalent requests should coalesce even when
   * callers constructed their parameters in a
   * different order.
   */
  keyUrl.searchParams.sort();

  return (
    keyUrl.origin +
    keyUrl.pathname +
    '?' +
    keyUrl.searchParams.toString()
  );
}

function toResponse(
  snapshot: CachedBodsResponse,
): Response {
  const headers =
    new Headers();

  if (snapshot.contentType) {
    headers.set(
      'Content-Type',
      snapshot.contentType,
    );
  }

  const noBody =
    snapshot.status === 101 ||
    snapshot.status === 204 ||
    snapshot.status === 205 ||
    snapshot.status === 304;

  return new Response(
    noBody ? null : snapshot.body,
    {
      status: snapshot.status,
      statusText: snapshot.statusText,
      headers,
    },
  );
}

function pruneExpiredEntries(
  nowMs: number,
) {
  for (
    const [key, entry]
    of responseCache
  ) {
    if (entry.expiresAtMs <= nowMs) {
      responseCache.delete(key);
    }
  }
}

function evictOldestEntryIfNeeded() {
  if (
    responseCache.size <
    MAX_BODS_CACHE_ENTRIES
  ) {
    return;
  }

  let oldestKey:
    string | undefined;

  let oldestFetchedAt =
    Number.POSITIVE_INFINITY;

  for (
    const [key, entry]
    of responseCache
  ) {
    if (
      entry.fetchedAtMs <
      oldestFetchedAt
    ) {
      oldestFetchedAt =
        entry.fetchedAtMs;

      oldestKey =
        key;
    }
  }

  if (oldestKey) {
    responseCache.delete(oldestKey);
  }
}

async function fetchSnapshot(
  url: URL,
  init: FetchInit,
): Promise<CachedBodsResponse> {
  const response =
    await fetchWithTimeout(
      url.toString(),
      {
        ...init,
        cache: 'no-store',
      },
      BODS_LIVE_TIMEOUT_MS,
    );

  const body =
    await readBoundedText(response, 16 * 1024 * 1024);

  const fetchedAtMs =
    Date.now();

  return {
    body,
    status: response.status,
    statusText: response.statusText,
    contentType:
      response.headers.get(
        'content-type',
      ),
    fetchedAtMs,
    expiresAtMs:
      fetchedAtMs +
      BODS_LIVE_CACHE_TTL_MS,
  };
}

export async function fetchBodsLiveResponse(
  input: FetchInput,
  init: FetchInit = {},
): Promise<Response> {
  const url =
    getBodsUrl(input);

  const cacheKey =
    getCacheKey(url);

  const nowMs =
    Date.now();

  pruneExpiredEntries(nowMs);

  const cached =
    responseCache.get(cacheKey);

  if (
    cached &&
    cached.expiresAtMs > nowMs
  ) {
    return toResponse(cached);
  }

  const existingRequest =
    inFlightRequests.get(cacheKey);

  if (existingRequest) {
    const snapshot =
      await existingRequest;

    return toResponse(snapshot);
  }

  if (inFlightRequests.size >= 8) throw new Error('Live provider is busy');
  const request =
    fetchSnapshot(
      url,
      init,
    );

  inFlightRequests.set(
    cacheKey,
    request,
  );

  try {
    const snapshot =
      await request;

    /*
     * Do not hold BODS failures in the TTL cache.
     * A later request should be allowed to retry.
     */
    if (
      snapshot.status >= 200 &&
      snapshot.status < 300
    ) {
      evictOldestEntryIfNeeded();

      responseCache.set(
        cacheKey,
        snapshot,
      );
    }

    return toResponse(snapshot);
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
