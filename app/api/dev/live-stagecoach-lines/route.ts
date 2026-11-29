import { blockDevelopmentOnlyRouteInProduction } from '@/lib/server/developmentOnlyRoute';
import { getBodsApiKey } from '@/lib/server/env';
import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { ROUTE_CONFIG } from '@/lib/route1/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ParsedBus = {
  vehicleRef: string | null;
  operatorRef: string | null;
  lineRef: string | null;
  publishedLineName: string | null;
  destinationName: string | null;
  directionRef: string | null;
  recordedAt: string | null;
  lat: number;
  lon: number;
};

const BODS_URL = 'https://data.bus-data.dft.gov.uk/api/v1/datafeed/';

const SURREY_SEED_BOUNDS = {
  minLat: 51.05,
  maxLat: 51.45,
  minLon: -0.9,
  maxLon: -0.05,
};

export async function GET() {
  const productionBlock = blockDevelopmentOnlyRouteInProduction();
  if (productionBlock) return productionBlock;

  const apiKey = getBodsApiKey();

  if (!apiKey) {
    return NextResponse.json(
      { error: 'Missing BODS_API_KEY or BODS_KEY in .env.local' },
      { status: 500 },
    );
  }

  const url = new URL(BODS_URL);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('operatorRef', ROUTE_CONFIG.operatorRef);

  const response = await fetch(url.toString(), {
    cache: 'no-store',
    headers: {
      Accept: 'application/xml,text/xml,*/*',
    },
  });

  if (!response.ok) {
    return NextResponse.json(
      {
        error: `BODS returned ${response.status}`,
        operatorRef: ROUTE_CONFIG.operatorRef,
      },
      { status: 502 },
    );
  }

  const xml = await response.text();
  const allBuses = parseVehicleActivities(xml);
  const surreySeedBuses = allBuses.filter((bus) =>
    isInsideBounds(bus.lat, bus.lon),
  );

  const lines = groupByLine(surreySeedBuses);

  const payload = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    operatorRef: ROUTE_CONFIG.operatorRef,
    source: 'BODS live vehicle feed',
    note:
      'Live route discovery only. This shows Stagecoach lines currently visible inside the Surrey seed area. Stop sequences and ATCO codes require timetable/NaPTAN extraction next.',
    bounds: SURREY_SEED_BOUNDS,
    rawVehicleCount: allBuses.length,
    surreySeedVehicleCount: surreySeedBuses.length,
    routeLineCount: lines.length,
    lines,
  };

  const outputDir = path.join(
    process.cwd(),
    'public',
    'data',
    'routes',
    'generated',
  );

  fs.mkdirSync(outputDir, { recursive: true });

  const outputPath = path.join(outputDir, 'live-stagecoach-lines.json');

  fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  return NextResponse.json({
    ...payload,
    savedTo: '/data/routes/generated/live-stagecoach-lines.json',
  });
}

function parseVehicleActivities(xml: string): ParsedBus[] {
  const matches =
    xml.match(
      /<[^:>]*:?VehicleActivity[\s\S]*?<\/[^:>]*:?VehicleActivity>/gi,
    ) ?? [];

  return matches
    .map((block) => {
      const lat = Number(readTag(block, 'Latitude'));
      const lon = Number(readTag(block, 'Longitude'));

      return {
        vehicleRef: readTag(block, 'VehicleRef'),
        operatorRef: readTag(block, 'OperatorRef'),
        lineRef: readTag(block, 'LineRef'),
        publishedLineName: readTag(block, 'PublishedLineName'),
        destinationName: readTag(block, 'DestinationName'),
        directionRef: readTag(block, 'DirectionRef'),
        recordedAt: readTag(block, 'RecordedAtTime'),
        lat,
        lon,
      };
    })
    .filter((bus) => Number.isFinite(bus.lat) && Number.isFinite(bus.lon));
}

function readTag(block: string, tagName: string): string | null {
  const match = block.match(
    new RegExp(
      `<[^:>]*:?${tagName}[^>]*>([\\s\\S]*?)<\\/[^:>]*:?${tagName}>`,
      'i',
    ),
  );

  if (!match) return null;

  return decodeXml(match[1]);
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[/g, '')
    .replace(/\]\]>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function isInsideBounds(lat: number, lon: number): boolean {
  return (
    lat >= SURREY_SEED_BOUNDS.minLat &&
    lat <= SURREY_SEED_BOUNDS.maxLat &&
    lon >= SURREY_SEED_BOUNDS.minLon &&
    lon <= SURREY_SEED_BOUNDS.maxLon
  );
}

function groupByLine(buses: ParsedBus[]) {
  const map = new Map<
    string,
    {
      line: string;
      vehicleCount: number;
      lineRefs: Set<string>;
      publishedLineNames: Set<string>;
      destinations: Set<string>;
      directionRefs: Set<string>;
      samples: ParsedBus[];
    }
  >();

  for (const bus of buses) {
    const line = normaliseLine(bus);

    if (!map.has(line)) {
      map.set(line, {
        line,
        vehicleCount: 0,
        lineRefs: new Set(),
        publishedLineNames: new Set(),
        destinations: new Set(),
        directionRefs: new Set(),
        samples: [],
      });
    }

    const item = map.get(line);

    if (!item) continue;

    item.vehicleCount += 1;

    if (bus.lineRef) item.lineRefs.add(bus.lineRef);
    if (bus.publishedLineName) item.publishedLineNames.add(bus.publishedLineName);
    if (bus.destinationName) item.destinations.add(bus.destinationName);
    if (bus.directionRef) item.directionRefs.add(bus.directionRef);

    if (item.samples.length < 5) {
      item.samples.push(bus);
    }
  }

  return [...map.values()]
    .map((item) => ({
      line: item.line,
      vehicleCount: item.vehicleCount,
      lineRefs: [...item.lineRefs].sort(),
      publishedLineNames: [...item.publishedLineNames].sort(),
      destinations: [...item.destinations].sort(),
      directionRefs: [...item.directionRefs].sort(),
      samples: item.samples,
    }))
    .sort((a, b) => a.line.localeCompare(b.line, undefined, { numeric: true }));
}

function normaliseLine(bus: ParsedBus): string {
  return (bus.publishedLineName || bus.lineRef || 'unknown').trim();
}
