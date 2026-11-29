import type { NextRequest } from 'next/server';
import { GET as getStops } from '@/app/api/stops/route';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  return getStops(request);
}
