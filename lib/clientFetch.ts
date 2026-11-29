export async function fetchWithDeadline(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 5_000,
): Promise<Response> {
  const controller = new AbortController();
  const parentSignal = init.signal;
  const forwardAbort = () => controller.abort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else parentSignal.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    // Keep the deadline active through body delivery, not just response headers.
    // A clone buffers the finite API payload while preserving the original Response contract.
    await response.clone().arrayBuffer();
    return response;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', forwardAbort);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
