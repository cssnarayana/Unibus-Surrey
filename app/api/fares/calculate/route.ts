import { publicRateLimitResponse } from '@/lib/server/publicRateLimit';
import { NextResponse } from 'next/server';
import { calculateFares } from '@/lib/unibus/fareEngine';
import { queryProblem } from '@/lib/server/requestValidation';
import type { PassengerType } from '@/lib/unibus/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PASSENGERS = new Set<PassengerType>(['adult', 'student', 'child', 'u16', 'youngPerson', 'senior', 'group']);

export async function GET(request: Request) {
  const limited = await publicRateLimitResponse(request, 'public:fares', 120);
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const invalid=queryProblem(params);
  if (invalid) return NextResponse.json({status:'invalid_request',products:[],error:invalid},{status:400});
  const from = (params.get('fromPlace') ?? params.get('fromAtco') ?? '').trim();
  const to = (params.get('toPlace') ?? params.get('toAtco') ?? '').trim();
  const rawPassenger = (params.get('passenger') ?? 'adult').trim();
  const passenger = PASSENGERS.has(rawPassenger as PassengerType) ? rawPassenger as PassengerType : 'adult';
  if (!PASSENGERS.has(rawPassenger as PassengerType)) return NextResponse.json({status:'invalid_request',products:[],error:'Unsupported passenger type.'},{status:400});

  if (!from || !to) {
    return NextResponse.json({ status: 'missing_stop', error: 'fromPlace and toPlace are required.' }, { status: 400 });
  }

  try {
    const result = await calculateFares({
      from,
      to,
      passenger,
      patternId: params.get('patternId'),
      boardAtco: params.get('boardAtco'),
      alightAtco: params.get('alightAtco'),
      travelDate: params.get('date'),
    });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({
      status: 'unavailable',
      source: 'Official BODS NeTEx fare data',
      products: [],
      bestValue: null,
      note: 'Fare unavailable. UniBus will not fall back to the retired fare catalogue.',
      error: 'Could not verify fare evidence.',
    }, { status: 503 });
  }
}
