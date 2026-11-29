import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export interface RateLimitPolicy { limit: number; windowMs: number }
export interface RateLimitDecision {
  allowed: boolean; limit: number; remaining: number;
  resetAtMs: number; retryAfterSeconds: number;
}
interface Bucket { count: number; resetAtMs: number }

/** Single-process backstop. Production ingress must enforce distributed abuse limits. */
export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private capacity: number;
  constructor(capacity = 10_000) { this.capacity = capacity; }
  consume(scope: string, policy: RateLimitPolicy, nowMs = Date.now()): RateLimitDecision {
    if (!scope.trim() || !Number.isInteger(policy.limit) || policy.limit <= 0 ||
        !Number.isFinite(policy.windowMs) || policy.windowMs <= 0 || !Number.isFinite(nowMs)) {
      throw new RangeError('Invalid rate-limit policy, scope or time');
    }
    let bucket = this.buckets.get(scope);
    if (!bucket || bucket.resetAtMs <= nowMs) {
      for (const [key, entry] of this.buckets) {
        if (entry.resetAtMs <= nowMs) this.buckets.delete(key);
      }
      if (this.buckets.size >= this.capacity && !this.buckets.has(scope)) {
        // Never evict active limits: rotating identities must not reset another bucket.
        return decision(false, policy.limit, 0, nowMs + policy.windowMs, nowMs);
      }
      bucket = { count: 0, resetAtMs: nowMs + policy.windowMs };
      this.buckets.set(scope, bucket);
    }
    if (bucket.count >= policy.limit) return decision(false, policy.limit, 0, bucket.resetAtMs, nowMs);
    bucket.count += 1;
    return decision(true, policy.limit, policy.limit - bucket.count, bucket.resetAtMs, nowMs);
  }
}
function decision(allowed: boolean, limit: number, remaining: number, resetAtMs: number, nowMs: number): RateLimitDecision {
  return { allowed, limit, remaining, resetAtMs, retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)) };
}
const limiter = new RateLimiter();
export function consumeRateLimit(scope: string, policy: RateLimitPolicy): RateLimitDecision {
  return limiter.consume(scope, policy);
}

// Ephemeral by design, like the in-memory limits; no personal data or persistent identifier.
const sessionSecret = randomBytes(32);
function signature(id: string): string {
  return createHmac('sha256', sessionSecret).update(id).digest('hex');
}
export function anonymousClient(token?: string): { identity: string; token: string; isNew: boolean } {
  if (token && /^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token)) {
    const [id, mac] = token.split('.');
    if (timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(signature(id), 'hex'))) {
      return { identity: `browser:${id}`, token, isNew: false };
    }
  }
  const id = randomBytes(16).toString('hex');
  return { identity: `browser:${id}`, token: `${id}.${signature(id)}`, isNew: true };
}

export function trustedProxyIdentity(headers: Headers, configuredHeader = process.env.UNIBUS_TRUSTED_CLIENT_IP_HEADER): string | null {
  // Set only when ingress strips the inbound header and writes one validated IP.
  // Never consume a client-controlled X-Forwarded-For chain automatically.
  const name = configuredHeader?.toLowerCase();
  if (!name || !['cf-connecting-ip', 'x-vercel-forwarded-for', 'x-real-ip'].includes(name)) return null;
  const address = headers.get(name)?.trim();
  if (!address || address.length > 64 || !isIP(address)) return null;
  const canonical = isIP(address) === 6 ? new URL(`http://[${address}]/`).hostname : address;
  return `proxy:${signature(canonical)}`;
}

export function rateLimitHeaders(value: RateLimitDecision): Record<string, string> {
  return {
    'Cache-Control': 'no-store, max-age=0',
    'X-RateLimit-Limit': String(value.limit),
    'X-RateLimit-Remaining': String(value.remaining),
    'X-RateLimit-Reset': String(Math.ceil(value.resetAtMs / 1000)),
    ...(!value.allowed ? { 'Retry-After': String(value.retryAfterSeconds) } : {}),
  };
}
