import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { rateLimitHeaders } from './rateLimit';
import { anonymousClient, consumeRateLimit, trustedProxyIdentity, type RateLimitPolicy } from './rateLimit';

export async function consumePublicRateLimit(request: Request, scope: string, policy: RateLimitPolicy) {
  let identity = trustedProxyIdentity(request.headers);
  if (!identity) {
    const jar = await cookies();
    const client = anonymousClient(jar.get('unibus-client')?.value);
    if (client.isNew) jar.set('unibus-client', client.token, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
      path: '/api', maxAge: 3600,
    });
    identity = client.identity;
  }
  return consumeRateLimit(`${scope}:${identity}`, policy);
}

export async function publicRateLimitResponse(request: Request, scope: string, limit = 180) {
  const rate = await consumePublicRateLimit(request, scope, {limit,windowMs:60_000});
  return rate.allowed ? null : NextResponse.json({status:'rate_limited',error:'Too many requests. Try again shortly.'},{status:429,headers:rateLimitHeaders(rate)});
}
