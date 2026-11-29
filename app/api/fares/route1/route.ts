import { blockDevelopmentOnlyRouteInProduction } from '@/lib/server/developmentOnlyRoute';
import { getBodsApiKey } from '@/lib/server/env';
import { NextResponse } from 'next/server';
import JSZip from 'jszip';

export const dynamic = 'force-dynamic';

const STAGECOACH_SOUTH_FARES_DATASET_ID = '5354';

interface Route1FareFileSummary {
  file: string;
  direction: string;
  validFrom: string | null;
  line: {
    id: string | null;
    name: string | null;
    publicCode: string | null;
    privateCode: string | null;
  };
  product: {
    id: string | null;
    name: string | null;
    description: string | null;
    productType: string | null;
  };
  stops: Array<{
    atco: string;
    name: string;
    suffix: string | null;
  }>;
  priceSummary: {
    priceCount: number;
    min: number | null;
    max: number | null;
    uniquePrices: number[];
    samplePrices: Array<{
      amount: number;
      matrixRef: string | null;
    }>;
  };
}

export async function GET(request: Request) {
  const productionBlock = blockDevelopmentOnlyRouteInProduction();
  if (productionBlock) return productionBlock;

  const apiKey = getBodsApiKey();

  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'Missing BODS API key',
        fix: 'Add BODS_API_KEY=your_key_here to .env.local, then restart npm run dev.',
      },
      { status: 500 },
    );
  }

  const params = new URL(request.url).searchParams;
  const datasetId = params.get('datasetId') ?? STAGECOACH_SOUTH_FARES_DATASET_ID;
  const routePrivateCode = params.get('privateCode') ?? '5001';

  const downloadUrl = new URL(`https://data.bus-data.dft.gov.uk/fares/dataset/${datasetId}/download/`);
  downloadUrl.searchParams.set('api_key', apiKey);

  try {
    const response = await fetch(downloadUrl.toString(), {
      cache: 'no-store',
      headers: {
        Accept: 'application/zip, application/xml, text/xml, */*',
        'User-Agent': 'unibus-next-test/1.0',
      },
    });

    if (!response.ok) {
      return NextResponse.json(
        {
          error: 'Could not download BODS fares dataset',
          status: response.status,
          statusText: response.statusText,
          body: (await response.text()).slice(0, 1000),
        },
        { status: response.status },
      );
    }

    const arrayBuffer = await response.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);

    const xmlFiles = Object.values(zip.files)
      .filter((file) => !file.dir && file.name.toLowerCase().endsWith('.xml'))
      .filter((file) => file.name.includes(`LINE_FARE_${routePrivateCode}_`));

    const summaries: Route1FareFileSummary[] = [];

    for (const file of xmlFiles) {
      const text = await file.async('text');
      summaries.push(summariseFareXml(file.name, text));
    }

    summaries.sort((a, b) => a.file.localeCompare(b.file));

    return NextResponse.json({
      source: 'BODS Stagecoach South fares',
      datasetId,
      routePrivateCode,
      route: 'Guildford Route 1',
      fileCount: summaries.length,
      warning:
        'This endpoint inspects Route 1 fare files. The next step is to map ATCO stops to fare-stage zones and calculate the matrix price.',
      summaries,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Could not inspect Route 1 fare files',
      },
      { status: 500 },
    );
  }
}

function summariseFareXml(file: string, text: string): Route1FareFileSummary {
  const lineBlock = firstMatch(text, /<Line\b[\s\S]*?<\/Line>/i);

  const stops = Array.from(text.matchAll(/<ScheduledStopPoint\b[^>]*id="atco:([^"]+)"[\s\S]*?<\/ScheduledStopPoint>/gi))
    .map((match) => {
      const block = match[0];

      return {
        atco: match[1],
        name: cleanXmlText(firstTag(block, 'Name')) ?? 'Unknown stop',
        suffix: cleanXmlText(firstTag(block, 'NameSuffix')),
      };
    });

  const productBlock = firstMatch(text, /<PreassignedFareProduct\b[\s\S]*?<\/PreassignedFareProduct>/i);

  const prices = Array.from(text.matchAll(/<DistanceMatrixElementPrice\b[\s\S]*?<\/DistanceMatrixElementPrice>/gi))
    .map((match) => {
      const block = match[0];
      const amount = Number(cleanXmlText(firstTag(block, 'Amount')));
      const matrixRef = firstAttribute(block, 'DistanceMatrixElementRef', 'ref');

      return {
        amount,
        matrixRef,
      };
    })
    .filter((price) => Number.isFinite(price.amount));

  const uniquePrices = Array.from(new Set(prices.map((price) => price.amount)))
    .sort((a, b) => a - b);

  const amounts = prices.map((price) => price.amount);

  return {
    file,
    direction: getDirectionFromFileName(file),
    validFrom: cleanXmlText(firstTag(text, 'FromDate')),
    line: {
      id: firstAttribute(lineBlock ?? '', 'Line', 'id'),
      name: cleanXmlText(firstTag(lineBlock ?? '', 'Name')),
      publicCode: cleanXmlText(firstTag(lineBlock ?? '', 'PublicCode')),
      privateCode: cleanXmlText(firstTag(lineBlock ?? '', 'PrivateCode')),
    },
    product: {
      id: firstAttribute(productBlock ?? '', 'PreassignedFareProduct', 'id'),
      name: cleanXmlText(firstTag(productBlock ?? '', 'Name')),
      description: cleanXmlText(firstTag(productBlock ?? '', 'Description')),
      productType: cleanXmlText(firstTag(productBlock ?? '', 'ProductType')),
    },
    stops,
    priceSummary: {
      priceCount: prices.length,
      min: amounts.length ? Math.min(...amounts) : null,
      max: amounts.length ? Math.max(...amounts) : null,
      uniquePrices,
      samplePrices: prices.slice(0, 20),
    },
  };
}

function getDirectionFromFileName(file: string): string {
  if (/_O_/i.test(file)) return 'outbound';
  if (/_I_/i.test(file)) return 'inbound';
  return 'unknown';
}

function firstMatch(text: string, regex: RegExp): string | null {
  return text.match(regex)?.[0] ?? null;
}

function firstTag(text: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  return text.match(regex)?.[1] ?? null;
}

function firstAttribute(text: string, tag: string, attribute: string): string | null {
  const regex = new RegExp(`<${tag}\\b[^>]*\\s${attribute}="([^"]+)"`, 'i');
  return text.match(regex)?.[1] ?? null;
}

function cleanXmlText(value: string | null): string | null {
  if (!value) return null;

  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}