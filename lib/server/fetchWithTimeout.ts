export const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000;

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

export async function fetchWithTimeout(
  input: FetchInput,
  init: FetchInit = {},
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
): Promise<Response> {
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new RangeError(
      'fetchWithTimeout timeoutMs must be a positive finite number',
    );
  }

  const timeoutSignal =
    AbortSignal.timeout(timeoutMs);

  const signal =
    init.signal
      ? AbortSignal.any([
          init.signal,
          timeoutSignal,
        ])
      : timeoutSignal;

  return fetch(input, {
    ...init,
    signal,
  });
}