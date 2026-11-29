import { normaliseServiceDate } from '@/lib/unibus/serviceCalendar';

export class RequestInputError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);
}
// API instants must name a timezone; reject JS date rollover and host-local interpretation.
export function isInstant(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 40) return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match || !normaliseServiceDate(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4] ?? 0) > 59) return false;
  return Number.isFinite(Date.parse(value));
}
export function queryProblem(params: URLSearchParams): string | null {
  if ([...params].length > 24 || [...params].some(([key,value]) => key.length > 40 || value.length > 512 || /[\x00-\x1f\x7f]/.test(value))) return 'Invalid or oversized query.';
  for (const key of ['departureAt','date']) {
    const value=params.get(key);
    if (value !== null && !(key === 'date' && normaliseServiceDate(value)) && !isInstant(value)) return 'Invalid date or departure time.';
  }
  const limit=params.get('limit');
  if (limit!==null && (!/^\d+$/.test(limit) || Number(limit)<1 || Number(limit)>100)) return 'Invalid result limit.';
  return null;
}
export async function readJsonObject(request: Request, maxBytes = 65_536): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new RequestInputError('A JSON request is required.', 415);
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) throw new RequestInputError('Request is too large.', 413);
  if (!request.body) throw new RequestInputError('A JSON object is required.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new RequestInputError('Request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new RequestInputError('A valid JSON object is required.'); }
  if (!isRecord(value)) throw new RequestInputError('A JSON object is required.');
  return value;
}
