import { GET as getTimetable } from '@/app/api/timetable/route';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  return getTimetable(request);
}
