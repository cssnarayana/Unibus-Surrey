import { blockDevelopmentOnlyRouteInProduction } from '@/lib/server/developmentOnlyRoute';
import { getBodsApiKey } from '@/lib/server/env';
import { NextResponse } from 'next/server';
import JSZip from 'jszip';

export const dynamic = 'force-dynamic';

const STAGECOACH_SOUTH_FARES_DATASET_ID = '5354';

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
  const search = (params.get('search') ?? 'guildford route 1').toLowerCase();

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

    const files = Object.values(zip.files)
      .filter((file) => !file.dir)
      .map((file) => file.name);

    const xmlFiles = files.filter((name) => name.toLowerCase().endsWith('.xml'));

    const scoredFiles = xmlFiles
      .map((name) => ({
        name,
        score: scoreName(name, search),
      }))
      .sort((a, b) => b.score - a.score);

    const topFiles = scoredFiles.slice(0, 30);

    const previews = [];

    for (const file of topFiles.slice(0, 8)) {
      const zipFile = zip.file(file.name);
      if (!zipFile) continue;

      const text = await zipFile.async('text');
      const lower = text.toLowerCase();

      previews.push({
        file: file.name,
        score: file.score,
        sizeChars: text.length,
        containsGuildford: lower.includes('guildford'),
        containsUniversity: lower.includes('university'),
        containsSurrey: lower.includes('surrey'),
        containsRoute1:
          lower.includes('route 1') ||
          lower.includes('service 1') ||
          lower.includes('>1<') ||
          lower.includes('line_1'),
        usefulSnippets: extractUsefulSnippets(text),
      });
    }

    return NextResponse.json({
      source: 'BODS fares dataset ZIP',
      datasetId,
      assumedDataset: datasetId === STAGECOACH_SOUTH_FARES_DATASET_ID
        ? 'Stagecoach South fares'
        : 'Custom dataset',
      fileCount: files.length,
      xmlFileCount: xmlFiles.length,
      search,
      topFiles,
      previews,
      nextStep:
        'Find the XML file that contains Guildford / University / Route 1 fare data, then parse fare products and prices from that file.',
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Could not inspect BODS fare ZIP',
      },
      { status: 500 },
    );
  }
}

function scoreName(name: string, search: string): number {
  const lower = name.toLowerCase();
  let score = 0;

  for (const token of search.split(/\s+/).filter(Boolean)) {
    if (lower.includes(token)) score += 10;
  }

  if (lower.includes('guildford')) score += 50;
  if (lower.includes('surrey')) score += 20;
  if (lower.includes('university')) score += 30;
  if (lower.includes('route')) score += 10;
  if (lower.includes('service')) score += 10;
  if (lower.includes('1')) score += 5;

  return score;
}

function extractUsefulSnippets(text: string): string[] {
  const targets = [
    'Guildford',
    'University',
    'Surrey',
    'Route 1',
    'Service 1',
    'FareProduct',
    'SalesOfferPackage',
    'price',
    'Amount',
  ];

  const snippets: string[] = [];

  for (const target of targets) {
    const index = text.toLowerCase().indexOf(target.toLowerCase());

    if (index === -1) continue;

    const start = Math.max(0, index - 350);
    const end = Math.min(text.length, index + 700);

    snippets.push(
      text
        .slice(start, end)
        .replace(/\s+/g, ' ')
        .trim(),
    );
  }

  return Array.from(new Set(snippets)).slice(0, 8);
}