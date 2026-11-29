import { blockDevelopmentOnlyRouteInProduction } from '@/lib/server/developmentOnlyRoute';
import { getBodsApiKey } from '@/lib/server/env';
import { NextResponse } from 'next/server';
import JSZip from 'jszip';

export const dynamic = 'force-dynamic';

const DEFAULT_DATASET_LIMIT = 8;
const DEFAULT_MAX_XML_FILES_PER_DATASET = 900;
const FETCH_TIMEOUT_MS = 35_000;

const SEARCH_TERMS = [
  'Guildford Park Avenue',
  'The Astolat',
  'The Oval',
  'The Chase',
  'Guildford Station',
  'Friary',
  'Royal Surrey',
  'Surrey Sports Park',
];

const GUILDFORD_TERMS = [
  'guildford',
  'friary',
  'royal surrey',
  'surrey sports park',
  'university of surrey',
  'stag hill',
  'manor park',
];

interface DatasetSummary {
  id: string;
  name: string;
  noc: string;
  url: string | null;
}

interface InspectedFile {
  file: string;
  lineRefs: string[];
  publicCodes: string[];
  foundTerms: string[];
  stopNames: string[];
}

interface InspectedDataset {
  id: string;
  name: string;
  noc: string;
  url: string | null;
  error?: string;
  matchingFiles: InspectedFile[];
}

export async function GET(request: Request) {
  const productionBlock = blockDevelopmentOnlyRouteInProduction();
  if (productionBlock) return productionBlock;

  const apiKey = getBodsApiKey();

  if (!apiKey) {
    return NextResponse.json(
      {
        status: 'missing_key',
        error: 'Missing BODS API key',
      },
      { status: 500 },
    );
  }

  const params = new URL(request.url).searchParams;
  const requestedDatasetId = params.get('datasetId');

  const datasetLimit = readPositiveInt(
    params.get('limit'),
    DEFAULT_DATASET_LIMIT,
    1,
    25,
  );

  const maxXmlFiles = readPositiveInt(
    params.get('maxFiles'),
    DEFAULT_MAX_XML_FILES_PER_DATASET,
    50,
    3000,
  );

  try {
    const datasets = requestedDatasetId
      ? [await getDatasetSummary(requestedDatasetId, apiKey)]
      : await findStagecoachTimetableDatasets(apiKey, datasetLimit);

    const inspected: InspectedDataset[] = [];

    for (const dataset of datasets) {
      const datasetUrl = dataset.url ?? (await getDatasetDownloadUrl(dataset.id, apiKey));

      if (!datasetUrl) {
        inspected.push({
          id: dataset.id,
          name: dataset.name,
          noc: dataset.noc,
          url: null,
          error: 'No dataset download URL found',
          matchingFiles: [],
        });
        continue;
      }

      try {
        const matchingFiles = await inspectDatasetUrl(datasetUrl, maxXmlFiles);

        inspected.push({
          id: dataset.id,
          name: dataset.name,
          noc: dataset.noc,
          url: datasetUrl,
          matchingFiles,
        });
      } catch (error) {
        inspected.push({
          id: dataset.id,
          name: dataset.name,
          noc: dataset.noc,
          url: datasetUrl,
          error: error instanceof Error ? error.message : 'Could not inspect dataset',
          matchingFiles: [],
        });
      }
    }

    const matches = inspected
      .flatMap((dataset: InspectedDataset) =>
        dataset.matchingFiles.map((file: InspectedFile) => ({
          datasetId: dataset.id,
          datasetName: dataset.name,
          file: file.file,
          lineRefs: file.lineRefs,
          publicCodes: file.publicCodes,
          foundTerms: file.foundTerms,
          stopNames: file.stopNames,
        })),
      )
      .sort((a, b) => b.foundTerms.length - a.foundTerms.length);

    return NextResponse.json({
      status: 'ok',
      note:
        'Strict inspector: only returns files that look like Guildford Route 1/N1, not random routes containing the same stop words.',
      checkedDatasetCount: inspected.length,
      matchCount: matches.length,
      searchTerms: SEARCH_TERMS,
      matches,
      datasets: inspected.map((dataset: InspectedDataset) => ({
        id: dataset.id,
        name: dataset.name,
        noc: dataset.noc,
        url: dataset.url,
        error: dataset.error,
        matchingFileCount: dataset.matchingFiles.length,
      })),
      nextChecks: [
        '/api/route1/timetable-inspect?datasetId=DATASET_ID',
        '/api/route1/timetable-inspect?limit=15&maxFiles=1500',
      ],
    });
  } catch (error) {
    return NextResponse.json(
      {
        status: 'error',
        error: error instanceof Error ? error.message : 'Could not inspect timetable data',
      },
      { status: 500 },
    );
  }
}

async function findStagecoachTimetableDatasets(
  apiKey: string,
  limit: number,
): Promise<DatasetSummary[]> {
  const url = new URL('https://data.bus-data.dft.gov.uk/api/v1/dataset/');
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('noc', 'SCSO');
  url.searchParams.set('status', 'published');
  url.searchParams.set('limit', String(limit));

  const response = await fetchWithTimeout(url.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'unibus-next-test/1.0',
    },
  });

  if (!response.ok) {
    throw new Error(`BODS timetable dataset search failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  const results: unknown[] = Array.isArray(data.results)
    ? data.results
    : Array.isArray(data)
      ? data
      : [];

  const datasets: DatasetSummary[] = results.map((item: unknown) =>
    datasetSummaryFromUnknown(item),
  );

  return datasets.filter((dataset: DatasetSummary) => Boolean(dataset.id));
}

async function getDatasetSummary(
  datasetId: string,
  apiKey: string,
): Promise<DatasetSummary> {
  const url = new URL(`https://data.bus-data.dft.gov.uk/api/v1/dataset/${datasetId}/`);
  url.searchParams.set('api_key', apiKey);

  const response = await fetchWithTimeout(url.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'unibus-next-test/1.0',
    },
  });

  if (!response.ok) {
    throw new Error(`BODS dataset metadata failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  return datasetSummaryFromUnknown(data);
}

async function getDatasetDownloadUrl(
  datasetId: string,
  apiKey: string,
): Promise<string | null> {
  if (!datasetId) return null;

  const summary = await getDatasetSummary(datasetId, apiKey);

  return summary.url;
}

async function inspectDatasetUrl(
  datasetUrl: string,
  maxXmlFiles: number,
): Promise<InspectedFile[]> {
  const response = await fetchWithTimeout(datasetUrl, {
    headers: {
      Accept: 'application/zip, application/xml, text/xml, */*',
      'User-Agent': 'unibus-next-test/1.0',
    },
  });

  if (!response.ok) {
    throw new Error(`Dataset download failed: ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const arrayBuffer = await response.arrayBuffer();

  if (contentType.includes('zip') || datasetUrl.toLowerCase().includes('.zip')) {
    const zip = await JSZip.loadAsync(arrayBuffer);

    const xmlFiles = Object.values(zip.files)
      .filter((file) => !file.dir)
      .filter((file) => file.name.toLowerCase().endsWith('.xml'))
      .slice(0, maxXmlFiles);

    const matches: InspectedFile[] = [];

    for (const file of xmlFiles) {
      const xml = await file.async('text');
      const inspected = inspectXml(file.name, xml);

      if (inspected) {
        matches.push(inspected);
      }
    }

    return matches;
  }

  const xml = new TextDecoder().decode(arrayBuffer);
  const inspected = inspectXml(datasetUrl, xml);

  return inspected ? [inspected] : [];
}

function inspectXml(file: string, xml: string): InspectedFile | null {
  const lowerXml = xml.toLowerCase();

  const publicCodes = unique(
    Array.from(xml.matchAll(/<PublicCode>\s*([^<]+)\s*<\/PublicCode>/gi)).map((match) =>
      clean(match[1]),
    ),
  );

  const lineRefs = unique(
    Array.from(xml.matchAll(/<LineRef>\s*([^<]+)\s*<\/LineRef>/gi)).map((match) =>
      clean(match[1]),
    ),
  );

  const route1Like =
    fileLooksLikeRoute1(file) ||
    publicCodes.some(isRoute1Code) ||
    lineRefs.some(isRoute1LineRef);

  const guildfordLike = GUILDFORD_TERMS.some((term) => lowerXml.includes(term));

  if (!route1Like || !guildfordLike) {
    return null;
  }

  const stopNames = extractStopNames(xml);

  const foundTerms = SEARCH_TERMS.filter((term) =>
    stopNames.some((stop) => stop.toLowerCase().includes(term.toLowerCase())) ||
    lowerXml.includes(term.toLowerCase()),
  );

  return {
    file,
    lineRefs,
    publicCodes,
    foundTerms,
    stopNames: stopNames.slice(0, 220),
  };
}

function extractStopNames(xml: string): string[] {
  const stopPointNames = Array.from(
    xml.matchAll(/<StopPointName>\s*([^<]+)\s*<\/StopPointName>/gi),
  ).map((match) => clean(match[1]));

  const scheduledStopNames = Array.from(
    xml.matchAll(/<ScheduledStopPoint\b[^>]*>[\s\S]*?<Name>\s*([^<]+)\s*<\/Name>[\s\S]*?<\/ScheduledStopPoint>/gi),
  ).map((match) => clean(match[1]));

  const commonNames = Array.from(
    xml.matchAll(/<CommonName>\s*([^<]+)\s*<\/CommonName>/gi),
  ).map((match) => clean(match[1]));

  const descriptorNames = Array.from(
    xml.matchAll(/<Descriptor>\s*([^<]+)\s*<\/Descriptor>/gi),
  ).map((match) => clean(match[1]));

  return unique([
    ...stopPointNames,
    ...scheduledStopNames,
    ...commonNames,
    ...descriptorNames,
  ])
    .filter(Boolean)
    .filter((name) => name.length <= 120);
}

function isRoute1Code(value: string): boolean {
  const cleanValue = value.trim().toUpperCase();

  return cleanValue === '1' || cleanValue === 'N1';
}

function isRoute1LineRef(value: string): boolean {
  const cleanValue = value.trim().toUpperCase();
  const parts = cleanValue.split(':');
  const lastPart = parts[parts.length - 1];

  return lastPart === '1' || lastPart === 'N1' || cleanValue.includes(':5001');
}

function fileLooksLikeRoute1(file: string): boolean {
  const cleanFile = file.toLowerCase();

  if (cleanFile.includes('5001')) return true;

  return /(^|[\/_\-.])n?1([_\-.]|$)/i.test(cleanFile);
}

function datasetSummaryFromUnknown(item: unknown): DatasetSummary {
  const record = item as Record<string, unknown>;

  return {
    id: String(record.id ?? record.dataset_id ?? ''),
    name: String(record.name ?? record.description ?? record.operatorName ?? 'Unnamed dataset'),
    noc: String(record.noc ?? record.operatorRef ?? 'SCSO'),
    url: typeof record.url === 'string' ? record.url : null,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    return await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function readPositiveInt(
  value: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) return fallback;

  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function clean(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}